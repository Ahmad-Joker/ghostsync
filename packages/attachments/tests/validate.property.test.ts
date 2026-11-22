import fc from "fast-check";
import { afterAll, describe, expect } from "vitest";
import { ALLOWED_EXTENSIONS, familyOfName, kindMatchesFamily, sniffKind, validateAttachmentBytes } from "../src/index.js";
import { concat, jpegBytes, pdfBytes, pngBytes, webpBytes, zipBytes } from "../src/testing/index.js";
import { BATCH_SEEDS, RUNS_PER_BATCH, registerBatches } from "./batches.js";

const totals = new Map<string, number>();

const heads = [new Uint8Array(0), pngBytes(), jpegBytes(), webpBytes(), pdfBytes(), zipBytes([{ name: "x", data: "y" }])];

describe("P-ATT-02 validation by content", () => {
  afterAll(() => {
    expect(totals.get("P-ATT-02")).toBe(BATCH_SEEDS.length * RUNS_PER_BATCH);
  });

  registerBatches(
    "attachments",
    "P-ATT-02",
    "the validator never accepts bytes whose sniffed family conflicts with the extension",
    () =>
      fc.asyncProperty(
        fc.constantFrom(...ALLOWED_EXTENSIONS),
        fc.constantFrom(...heads.keys()),
        fc.uint8Array({ maxLength: 120 }),
        async (ext, headIndex, tail) => {
          const bytes = concat(heads[headIndex]!, tail);
          const name = `file.${ext}`;
          const result = await validateAttachmentBytes(name, undefined, bytes);
          if (!result.ok) return true;
          const family = familyOfName(name)!;
          return kindMatchesFamily(sniffKind(bytes), family);
        },
      ),
    totals,
  );
});
