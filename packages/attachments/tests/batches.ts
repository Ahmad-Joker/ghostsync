import fc from "fast-check";
import { expect, it } from "vitest";
import { reportRun } from "./fc-report.js";

/**
 * Four separately named 50-run batches per property with fixed, distinct seeds (the
 * convention of the other packages). Explicit numRuns/seed override vitest.setup.ts.
 */
export const BATCH_SEEDS: ReadonlyArray<number> = [424242, 424243, 424244, 424245];
export const RUNS_PER_BATCH = 50;

export function registerBatches<T>(
  suite: string,
  label: string,
  title: string,
  makeProperty: () => fc.IAsyncProperty<T> | fc.IProperty<T>,
  totals?: Map<string, number>,
): void {
  BATCH_SEEDS.forEach((seed, i) => {
    it(`${label}: ${title} [batch ${i + 1}/${BATCH_SEEDS.length}, seed ${seed}, ${RUNS_PER_BATCH} runs]`, async () => {
      const result = await fc.check(makeProperty() as fc.IAsyncProperty<T>, { numRuns: RUNS_PER_BATCH, seed });
      reportRun(`${suite} ${label} batch ${i + 1}/${BATCH_SEEDS.length}`, result, expect.fail);
      expect(result.numRuns).toBe(RUNS_PER_BATCH);
      expect(result.numSkips).toBe(0);
      totals?.set(label, (totals.get(label) ?? 0) + result.numRuns);
    });
  });
}
