import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { decodeAnyCapsule, decodeCapsule, encodeCapsule } from "../src/index.js";

/**
 * AC-ATT-006-1: attachment-free capsules encode byte-identically to the encoder at
 * HEAD 34165cd. The six goldens were generated from that code before any change.
 */
const dir = fileURLToPath(new URL("./fixtures/golden/", import.meta.url));
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(dir + name));
const manifest = JSON.parse(readFileSync(dir + "manifest.json", "utf8")) as {
  files: Array<{ name: string; length: number; sha256: string; hasInput: boolean; decodedApp: string; decodedDocumentId: string }>;
};

interface GoldenInput {
  app: string;
  documentId: string;
  createdAt: string;
  updateBase64: string;
}

describe("golden attachment-free capsules (pre-change bytes)", () => {
  it("lists exactly the six goldens", () => {
    expect(manifest.files.map((f) => f.name)).toEqual([
      "synthetic-1b",
      "synthetic-256b",
      "synthetic-4k",
      "kit-patchboard-card",
      "phone-test-S01",
      "phone-test-L01",
    ]);
  });

  for (const file of manifest.files) {
    it(`${file.name}: stored bytes match the recorded length and SHA-256`, () => {
      const bytes = read(`${file.name}.gscap`);
      expect(bytes.length).toBe(file.length);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.sha256);
    });

    it(`${file.name}: decodes with the unchanged v1 decoder and with decodeAnyCapsule`, async () => {
      const bytes = read(`${file.name}.gscap`);
      const v1 = await decodeCapsule(bytes);
      expect(v1.metadata.app).toBe(file.decodedApp);
      expect(v1.metadata.documentId).toBe(file.decodedDocumentId);
      const any = await decodeAnyCapsule(bytes);
      expect(any.attachments).toEqual([]);
      expect(any.metadata.formatVersion).toBe(1);
      expect(any.update).toEqual(v1.update);
    });

    if (file.hasInput) {
      const input = JSON.parse(readFileSync(dir + `${file.name}.input.json`, "utf8")) as GoldenInput;
      const update = (): Uint8Array => new Uint8Array(Buffer.from(input.updateBase64, "base64"));
      it(`${file.name}: re-encoding the recorded input is byte-identical`, async () => {
        const again = await encodeCapsule({ app: input.app, documentId: input.documentId, createdAt: input.createdAt, update: update() });
        expect(again).toEqual(read(`${file.name}.gscap`));
      });
      it(`${file.name}: attachments absent, empty and [] all give the version 1 bytes`, async () => {
        const base = { app: input.app, documentId: input.documentId, createdAt: input.createdAt, update: update() };
        const golden = read(`${file.name}.gscap`);
        expect(await encodeCapsule({ ...base, attachments: [] })).toEqual(golden);
        expect(await encodeCapsule(base)).toEqual(golden);
      });
    }
  }

  it("the two raw phone-test fixtures keep their QR sizes (650 and 1,232 bytes)", () => {
    expect(read("phone-test-S01.gscap").length).toBe(650);
    expect(read("phone-test-L01.gscap").length).toBe(1232);
  });
});

describe("existing PatchBoard QR phone-test fixtures (HEAD 34165cd hashes)", () => {
  const fixturesPath = fileURLToPath(new URL("../../../apps/patchboard/tools/phone-test/generated/fixtures.json", import.meta.url));
  // Normalise line endings: a Windows checkout with autocrlf stores CRLF (98,275 bytes); the blob is LF (97,931 bytes).
  const text = readFileSync(fixturesPath, "utf8").replace(/\r\n/g, "\n");
  const parsed = JSON.parse(text) as { fixtures: Array<{ id: string; capsuleB64: string; capsuleBytes: number; version: number }> };
  it("fixtures.json is unchanged (LF sha256 from HEAD)", () => {
    expect(Buffer.byteLength(text)).toBe(97931);
    expect(createHash("sha256").update(text).digest("hex")).toBe("f06c4847e032099e8dc1a80db5f81c15236f9947619f3f1fc05a24276019bdf8");
  });
  it("all 20 fixtures are version-1 capsules that decode and stay within the 1,232-byte QR limit", async () => {
    expect(parsed.fixtures).toHaveLength(20);
    for (const f of parsed.fixtures) {
      const bytes = new Uint8Array(Buffer.from(f.capsuleB64, "base64"));
      expect(bytes.length).toBe(f.capsuleBytes);
      expect(bytes.length).toBeLessThanOrEqual(1232);
      const decoded = await decodeAnyCapsule(bytes);
      expect(decoded.metadata.formatVersion).toBe(1);
      expect(decoded.attachments).toEqual([]);
    }
  });
});
