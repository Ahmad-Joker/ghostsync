import { afterEach, describe, expect, it, vi } from "vitest";
import { ATTACHMENT_CAPSULE_MAX_BYTES, MAX_V2_META_BYTES, decodeAnyCapsule, encodeCapsule, isCapsuleError } from "../src/index.js";
import { APP, DOC, rejection } from "./helpers.js";
import { attachmentOf, replicaWithEntries, resealV2, sizedPng, v2Capsule } from "./attachments-helpers.js";

const MIB = 1024 * 1024;

function digestSpy() {
  return vi.spyOn(globalThis.crypto.subtle, "digest");
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function reasonOf(promise: Promise<unknown>): Promise<string | undefined> {
  const error = await rejection(promise);
  expect(isCapsuleError(error)).toBe(true);
  return (error as { reason?: string }).reason;
}

describe("attachment limits, judged from the manifest BEFORE any payload is hashed", () => {
  it("pins the version 2 maximum raw size", () => {
    expect(ATTACHMENT_CAPSULE_MAX_BYTES).toBe(29_425_675);
    expect(MAX_V2_META_BYTES).toBe(65_536);
  });

  it("accepts exactly 5 MiB per file and the encoder refuses 5 MiB + 1 byte", async () => {
    const exact = attachmentOf("exact.png", sizedPng(5 * MIB));
    await expect(decodeAnyCapsule(await v2Capsule([exact]))).resolves.toBeDefined();
    const over = attachmentOf("over.png", sizedPng(5 * MIB + 1));
    await expect(v2Capsule([over])).rejects.toBeInstanceOf(TypeError);
  });

  it("rejects a manifest size of 5 MiB + 1 as TooLarge without hashing anything", async () => {
    const bytes = await v2Capsule();
    const forged = resealV2(bytes, (meta) => {
      (meta["attachments"] as Array<{ size: number }>)[0]!.size = 5 * MIB + 1;
    });
    const spy = digestSpy();
    expect(await reasonOf(decodeAnyCapsule(forged))).toBe("TooLarge");
    expect(spy).not.toHaveBeenCalled();
  });

  it("accepts 20 attachments and rejects a manifest of 21 as TooMany without hashing", async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => attachmentOf(`f${i}.png`, sizedPng(60 + i, i + 1)));
    const ok = await v2Capsule(twenty);
    await expect(decodeAnyCapsule(ok)).resolves.toBeDefined();
    await expect(v2Capsule([...twenty, attachmentOf("f20.png", sizedPng(80, 99))])).rejects.toBeInstanceOf(TypeError);
    const forged = resealV2(ok, (meta) => {
      const list = meta["attachments"] as Array<Record<string, unknown>>;
      list.push({ ...list[19], sha256: "f".repeat(64), offset: 0 });
    });
    const spy = digestSpy();
    expect(await reasonOf(decodeAnyCapsule(forged))).toBe("TooMany");
    expect(spy).not.toHaveBeenCalled();
  });

  it("accepts exactly 20 MiB of payload in total and rejects 20 MiB + 1 as TotalTooLarge without hashing", async () => {
    const four = [1, 2, 3, 4].map((seed) => attachmentOf(`part-${seed}.png`, sizedPng(5 * MIB, seed)));
    const exact = await v2Capsule(four);
    const decoded = await decodeAnyCapsule(exact);
    expect(decoded.attachments.reduce((n, a) => n + a.size, 0)).toBe(20 * MIB);
    await expect(v2Capsule([...four, attachmentOf("one-more.txt", new TextEncoder().encode("x"))])).rejects.toBeInstanceOf(TypeError);
    const forged = resealV2(exact, (meta) => {
      const list = meta["attachments"] as Array<Record<string, unknown>>;
      list.push({ sha256: "f".repeat(64), size: 1, offset: 20 * MIB, name: "z.txt", mime: "text/plain" });
    });
    const spy = digestSpy();
    expect(await reasonOf(decodeAnyCapsule(forged))).toBe("TotalTooLarge");
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects a metadata length above 64 KiB as Malformed before any JSON or hash work", async () => {
    const forged = new Uint8Array(11 + MAX_V2_META_BYTES + 1 + 10);
    forged.set([0x47, 0x53, 0x43, 0x41, 0x50, 0x00, 0x02]);
    new DataView(forged.buffer).setUint32(7, MAX_V2_META_BYTES + 1, false);
    const spy = digestSpy();
    const error = await rejection(decodeAnyCapsule(forged));
    expect(isCapsuleError(error, "Malformed")).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects input above the version 2 maximum as OversizedRaw without copying or hashing", async () => {
    const huge = new Uint8Array(ATTACHMENT_CAPSULE_MAX_BYTES + 1);
    huge.set([0x47, 0x53, 0x43, 0x41, 0x50, 0x00, 0x02]);
    const spy = digestSpy();
    expect(isCapsuleError(await rejection(decodeAnyCapsule(huge)), "OversizedRaw")).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects an update above the maximum decoded size as OversizedDecoded before hashing", async () => {
    const bytes = await v2Capsule();
    const spy = digestSpy();
    const error = await rejection(decodeAnyCapsule(bytes, { maxUpdateBytes: 1 }));
    expect(isCapsuleError(error, "OversizedDecoded")).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("an attachment-free encode is unaffected by the attachment limits", async () => {
    const bytes = await encodeCapsule({ app: APP, documentId: DOC, update: replicaWithEntries().exportState() });
    expect(bytes[6]).toBe(1);
  });
});
