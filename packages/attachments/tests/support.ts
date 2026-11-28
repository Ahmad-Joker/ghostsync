/** Shared in-memory fakes for service, merge and verification tests (not a test file). */
import { createHash } from "node:crypto";
import { createKit } from "@ghostsync/kit";
import type { EntityAdapter, Fields, Replica } from "@ghostsync/kit";
import {
  AttachmentService,
  createAttachmentRefAdapter,
  type AttachmentRef,
  type BlobStoreLike,
  type PreparedAttachmentLike,
  type RefCollectionLike,
} from "../src/index.js";
import { canonicalMimeOf } from "../src/index.js";

export const APP = "patchboard";
export const DOC = "board-1";

export function sha(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function prep(name: string, bytes: Uint8Array): PreparedAttachmentLike {
  return { name, mime: canonicalMimeOf(name) ?? "application/octet-stream", size: bytes.length, sha256: sha(bytes), bytes };
}

/** In-memory blob store with corruption and failure hooks. */
export class MemStore implements BlobStoreLike {
  readonly map = new Map<string, Uint8Array>();
  puts = 0;
  failNext: Error | undefined;
  async hasMany(hashes: ReadonlyArray<string>): Promise<ReadonlySet<string>> {
    return new Set(hashes.filter((h) => this.map.has(h)));
  }
  async get(hash: string): Promise<Uint8Array | undefined> {
    return this.map.get(hash);
  }
  async putMany(items: ReadonlyArray<{ readonly sha256: string; readonly bytes: Uint8Array }>) {
    this.puts++;
    if (this.failNext !== undefined) {
      const error = this.failNext;
      this.failNext = undefined;
      throw error;
    }
    const added: string[] = [];
    const reused: string[] = [];
    for (const item of items) {
      if (this.map.has(item.sha256)) reused.push(item.sha256);
      else {
        this.map.set(item.sha256, item.bytes.slice());
        added.push(item.sha256);
      }
    }
    return { added, reused };
  }
}

export const cardAdapter: EntityAdapter<{ title: string }> = {
  schema: { app: APP, entityType: "card", schemaVersion: 1 },
  validate: () => undefined,
  toFields: (e): Fields => ({ title: e.title }),
  fromFields: (f: Fields) => ({ title: String(f["title"]) }),
};

export function ownerExistsIn(replica: Replica, ownerId: string): boolean {
  return replica.collection(cardAdapter).has(ownerId);
}

export interface Device {
  readonly replica: Replica;
  readonly store: MemStore;
  readonly service: AttachmentService;
  readonly refs: () => RefCollectionLike;
  addCard(id: string): void;
  clock: { now: number };
}

/** One device: its own replica, store and service. The attachment collection opens lazily. */
export function device(replicaId: string, seed?: Uint8Array): Device {
  const replica = seed === undefined ? createKit().createReplica(DOC) : createKit().createReplica(DOC, seed);
  const store = new MemStore();
  const adapter = createAttachmentRefAdapter(APP);
  let opened: RefCollectionLike | undefined;
  const clock = { now: 1_700_000_000_000 };
  const open = (): RefCollectionLike => {
    opened ??= replica.collection(adapter) as unknown as RefCollectionLike;
    return opened;
  };
  const service = new AttachmentService({
    current: () => opened,
    open,
    store,
    now: () => clock.now++,
    replicaId,
    ownerExists: (id) => ownerExistsIn(replica, id),
  });
  return {
    replica,
    store,
    service,
    refs: open,
    addCard: (id) => replica.collection(cardAdapter).put(id, { title: id }),
    clock,
  };
}

export function exchange(from: Device, to: Device): void {
  const outcome = to.replica.applyUpdate(from.replica.exportState());
  if (!outcome.ok) throw new Error("exchange failed");
}

export type { AttachmentRef };
