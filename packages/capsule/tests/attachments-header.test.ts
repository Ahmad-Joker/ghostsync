import { describe, expect, it } from "vitest";
import { capsuleHasAttachments, inspectCapsuleHeader } from "../src/index.js";
import { capsuleOf } from "./helpers.js";
import { attachmentOf, replicaWithEntries, v2Capsule } from "./attachments-helpers.js";

describe("AC-ATT-006-6 inspectCapsuleHeader and capsuleHasAttachments", () => {
  it("reads the version from the first 7 bytes only", async () => {
    const v1 = await capsuleOf(replicaWithEntries());
    const v2 = await v2Capsule();
    expect(inspectCapsuleHeader(v1.subarray(0, 7))).toEqual({ version: 1 });
    expect(inspectCapsuleHeader(v2.subarray(0, 7))).toEqual({ version: 2 });
  });

  it("reports other for a short input, bad magic and other version bytes", () => {
    expect(inspectCapsuleHeader(new Uint8Array(0))).toEqual({ version: "other" });
    expect(inspectCapsuleHeader(Uint8Array.of(0x47, 0x53, 0x43, 0x41, 0x50, 0x00))).toEqual({ version: "other" });
    expect(inspectCapsuleHeader(Uint8Array.of(0x47, 0x53, 0x43, 0x41, 0x50, 0x01, 1))).toEqual({ version: "other" });
    for (const v of [0, 3, 128, 255]) {
      expect(inspectCapsuleHeader(Uint8Array.of(0x47, 0x53, 0x43, 0x41, 0x50, 0x00, v))).toEqual({ version: "other" });
    }
  });

  it("capsuleHasAttachments is true for version 2 and false for version 1", async () => {
    expect(capsuleHasAttachments(await capsuleOf(replicaWithEntries()))).toBe(false);
    expect(capsuleHasAttachments(await v2Capsule())).toBe(true);
    expect(capsuleHasAttachments(new Uint8Array(3))).toBe(false);
  });

  it("a one-byte attachment capsule is below the 1,232-byte QR limit and is still version 2", async () => {
    const bytes = new TextEncoder().encode("x");
    const tiny = await v2Capsule([attachmentOf("a.txt", bytes)], replicaWithEntries());
    expect(tiny.length).toBeLessThan(1232);
    expect(tiny[6]).toBe(2);
    expect(capsuleHasAttachments(tiny)).toBe(true);
  });
});
