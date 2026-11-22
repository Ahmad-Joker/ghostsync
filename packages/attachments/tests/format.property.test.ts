import fc from "fast-check";
import { afterAll, describe, expect } from "vitest";
import { formatBytes } from "../src/index.js";
import { BATCH_SEEDS, RUNS_PER_BATCH, registerBatches } from "./batches.js";

const totals = new Map<string, number>();

function parse(text: string): number {
  const match = /^(\d+(?:\.\d)?) (bytes|KB|MB)$/.exec(text);
  if (match === null) throw new Error(`unexpected format ${text}`);
  const value = Number(match[1]);
  return match[2] === "bytes" ? value : match[2] === "KB" ? value * 1024 : value * 1024 * 1024;
}

describe("P-ATT-04 formatBytes", () => {
  afterAll(() => {
    expect(totals.get("P-ATT-04")).toBe(BATCH_SEEDS.length * RUNS_PER_BATCH);
  });

  registerBatches(
    "attachments",
    "P-ATT-04",
    "formatBytes is monotone, well formed and within one display unit of the true size",
    () =>
      fc.property(fc.integer({ min: 0, max: 30 * 1024 * 1024 }), fc.integer({ min: 0, max: 30 * 1024 * 1024 }), (x, y) => {
        const [small, large] = x <= y ? [x, y] : [y, x];
        const a = formatBytes(small);
        const b = formatBytes(large);
        expect(parse(a)).toBeLessThanOrEqual(parse(b));
        for (const [size, text] of [[small, a], [large, b]] as const) {
          const shown = parse(text);
          const unit = text.endsWith("MB") ? 1024 * 1024 : text.endsWith("KB") ? 1024 : 1;
          expect(Math.abs(shown - size)).toBeLessThanOrEqual(unit / 2 + 1);
        }
        return true;
      }),
    totals,
  );
});
