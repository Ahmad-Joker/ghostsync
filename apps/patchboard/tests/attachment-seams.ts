/**
 * Test rig for the attachment controller paths: a real SessionController opened through its injectable
 * `openReplica` over a fake persisted session backed by a real Kit replica, plus an in-memory attachment store.
 */
import { createKit, type Replica } from "@ghostsync/kit";
import { PersistenceError, type AttachmentStore, type PersistSession } from "@ghostsync/persist";
import { attachmentRefId } from "@ghostsync/attachments";
import { prepareAttachment, type PreparedAttachment } from "@ghostsync/attachments/browser";
import { cardAdapter } from "../src/model/adapters.js";
import { attachmentAdapter } from "../src/model/attachments.js";
import { SessionController } from "../src/session/session-controller.js";

export const BOARD = "test-board";

export class MemStore {
  readonly map = new Map<string, Uint8Array>();
  putCalls = 0;
  stageCalls = 0;
  failPut: Error | undefined;
  closed = 0;

  async has(hash: string): Promise<boolean> {
    return this.map.has(hash);
  }
  async hasMany(hashes: ReadonlyArray<string>): Promise<ReadonlySet<string>> {
    return new Set(hashes.filter((h) => this.map.has(h)));
  }
  async get(hash: string): Promise<Uint8Array | undefined> {
    return this.map.get(hash);
  }
  async putMany(items: ReadonlyArray<{ sha256: string; bytes: Uint8Array }>): Promise<{ added: string[]; reused: string[] }> {
    this.putCalls += 1;
    if (this.failPut !== undefined) throw this.failPut;
    const added: string[] = [];
    const reused: string[] = [];
    for (const i of items) {
      if (this.map.has(i.sha256)) reused.push(i.sha256);
      else {
        this.map.set(i.sha256, i.bytes.slice());
        added.push(i.sha256);
      }
    }
    return { added, reused };
  }
  async delete(hashes: ReadonlyArray<string>): Promise<void> {
    for (const h of hashes) this.map.delete(h);
  }
  async count(): Promise<number> {
    return this.map.size;
  }
  exclusive<T>(run: () => Promise<T>): Promise<T> {
    return run();
  }
  asSink(): ReturnType<AttachmentStore["asSink"]> {
    return {
      exclusive: (run) => run(),
      stage: (items) => {
        this.stageCalls += 1;
        return this.putMany(items);
      },
      rollback: (hashes) => this.delete(hashes),
    };
  }
  close(): void {
    this.closed += 1;
  }
}

export interface Device {
  readonly c: SessionController;
  readonly replica: Replica;
  readonly store: MemStore;
  readonly calls: { apply: number; flush: number };
  readonly downloads: Array<{ bytes: Uint8Array; name: string }>;
  readonly flush: { fail: boolean; hold: Promise<void> | undefined };
  /** Adapters passed to the session's `collection()` (the live collections the controller opened). */
  readonly opened: unknown[];
  /** The `importView.state` seen at every controller notification, in order (`undefined` when no import view). */
  readonly states: Array<string | undefined>;
  /** Set `fail` to make the session close reject with CloseFailedError (enters the recovery phase). */
  readonly close: { fail: boolean };
}

class MemStorage {
  private readonly m = new Map<string, string>();
  get length(): number {
    return this.m.size;
  }
  clear(): void {
    this.m.clear();
  }
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  key(i: number): string | null {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
}

function installBrowserStubs(): void {
  const g = globalThis as unknown as { history?: unknown; location?: unknown };
  g.history ??= { replaceState: (): void => undefined };
  g.location ??= { pathname: "/", search: "" };
}

/** Open a controller on `board` with its own replica and store (one simulated device). */
export async function openDevice(board = BOARD, store = new MemStore(), opts: { seed?: Uint8Array } = {}): Promise<Device> {
  installBrowserStubs();
  const replica = createKit().createReplica(board, opts.seed);
  const opened: unknown[] = [];
  const states: Array<string | undefined> = [];
  let ctl: SessionController | undefined;
  const close = { fail: false };
  const calls = { apply: 0, flush: 0 };
  const flush: Device["flush"] = { fail: false, hold: undefined };
  const downloads: Device["downloads"] = [];
  const session = {
    identity: { app: "patchboard", documentId: board, replicaId: "replica-1" },
    storageKey: "k",
    restored: false,
    state: "saved",
    collection: <T>(adapter: Parameters<Replica["collection"]>[0]) => {
      opened.push(adapter);
      return replica.collection(adapter as never) as unknown as T;
    },
    exportState: () => replica.exportState(),
    applyUpdate: (carrier: Parameters<Replica["applyUpdate"]>[0]) => {
      calls.apply += 1;
      return replica.applyUpdate(carrier);
    },
    subscribe: () => () => undefined,
    flush: async () => {
      calls.flush += 1;
      if (flush.hold !== undefined) await flush.hold;
      if (flush.fail) throw Object.assign(new Error("aborted"), { name: "PersistenceError", code: "TransactionAbortError" });
    },
    close: async () => {
      if (close.fail) throw new PersistenceError("CloseFailedError", "close failed");
    },
    dispose: async () => undefined,
  } as unknown as PersistSession;
  const c = new SessionController(new MemStorage() as unknown as Storage, () => states.push(ctl?.importView?.state), () => undefined, {
    openReplica: async () => session,
    openAttachmentStore: async () => store as unknown as AttachmentStore,
    download: (bytes, name) => downloads.push({ bytes: bytes.slice(), name }),
    now: () => 1_700_000_000_000,
  });
  const ok = await c.open(board);
  if (!ok) throw new Error(`open failed: ${c.errorMessage}`);
  ctl = c;
  return { c, replica, store, calls, downloads, flush, opened, states, close };
}

export async function prepared(name: string, bytes: Uint8Array): Promise<PreparedAttachment> {
  const r = await prepareAttachment(new File([bytes as BlobPart], name));
  if (!r.ok) throw new Error(`fixture rejected: ${r.message}`);
  return r.prepared;
}

export const fileOf = (bytes: Uint8Array, name = "peer.gscap"): File => new File([bytes as BlobPart], name);

export function cardIds(d: Device): string[] {
  const m = d.c.model;
  if (m === undefined) return [];
  return [...m.columns.todo, ...m.columns.doing, ...m.columns.done].map((p) => p.id);
}

/** Let pending availability lookups (fire-and-forget promises) settle. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
}

/**
 * Write `count` valid reference records (synthetic hashes, no stored bytes) for `owner` straight into a replica, the way a
 * hostile or merged peer state would hold them. Creates the owner card when it does not exist yet.
 */
export function writeSyntheticRefs(replica: Replica, owner: string, count: number, firstIndex = 0): void {
  const cards = replica.collection(cardAdapter);
  if (!cards.getResult(owner).ok) cards.put(owner, { title: "Hostile card", notes: "", placement: "todo|00001024" });
  const refs = replica.collection(attachmentAdapter);
  for (let i = firstIndex; i < firstIndex + count; i += 1) {
    const sha256 = i.toString(16).padStart(64, "0");
    refs.put(attachmentRefId(owner, sha256), {
      ownerId: owner,
      sha256,
      name: `file-${String(i).padStart(4, "0")}.txt`,
      mime: "text/plain",
      size: 10,
      createdAt: 1,
      createdBy: "peer",
    });
  }
}
