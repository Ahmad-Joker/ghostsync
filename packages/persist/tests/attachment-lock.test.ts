/**
 * U-ATT-32: the critical section of the attachment store, driven through the real capsule
 * import function. A fake `navigator.locks` queues requests per name (a nested request
 * waits behind its own holder, which would never finish) and counts calls.
 * FAST FEEDBACK on fake-indexeddb, not acceptance evidence.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createKit } from "@ghostsync/kit";
import type { ApplyOutcome, Replica, State } from "@ghostsync/kit";
import { encodeCapsule, importCapsuleWithAttachments, type PersistTarget } from "@ghostsync/capsule";
import { openAttachmentStore } from "../src/attachment-store.js";
import { uniqueDbName } from "./support/fake-reset.js";
import { QueueingLocks, hashOf, installLocks, itemOf } from "./support/attachment-support.js";

const APP = "patchboard";
const DOC = "board-1";
const restores: Array<() => void> = [];
afterEach(() => {
  while (restores.length > 0) restores.pop()?.();
});

function textFile(name: string, text: string): { sha256: string; name: string; bytes: Uint8Array } {
  const bytes = new TextEncoder().encode(text);
  return { sha256: hashOf(bytes), name, bytes };
}

async function capsuleWith(files: ReadonlyArray<{ sha256: string; name: string; bytes: Uint8Array }>): Promise<Uint8Array> {
  const source = createKit().createReplica(DOC);
  source.set("k", "v");
  return encodeCapsule({ app: APP, documentId: DOC, update: source.exportState(), attachments: files });
}

function target(replica: Replica, opts: { reject?: boolean } = {}): PersistTarget & { applied: number } {
  const t = {
    applied: 0,
    identity: { app: APP, documentId: DOC },
    applyUpdate(carrier: unknown): ApplyOutcome {
      t.applied++;
      if (opts.reject === true) return { ok: false, reason: "malformedUpdate" };
      return replica.applyUpdate(carrier);
    },
    async flush(): Promise<void> {},
    getState(): State {
      return replica.getState();
    },
  };
  return t;
}

describe("one import issues exactly one lock request (AC-ATT-005-9)", () => {
  it("a successful import takes the section once and completes", async () => {
    const locks = new QueueingLocks();
    restores.push(installLocks(locks));
    const dbName = uniqueDbName("lock");
    const store = await openAttachmentStore({ dbName });
    const files = [textFile("a.txt", "alpha"), textFile("b.txt", "beta")];
    const replica = createKit().createReplica(DOC);
    const result = await importCapsuleWithAttachments(target(replica), store.asSink(), await capsuleWith(files));
    expect(result.persisted).toBe(true);
    expect(result.attachments.added).toHaveLength(2);
    expect(locks.requests).toEqual([`ghostsync-attachments:${dbName}`]);
    expect(await store.get(files[0]!.sha256)).toEqual(files[0]!.bytes);
    store.close();
  });

  it("a failed import (apply rejected) also takes it once, and rolls back exactly the keys it added", async () => {
    const locks = new QueueingLocks();
    restores.push(installLocks(locks));
    const store = await openAttachmentStore({ dbName: uniqueDbName("lock") });
    const kept = textFile("kept.txt", "already on this device");
    await store.putMany([kept]);
    locks.requests.length = 0;
    const fresh = textFile("fresh.txt", "staged by the import");
    const replica = createKit().createReplica(DOC);
    await expect(importCapsuleWithAttachments(target(replica, { reject: true }), store.asSink(), await capsuleWith([kept, fresh]))).rejects.toMatchObject({
      code: "SdkRejection",
    });
    expect(locks.requests).toHaveLength(1);
    expect(await store.has(fresh.sha256)).toBe(false);
    expect(await store.get(kept.sha256)).toEqual(kept.bytes);
    expect(replica.getState()).toEqual({});
    store.close();
  });

  it("a wrong-document capsule takes no lock and stages nothing", async () => {
    const locks = new QueueingLocks();
    restores.push(installLocks(locks));
    const store = await openAttachmentStore({ dbName: uniqueDbName("lock") });
    const replica = createKit().createReplica("another-doc");
    const t = target(replica);
    await expect(
      importCapsuleWithAttachments({ ...t, identity: { app: APP, documentId: "another-doc" } } as PersistTarget, store.asSink(), await capsuleWith([textFile("a.txt", "a")])),
    ).rejects.toMatchObject({ code: "DocumentIdentityMismatch" });
    expect(locks.requests).toEqual([]);
    expect(await store.count()).toBe(0);
    store.close();
  });
});

describe("one critical section per public write (AC-ATT-005-7)", () => {
  it("putMany and delete each take the section once, under the documented name; stage and rollback inside an import take none of their own", async () => {
    const locks = new QueueingLocks();
    restores.push(installLocks(locks));
    const dbName = uniqueDbName("lock");
    const name = `ghostsync-attachments:${dbName}`;
    const store = await openAttachmentStore({ dbName });
    const item = itemOf("public write");
    await store.putMany([item]);
    expect(locks.requests).toEqual([name]);
    locks.requests.length = 0;
    await store.delete([item.sha256]);
    expect(locks.requests).toEqual([name]);
    locks.requests.length = 0;
    const sink = store.asSink();
    const inside = textFile("inside.txt", "staged inside the section");
    await sink.exclusive(async () => {
      await sink.stage([inside]);
      await sink.rollback([inside.sha256]);
    });
    expect(locks.requests).toEqual([name]);
    expect(await store.has(inside.sha256)).toBe(false);
    store.close();
  });
});
describe("serialization with public writes (AC-ATT-005-10)", () => {
  it("a public putMany issued during an import resolves only after the import's section ends", async () => {
    const locks = new QueueingLocks();
    restores.push(installLocks(locks));
    const store = await openAttachmentStore({ dbName: uniqueDbName("lock") });
    const sink = store.asSink();
    const log: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slowSink = {
      exclusive: sink.exclusive,
      stage: async (items: Parameters<typeof sink.stage>[0]) => {
        log.push("stage:start");
        await gate;
        const result = await sink.stage(items);
        log.push("stage:end");
        return result;
      },
      rollback: sink.rollback,
    };
    const file = textFile("a.txt", "held open");
    const replica = createKit().createReplica(DOC);
    const importing = importCapsuleWithAttachments(target(replica), slowSink, await capsuleWith([file])).then(() => log.push("import:end"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const concurrent = store.putMany([itemOf("from another writer")]).then(() => log.push("put:end"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(log).toEqual(["stage:start"]);
    release();
    await Promise.all([importing, concurrent]);
    expect(log.indexOf("import:end")).toBeLessThan(log.indexOf("put:end"));
    expect(locks.requests).toHaveLength(2);
    store.close();
  });

  it("a concurrent putMany of the same hash never loses its bytes to the import's rollback", async () => {
    const locks = new QueueingLocks();
    restores.push(installLocks(locks));
    const store = await openAttachmentStore({ dbName: uniqueDbName("lock") });
    const file = textFile("a.txt", "contested bytes");
    const replica = createKit().createReplica(DOC);
    const failing = importCapsuleWithAttachments(target(replica, { reject: true }), store.asSink(), await capsuleWith([file]));
    const concurrent = store.putMany([{ sha256: file.sha256, bytes: file.bytes }]);
    const [importOutcome, putOutcome] = await Promise.allSettled([failing, concurrent]);
    expect(importOutcome.status).toBe("rejected");
    expect(putOutcome.status).toBe("fulfilled");
    // The import ran first and rolled back what it added; the queued put then stored the bytes itself.
    expect(await store.get(file.sha256)).toEqual(file.bytes);
    if (putOutcome.status === "fulfilled") expect(putOutcome.value.added).toEqual([file.sha256]);
    store.close();
  });
});

describe("without Web Locks (AC-ATT-005-11)", () => {
  it("rollback deletes nothing: staged and pre-existing bytes both stay, and the document is unchanged", async () => {
    restores.push(installLocks(undefined));
    const store = await openAttachmentStore({ dbName: uniqueDbName("lock") });
    const kept = textFile("kept.txt", "pre-existing");
    const staged = textFile("staged.txt", "staged by the failed import");
    await store.putMany([kept]);
    const replica = createKit().createReplica(DOC);
    await expect(importCapsuleWithAttachments(target(replica, { reject: true }), store.asSink(), await capsuleWith([kept, staged]))).rejects.toMatchObject({
      code: "SdkRejection",
    });
    expect(await store.has(kept.sha256)).toBe(true);
    expect(await store.has(staged.sha256)).toBe(true);
    expect(replica.getState()).toEqual({});
    store.close();
  });

  it("a successful import still completes through the in-process mutex", async () => {
    restores.push(installLocks(undefined));
    const store = await openAttachmentStore({ dbName: uniqueDbName("lock") });
    const file = textFile("a.txt", "no locks needed");
    const replica = createKit().createReplica(DOC);
    const result = await importCapsuleWithAttachments(target(replica), store.asSink(), await capsuleWith([file]));
    expect(result.attachments.added).toEqual([file.sha256]);
    expect(replica.get("k")).toBe("v");
    store.close();
  });
});
