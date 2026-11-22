import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_CAPSULE_BYTES, decodeAnyCapsule, decodeCapsule, isCapsuleError } from "../src/index.js";
import { capsuleOf, rejection } from "./helpers.js";
import { attachmentOf, replicaWithEntries, sizedPng, v2Capsule } from "./attachments-helpers.js";

function withHeader(length: number, version: number): Uint8Array {
  const out = new Uint8Array(length);
  out.set([0x47, 0x53, 0x43, 0x41, 0x50, 0x00, version]);
  return out;
}

describe("maxCapsuleBytes for decodeAnyCapsule (U-ATT-28, AC-ATT-007-7)", () => {
  it("a 1,232-byte cap rejects a larger version 2 capsule as OversizedRaw", async () => {
    const big = await v2Capsule([attachmentOf("big.png", sizedPng(2000))]);
    expect(big.length).toBeGreaterThan(1232);
    expect(isCapsuleError(await rejection(decodeAnyCapsule(big, { maxCapsuleBytes: 1232 })), "OversizedRaw")).toBe(true);
  });

  it("the same cap still decodes a small version 1 capsule exactly as today", async () => {
    const v1 = await capsuleOf(replicaWithEntries());
    expect(v1.length).toBeLessThanOrEqual(1232);
    const any = await decodeAnyCapsule(v1, { maxCapsuleBytes: 1232 });
    const old = await decodeCapsule(v1, { maxCapsuleBytes: 1232 });
    expect(any.update).toEqual(old.update);
    expect(any.metadata).toEqual(old.metadata);
  });

  it("a version 2 capsule within the cap decodes", async () => {
    const small = await v2Capsule();
    await expect(decodeAnyCapsule(small, { maxCapsuleBytes: small.length })).resolves.toBeDefined();
    expect(isCapsuleError(await rejection(decodeAnyCapsule(small, { maxCapsuleBytes: small.length - 1 })), "OversizedRaw")).toBe(true);
  });

  it.each([0, 1, 3, 128, 255])("version byte %i above the version 1 maximum is OversizedRaw", async (version) => {
    const error = await rejection(decodeAnyCapsule(withHeader(DEFAULT_MAX_CAPSULE_BYTES + 1, version)));
    expect(isCapsuleError(error, "OversizedRaw")).toBe(true);
  });

  it("within the legacy bound, version 0 stays Malformed and versions 3 to 255 stay UnsupportedVersion", async () => {
    const small = withHeader(64, 0);
    expect(isCapsuleError(await rejection(decodeAnyCapsule(small)), "Malformed")).toBe(true);
    for (const version of [3, 128, 255]) {
      expect(isCapsuleError(await rejection(decodeAnyCapsule(withHeader(64, version))), "UnsupportedVersion")).toBe(true);
    }
  });

  it("a version 2 header on an input shorter than the fixed header is Malformed", async () => {
    expect(isCapsuleError(await rejection(decodeAnyCapsule(withHeader(9, 2))), "Malformed")).toBe(true);
  });
});
