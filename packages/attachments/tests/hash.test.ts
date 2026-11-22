import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HashUnavailableError, isSha256Hex, sha256Hex } from "../src/index.js";
import { bytesOfSize } from "../src/testing/index.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SHA-256 (AC-ATT-005-3)", () => {
  it("matches node:crypto for several sizes", async () => {
    for (const size of [0, 1, 55, 56, 64, 1000, 100_000]) {
      const bytes = bytesOfSize(size, size + 1);
      expect(await sha256Hex(bytes)).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
  });

  it("known vector for empty input", async () => {
    expect(await sha256Hex(new Uint8Array(0))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("isSha256Hex accepts exactly 64 lowercase hex characters", () => {
    expect(isSha256Hex("a".repeat(64))).toBe(true);
    expect(isSha256Hex("A".repeat(64))).toBe(false);
    expect(isSha256Hex("a".repeat(63))).toBe(false);
    expect(isSha256Hex("g".repeat(64))).toBe(false);
    expect(isSha256Hex(5)).toBe(false);
  });

  it("surfaces a missing WebCrypto as HashUnavailableError, never a silent skip", async () => {
    vi.stubGlobal("crypto", {});
    await expect(sha256Hex(Uint8Array.of(1))).rejects.toBeInstanceOf(HashUnavailableError);
  });

  it("surfaces a failing digest as HashUnavailableError", async () => {
    vi.stubGlobal("crypto", { subtle: { digest: () => Promise.reject(new Error("boom")) } });
    await expect(sha256Hex(Uint8Array.of(1))).rejects.toBeInstanceOf(HashUnavailableError);
  });
});
