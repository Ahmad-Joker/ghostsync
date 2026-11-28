import { describe, expect, it } from "vitest";
import { ImportVerificationError } from "@ghostsync/attachments";
import { importCapsuleWithAttachments, isCapsuleError } from "../src/index.js";
import type { DecodedAnyCapsule } from "../src/index.js";
import { APP, DOC, capsuleOf, rejection } from "./helpers.js";
import { FakeSink, persistedTarget, replicaWithEntries, resealV2, sampleFiles, v2Capsule } from "./attachments-helpers.js";

function fresh() {
  const replica = replicaWithEntries({ local: "yes" });
  return { replica, ...persistedTarget(replica), sink: new FakeSink() };
}

describe("importCapsuleWithAttachments (U-ATT-24)", () => {
  it("stages the blobs, applies the update, flushes and reports added blobs", async () => {
    const { replica, target, calls, sink } = fresh();
    const source = replicaWithEntries({ remote: "1" });
    const files = sampleFiles();
    const result = await importCapsuleWithAttachments(target, sink, await v2Capsule(files, source));
    expect(result.persisted).toBe(true);
    expect(result.attachments.added).toHaveLength(3);
    expect(result.attachments.reused).toEqual([]);
    expect(replica.get("remote")).toBe("1");
    expect(calls).toEqual({ apply: 1, flush: 1 });
    expect(sink.log).toEqual(["exclusive:start", "stage", "exclusive:end"]);
    for (const f of files) expect(sink.store.get(f.sha256)).toEqual(f.bytes);
  });

  it("calls sink.exclusive exactly once and stage inside it", async () => {
    const { target, sink } = fresh();
    await importCapsuleWithAttachments(target, sink, await v2Capsule());
    expect(sink.exclusiveCalls).toBe(1);
    expect(sink.log.indexOf("stage")).toBeGreaterThan(sink.log.indexOf("exclusive:start"));
    expect(sink.log.indexOf("stage")).toBeLessThan(sink.log.indexOf("exclusive:end"));
  });

  it("importing the same capsule twice adds no second blob and reports every blob reused", async () => {
    const { replica, target, sink } = fresh();
    const bytes = await v2Capsule();
    await importCapsuleWithAttachments(target, sink, bytes);
    const stateAfterFirst = replica.getState();
    const second = await importCapsuleWithAttachments(target, sink, bytes);
    expect(second.attachments.added).toEqual([]);
    expect(second.attachments.reused).toHaveLength(3);
    expect(sink.store.size).toBe(3);
    expect(replica.getState()).toEqual(stateAfterFirst);
  });

  it.each([
    ["app", { app: "patchboard" }, "AppIdentityMismatch"],
    ["document", { documentId: "other-doc" }, "DocumentIdentityMismatch"],
  ] as const)("a wrong %s is rejected with zero staging and zero apply", async (_label, targetOverride, code) => {
    const replica = replicaWithEntries();
    const { target, calls } = persistedTarget(replica, targetOverride);
    const sink = new FakeSink();
    const error = await rejection(importCapsuleWithAttachments(target, sink, await v2Capsule()));
    expect(isCapsuleError(error, code)).toBe(true);
    expect(sink.stageCalls).toBe(0);
    expect(sink.exclusiveCalls).toBe(0);
    expect(calls).toEqual({ apply: 0, flush: 0 });
  });

  it("a tampered capsule is rejected with zero staging and zero apply", async () => {
    const { target, calls, sink } = fresh();
    const bytes = (await v2Capsule()).slice();
    bytes[bytes.length - 3] = (bytes[bytes.length - 3] as number) ^ 0x55;
    const error = await rejection(importCapsuleWithAttachments(target, sink, bytes));
    expect(isCapsuleError(error, "ChecksumMismatch")).toBe(true);
    expect(sink.stageCalls).toBe(0);
    expect(calls.apply).toBe(0);
    expect(sink.store.size).toBe(0);
  });

  it("verifyDecoded runs before staging; its asynchronous rejection stages and applies nothing", async () => {
    const { target, calls, sink } = fresh();
    const order: string[] = [];
    const error = await rejection(
      importCapsuleWithAttachments(target, sink, await v2Capsule(), {
        verifyDecoded: async (decoded: DecodedAnyCapsule) => {
          order.push(`verify:${decoded.attachments.length}`);
          await Promise.resolve();
          order.push(`exclusive-so-far:${sink.exclusiveCalls}`);
          throw new ImportVerificationError("UnreferencedBlob", "unused");
        },
      }),
    );
    expect(isCapsuleError(error, "AttachmentRejected")).toBe(true);
    expect((error as { reason?: string }).reason).toBe("UnreferencedBlob");
    expect(order).toEqual(["verify:3", "exclusive-so-far:0"]);
    expect(sink.stageCalls).toBe(0);
    expect(calls).toEqual({ apply: 0, flush: 0 });
  });

  it("a successful asynchronous verifyDecoded is awaited before sink.exclusive", async () => {
    const { target, sink } = fresh();
    let verified = false;
    await importCapsuleWithAttachments(target, sink, await v2Capsule(), {
      verifyDecoded: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        verified = true;
      },
    });
    expect(verified).toBe(true);
    expect(sink.log[0]).toBe("exclusive:start");
  });

  it("a verifyDecoded failure that is not a CapsuleError is converted to SdkRejection", async () => {
    const { target, sink } = fresh();
    const error = await rejection(
      importCapsuleWithAttachments(target, sink, await v2Capsule(), {
        verifyDecoded: () => {
          throw new Error("boom");
        },
      }),
    );
    expect(isCapsuleError(error, "SdkRejection")).toBe(true);
    expect(sink.stageCalls).toBe(0);
  });

  it("rolls back exactly the blobs this import added when applyUpdate fails, and keeps pre-existing blobs", async () => {
    const replica = replicaWithEntries();
    const { target, calls } = persistedTarget(replica, { applyRejects: true });
    const sink = new FakeSink();
    const files = sampleFiles();
    sink.store.set(files[0]!.sha256, files[0]!.bytes.slice());
    const error = await rejection(importCapsuleWithAttachments(target, sink, await v2Capsule(files)));
    expect(isCapsuleError(error, "SdkRejection")).toBe(true);
    expect(sink.rollbackCalls).toHaveLength(1);
    expect(new Set(sink.rollbackCalls[0])).toEqual(new Set([files[1]!.sha256, files[2]!.sha256]));
    expect([...sink.store.keys()]).toEqual([files[0]!.sha256]);
    expect(calls.flush).toBe(0);
    expect(replica.getState()).toEqual(replicaWithEntries().getState());
  });

  it("rolls back when applyUpdate throws and reports the original error even if rollback fails", async () => {
    const replica = replicaWithEntries();
    const { target } = persistedTarget(replica, { applyThrows: new Error("closed") });
    const sink = new FakeSink();
    sink.failRollback = true;
    const error = await rejection(importCapsuleWithAttachments(target, sink, await v2Capsule()));
    expect(isCapsuleError(error, "TargetUnavailable")).toBe(true);
    expect(sink.rollbackCalls).toHaveLength(1);
  });

  it("a staging failure applies nothing and propagates the storage error", async () => {
    const { target, calls, sink } = fresh();
    sink.failStage = new Error("quota");
    await expect(importCapsuleWithAttachments(target, sink, await v2Capsule())).rejects.toThrow("quota");
    expect(calls.apply).toBe(0);
    expect(sink.rollbackCalls).toEqual([]);
  });

  it("a flush failure reports persisted:false and keeps the staged blobs", async () => {
    const replica = replicaWithEntries();
    const { target } = persistedTarget(replica, { flushError: new Error("disk full") });
    const sink = new FakeSink();
    const result = await importCapsuleWithAttachments(target, sink, await v2Capsule());
    expect(result.applied).toBe(true);
    expect(result.persisted).toBe(false);
    expect(result.saveError?.message).toBe("disk full");
    expect(sink.store.size).toBe(3);
    expect(sink.rollbackCalls).toEqual([]);
  });

  it("version 1 bytes take the unchanged path: no sink call at all", async () => {
    const replica = replicaWithEntries();
    const { target, calls } = persistedTarget(replica);
    const sink = new FakeSink();
    const result = await importCapsuleWithAttachments(target, sink, await capsuleOf(replicaWithEntries({ x: "1" })));
    expect(result.persisted).toBe(true);
    expect(result.attachments).toEqual({ added: [], reused: [] });
    expect(sink.exclusiveCalls).toBe(0);
    expect(sink.stageCalls).toBe(0);
    expect(calls).toEqual({ apply: 1, flush: 1 });
  });

  it("a manifest that disagrees with its payload applies nothing and stages nothing", async () => {
    const { target, calls, sink } = fresh();
    const bad = resealV2(await v2Capsule(), (meta) => {
      (meta["attachments"] as Array<{ offset: number }>)[1]!.offset += 1;
    });
    await expect(importCapsuleWithAttachments(target, sink, bad)).rejects.toSatisfy((e) => isCapsuleError(e, "AttachmentRejected"));
    expect(calls.apply).toBe(0);
    expect(sink.stageCalls).toBe(0);
  });

  it("argument checks are TypeErrors, not CapsuleErrors", async () => {
    const { target, sink } = fresh();
    await expect(importCapsuleWithAttachments({} as never, sink, new Uint8Array(1))).rejects.toBeInstanceOf(TypeError);
    await expect(importCapsuleWithAttachments(target, {} as never, new Uint8Array(1))).rejects.toBeInstanceOf(TypeError);
    expect(APP).toBe("fieldledger");
    expect(DOC).toBe("doc-1");
  });
});
