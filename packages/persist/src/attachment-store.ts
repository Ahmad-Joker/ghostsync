/**
 * Attachment byte store: an IndexedDB object store (`attachments`, key = SHA-256 hex of
 * the content) in the same database as the replica store.
 *
 * - Deduplicated by hash; identical content is stored once.
 * - Every write goes through ONE critical section named `ghostsync-attachments:<dbName>`
 *   (a Web Lock when `navigator.locks` exists, otherwise an in-process mutex). The section
 *   cannot be taken twice by its holder, so the store has two layers: the public `putMany`
 *   and `delete` take it once and call the internal `putManyLocked` and `deleteLocked`,
 *   which ASSUME it is held. The import sink takes it once in `exclusive` and uses only the
 *   internal functions.
 * - A batch is written in three phases (read, hash outside any transaction, write) so a
 *   transaction never awaits `crypto.subtle`.
 * - Removing a reference never deletes bytes. The only delete is the rollback of the keys
 *   one failed import itself added.
 *
 * A SHA-256 detects corruption; it does not authenticate where the bytes came from.
 */
import { PersistenceError } from "./errors.js";
import { ATTACHMENT_STORE, mapTxError, openDatabase, type IdbConnection } from "./idb.js";
import { sha256Hex } from "./record.js";

/** 5 MiB: the per-file attachment limit, enforced again at the storage boundary. */
export const DEFAULT_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export interface AttachmentStoreOptions {
  readonly dbName: string;
  /** Per-item size cap, default 5 MiB. */
  readonly maxBytes?: number;
}

export interface AttachmentPutItem {
  readonly sha256: string;
  readonly bytes: Uint8Array;
}

export interface AttachmentPutResult {
  /** Keys written by this call (absent, or present but corrupt and replaced). */
  readonly added: ReadonlyArray<string>;
  /** Keys that already held valid bytes. */
  readonly reused: ReadonlyArray<string>;
}

/** The surface a capsule import uses. `stage` and `rollback` run INSIDE `exclusive` and never take it again. */
export interface AttachmentSink {
  exclusive<T>(run: () => Promise<T>): Promise<T>;
  stage(items: ReadonlyArray<AttachmentPutItem>): Promise<AttachmentPutResult>;
  rollback(hashes: ReadonlyArray<string>): Promise<void>;
}

export interface AttachmentStore {
  has(hash: string): Promise<boolean>;
  /** The subset of `hashes` that has a stored record (existence only). */
  hasMany(hashes: ReadonlyArray<string>): Promise<ReadonlySet<string>>;
  /** The stored bytes, or `undefined` when absent or when the stored `size` differs from the byte length. */
  get(hash: string): Promise<Uint8Array | undefined>;
  putMany(items: ReadonlyArray<AttachmentPutItem>): Promise<AttachmentPutResult>;
  /** Delete exact keys. Used by import rollback only; never called for reference removal. */
  delete(hashes: ReadonlyArray<string>): Promise<void>;
  count(): Promise<number>;
  exclusive<T>(run: () => Promise<T>): Promise<T>;
  asSink(): AttachmentSink;
  close(): void;
}

interface StoredAttachment {
  readonly sha256: string;
  readonly size: number;
  readonly bytes: Uint8Array;
  readonly storedAt: number;
}

const HEX64 = /^[0-9a-f]{64}$/;

function invalid(message: string): PersistenceError {
  return new PersistenceError("InvalidRecordError", `GhostSync Persist: ${message}`);
}

function isStored(value: unknown, hash: string): value is StoredAttachment {
  if (value === null || typeof value !== "object") return false;
  const v = value as Partial<StoredAttachment>;
  return v.sha256 === hash && v.bytes instanceof Uint8Array && typeof v.size === "number" && v.size === v.bytes.length;
}

/** In-process mutexes for environments without Web Locks, shared by every store of one page. */
const mutexTails = new Map<string, Promise<unknown>>();

function inProcessExclusive<T>(name: string, run: () => Promise<T>): Promise<T> {
  const previous = mutexTails.get(name) ?? Promise.resolve();
  const next = previous.then(run, run);
  const tail = next.catch(() => undefined);
  mutexTails.set(name, tail);
  void tail.then(() => {
    if (mutexTails.get(name) === tail) mutexTails.delete(name);
  });
  return next;
}

interface LocksLike {
  request(name: string, options: { mode: "exclusive" }, callback: () => Promise<void>): Promise<unknown>;
}

function webLocks(): LocksLike | undefined {
  const locks = (globalThis as unknown as { navigator?: { locks?: LocksLike } }).navigator?.locks;
  return locks !== undefined && typeof locks.request === "function" ? locks : undefined;
}

function isInvalidState(cause: unknown): boolean {
  return cause !== null && typeof cause === "object" && (cause as { name?: unknown }).name === "InvalidStateError";
}

/** Open the store (and upgrade a version 1 database in place). */
export async function openAttachmentStore(options: AttachmentStoreOptions): Promise<AttachmentStore> {
  if (options === null || typeof options !== "object" || typeof options.dbName !== "string" || options.dbName.length === 0) {
    throw new TypeError("openAttachmentStore requires a non-empty dbName");
  }
  const dbName = options.dbName;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES;
  const lockName = `ghostsync-attachments:${dbName}`;
  let conn: IdbConnection | undefined;
  let stale = false;
  let closedByUser = false;

  async function connect(): Promise<IdbConnection> {
    if (closedByUser) throw new PersistenceError("ClosedError", "GhostSync Persist: the attachment store is closed");
    if (conn !== undefined && !stale) return conn;
    conn = undefined;
    const fresh = await openDatabase(dbName);
    stale = false;
    // Another tab is upgrading: let it proceed, and reopen on the next operation.
    fresh.db.onversionchange = () => {
      stale = true;
      fresh.db.close();
    };
    conn = fresh;
    return fresh;
  }

  await connect();

  /** One transaction. A closed connection or an `InvalidStateError` at creation is reopened once. */
  async function transact<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => () => T): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const live = await connect();
      let tx: IDBTransaction;
      try {
        tx = live.db.transaction(ATTACHMENT_STORE, mode);
      } catch (cause) {
        if (isInvalidState(cause) && attempt === 0) {
          stale = true;
          continue;
        }
        throw new PersistenceError("DatabaseOpenError", "GhostSync Persist: could not open an attachment transaction", cause);
      }
      return new Promise<T>((resolve, reject) => {
        let requestError: DOMException | null = null;
        let result: () => T;
        try {
          result = work(tx.objectStore(ATTACHMENT_STORE));
        } catch (cause) {
          // A request could not even be queued (for example the transaction already aborted).
          try {
            tx.abort();
          } catch {
            // already settling
          }
          reject(new PersistenceError("TransactionAbortError", "GhostSync Persist: attachment transaction failed", cause));
          return;
        }
        tx.onerror = () => {
          requestError ??= tx.error;
        };
        tx.oncomplete = () => resolve(result());
        tx.onabort = () => reject(mapTxError(tx, requestError));
      });
    }
  }

  function readMany(hashes: ReadonlyArray<string>): Promise<Map<string, unknown>> {
    return transact("readonly", (store) => {
      const found = new Map<string, unknown>();
      for (const hash of hashes) {
        const request = store.get(hash);
        request.onsuccess = () => {
          if (request.result !== undefined) found.set(hash, request.result);
        };
      }
      return () => found;
    });
  }

  async function hasMany(hashes: ReadonlyArray<string>): Promise<ReadonlySet<string>> {
    const unique = [...new Set(hashes)].filter((h) => HEX64.test(h));
    if (unique.length === 0) return new Set();
    const present = await transact("readonly", (store) => {
      const found = new Set<string>();
      for (const hash of unique) {
        const request = store.count(hash);
        request.onsuccess = () => {
          if (request.result > 0) found.add(hash);
        };
      }
      return () => found;
    });
    return present;
  }

  async function get(hash: string): Promise<Uint8Array | undefined> {
    if (!HEX64.test(hash)) return undefined;
    const found = await readMany([hash]);
    const value = found.get(hash);
    return isStored(value, hash) ? value.bytes : undefined;
  }

  /** Assumes the critical section is held. */
  async function putManyLocked(items: ReadonlyArray<AttachmentPutItem>): Promise<AttachmentPutResult> {
    // Verify BEFORE any transaction: shape, size, and that the bytes hash to their key.
    const unique = new Map<string, Uint8Array>();
    for (const item of items) {
      if (item === null || typeof item !== "object" || !HEX64.test(item.sha256)) throw invalid("attachment key must be 64 lowercase hex characters");
      if (!(item.bytes instanceof Uint8Array)) throw invalid("attachment bytes must be a Uint8Array");
      if (item.bytes.length < 1 || item.bytes.length > maxBytes) throw invalid("attachment size is outside the allowed range");
      if (unique.has(item.sha256)) continue;
      if ((await sha256Hex(item.bytes)) !== item.sha256) throw invalid("attachment bytes do not match their SHA-256");
      unique.set(item.sha256, item.bytes);
    }
    if (unique.size === 0) return { added: [], reused: [] };
    // (a) one readonly transaction reads the existing records for the batch keys.
    const existing = await readMany([...unique.keys()]);
    // (b) outside any transaction, classify each existing record: valid (reused) or corrupt (replaced).
    const toWrite: string[] = [];
    const reused: string[] = [];
    for (const [hash] of unique) {
      const value = existing.get(hash);
      if (value === undefined) {
        toWrite.push(hash);
        continue;
      }
      const valid = isStored(value, hash) && value.bytes.length <= maxBytes && (await sha256Hex(value.bytes)) === hash;
      if (valid) reused.push(hash);
      else toWrite.push(hash);
    }
    // (c) one readwrite transaction puts every absent and corrupt key, and nothing else.
    if (toWrite.length > 0) {
      const storedAt = Date.now();
      await transact("readwrite", (store) => {
        for (const hash of toWrite) {
          const bytes = unique.get(hash) as Uint8Array;
          // An own copy: structured cloning a view would otherwise store its whole backing buffer.
          const record: StoredAttachment = { sha256: hash, size: bytes.length, bytes: new Uint8Array(bytes), storedAt };
          store.put(record);
        }
        return () => undefined;
      });
    }
    return { added: toWrite, reused };
  }

  /** Assumes the critical section is held. */
  async function deleteLocked(hashes: ReadonlyArray<string>): Promise<void> {
    const keys = [...new Set(hashes)].filter((h) => HEX64.test(h));
    if (keys.length === 0) return;
    await transact("readwrite", (store) => {
      for (const hash of keys) store.delete(hash);
      return () => undefined;
    });
  }

  async function exclusive<T>(run: () => Promise<T>): Promise<T> {
    const locks = webLocks();
    if (locks === undefined) return inProcessExclusive(lockName, run);
    let value: T | undefined;
    let done = false;
    await locks.request(lockName, { mode: "exclusive" }, async () => {
      value = await run();
      done = true;
    });
    if (!done) throw new PersistenceError("StorageInUseError", "GhostSync Persist: the attachment lock was not granted");
    return value as T;
  }

  return {
    async has(hash) {
      return (await hasMany([hash])).has(hash);
    },
    hasMany,
    get,
    putMany: (items) => exclusive(() => putManyLocked(items)),
    delete: (hashes) => exclusive(() => deleteLocked(hashes)),
    async count() {
      return transact("readonly", (store) => {
        let n = 0;
        const request = store.count();
        request.onsuccess = () => {
          n = request.result;
        };
        return () => n;
      });
    },
    exclusive,
    asSink() {
      return {
        exclusive,
        stage: putManyLocked,
        // Without Web Locks cross-tab exclusion cannot be shown, so a rollback could delete bytes
        // another tab just reused. It deletes nothing; staged bytes stay unreferenced and harmless.
        rollback: async (hashes) => {
          if (webLocks() === undefined) return;
          await deleteLocked(hashes);
        },
      };
    },
    close() {
      closedByUser = true;
      conn?.close();
      conn = undefined;
    },
  };
}
