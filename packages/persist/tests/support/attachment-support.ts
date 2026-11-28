/** Test support for the attachment store (not a test file). Fast feedback on fake-indexeddb, not acceptance evidence. */
import { createHash } from "node:crypto";

export function hashOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function itemOf(text: string): { sha256: string; bytes: Uint8Array } {
  const bytes = new TextEncoder().encode(text);
  return { sha256: hashOf(bytes), bytes };
}

/** Open the database at an explicit version (no upgrade handler unless given). */
export function rawOpen(name: string, version?: number, upgrade?: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
    if (upgrade !== undefined) request.onupgradeneeded = () => upgrade(request.result);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** A version 1 database exactly as the previous build created it: only the `replicas` store. */
export async function createVersion1Database(name: string, records: ReadonlyArray<Record<string, unknown>> = []): Promise<void> {
  const db = await rawOpen(name, 1, (d) => {
    d.createObjectStore("replicas", { keyPath: "storageKey" });
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("replicas", "readwrite");
    for (const record of records) tx.objectStore("replicas").put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function rawGet(name: string, store: string, key: IDBValidKey): Promise<unknown> {
  const db = await rawOpen(name);
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const request = db.transaction(store, "readonly").objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function rawPut(name: string, store: string, value: unknown): Promise<void> {
  const db = await rawOpen(name);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/**
 * A fake `navigator.locks` that queues requests per name FIFO, like the real API: a nested
 * request for a name its own holder owns waits behind the holder (and would never finish).
 * It counts every request.
 */
export class QueueingLocks {
  readonly requests: string[] = [];
  readonly #tails = new Map<string, Promise<unknown>>();
  request(name: string, _options: unknown, callback: (lock: { name: string }) => Promise<unknown> | unknown): Promise<unknown> {
    this.requests.push(name);
    const previous = this.#tails.get(name) ?? Promise.resolve();
    const run = previous.then(() => callback({ name }));
    this.#tails.set(name, run.catch(() => undefined));
    return run;
  }
}

/** Install a replacement `navigator.locks` (or none) and return a restore function. */
export function installLocks(replacement: unknown): () => void {
  const nav = globalThis.navigator as unknown as { locks?: unknown };
  const original = Object.getOwnPropertyDescriptor(nav, "locks");
  Object.defineProperty(nav, "locks", { value: replacement, configurable: true, writable: true });
  return () => {
    if (original === undefined) delete (nav as { locks?: unknown }).locks;
    else Object.defineProperty(nav, "locks", original);
  };
}

/** Wrap `IDBDatabase.prototype.transaction` to observe (and optionally break) transaction creation. */
export function spyTransactions(): {
  readonly modes: string[];
  readonly openAtDigest: number[];
  throwInvalidState(times: number): void;
  restore(): void;
} {
  const proto = IDBDatabase.prototype;
  const real = proto.transaction;
  const modes: string[] = [];
  const openAtDigest: number[] = [];
  let open = 0;
  let invalidStateLeft = 0;
  proto.transaction = function patched(this: IDBDatabase, ...args: Parameters<IDBDatabase["transaction"]>): IDBTransaction {
    if (invalidStateLeft > 0) {
      invalidStateLeft--;
      throw new DOMException("The database connection is closing.", "InvalidStateError");
    }
    const tx = real.apply(this, args);
    modes.push(String(args[1] ?? "readonly"));
    open++;
    const done = () => {
      open--;
    };
    tx.addEventListener("complete", done);
    tx.addEventListener("abort", done);
    return tx;
  } as IDBDatabase["transaction"];
  const subtle = globalThis.crypto.subtle;
  const realDigest = subtle.digest.bind(subtle);
  subtle.digest = ((...args: Parameters<SubtleCrypto["digest"]>) => {
    openAtDigest.push(open);
    return realDigest(...args);
  }) as SubtleCrypto["digest"];
  return {
    modes,
    openAtDigest,
    throwInvalidState: (times) => {
      invalidStateLeft = times;
    },
    restore: () => {
      proto.transaction = real;
      subtle.digest = realDigest as SubtleCrypto["digest"];
    },
  };
}

/** Abort the first READWRITE transaction after its first put, with the given error name on `tx.error`. */
export function armReadwriteAbort(errorName: string): { restore(): void } {
  const proto = IDBDatabase.prototype;
  const real = proto.transaction;
  let armed = true;
  proto.transaction = function patched(this: IDBDatabase, ...args: Parameters<IDBDatabase["transaction"]>): IDBTransaction {
    const tx = real.apply(this, args);
    if (armed && args[1] === "readwrite") {
      armed = false;
      Object.defineProperty(tx, "error", { get: () => new DOMException("simulated", errorName), configurable: true });
      const realObjectStore = tx.objectStore.bind(tx);
      tx.objectStore = (name: string): IDBObjectStore => {
        const store = realObjectStore(name);
        const realPut = store.put.bind(store);
        store.put = (value: unknown, key?: IDBValidKey): IDBRequest<IDBValidKey> => {
          const request = realPut(value as never, key as never);
          try {
            tx.abort();
          } catch {
            // already settling
          }
          return request;
        };
        return store;
      };
    }
    return tx;
  } as IDBDatabase["transaction"];
  return {
    restore: () => {
      armed = false;
      proto.transaction = real;
    },
  };
}
