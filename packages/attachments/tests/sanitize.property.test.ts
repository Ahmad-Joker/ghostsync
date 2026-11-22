import fc from "fast-check";
import { afterAll, describe, expect } from "vitest";
import { sanitizeFilename } from "../src/index.js";
import { BATCH_SEEDS, RUNS_PER_BATCH, registerBatches } from "./batches.js";

const totals = new Map<string, number>();

/** Any 16-bit code unit sequence (lone surrogates, controls, bidi marks and separators included). */
const anyUnits = fc.string({ unit: fc.integer({ min: 0, max: 0xffff }).map((c) => String.fromCharCode(c)), maxLength: 300 });
const hostile = fc.array(fc.constantFrom("../", "..\\", "/", "\\", ":", ".", " ", "\u202e", "\u0000", "CON", "nul", "a", "é", ".txt", "\u{1F47B}", "<", "|"), { maxLength: 40 }).map((p) => p.join(""));

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2028\u2029\u2060\u2066-\u2069\u061c\ufeff<>:"|?*\\/]/u;

describe("P-ATT-01 sanitized names", () => {
  afterAll(() => {
    expect(totals.get("P-ATT-01")).toBe(BATCH_SEEDS.length * RUNS_PER_BATCH);
  });

  registerBatches(
    "attachments",
    "P-ATT-01",
    "a sanitized name never contains a traversal component, separator, control or bidi character, and is idempotent and bounded",
    () =>
      fc.property(fc.oneof(anyUnits, hostile), (raw) => {
        const out = sanitizeFilename(raw);
        expect(out.length).toBeGreaterThan(0);
        expect(out.length).toBeLessThanOrEqual(120);
        expect(FORBIDDEN.test(out)).toBe(false);
        expect(/[\ud800-\udfff]/u.test(out)).toBe(false);
        expect(out).not.toBe(".");
        expect(out).not.toBe("..");
        expect(out.startsWith(".")).toBe(false);
        expect(out.split(/[\\/]/)).toEqual([out]);
        expect(sanitizeFilename(out)).toBe(out);
        expect(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(out.split(".")[0]!.trim())).toBe(false);
        return true;
      }),
    totals,
  );
});
