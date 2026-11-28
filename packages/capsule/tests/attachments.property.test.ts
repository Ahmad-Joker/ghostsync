import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { decodeAnyCapsule, isCapsuleError } from "../src/index.js";
import { reportRun } from "./fc-report.js";
import { attachmentOf, manifestOf, pngBytes, replicaWithEntries, resealV2, v2Capsule } from "./attachments-helpers.js";
import { concatBytes } from "./attachments-property-support.js";

// Each property is 4 batches x 50 runs = 200 cases with fixed, distinct seeds
// (the same convention as merge.property.test.ts). Explicit numRuns/seed override
// the global configuration in vitest.setup.ts.
const BATCH_SEEDS: ReadonlyArray<number> = [424242, 424243, 424244, 424245];
const RUNS_PER_BATCH = 50;
const totals = new Map<string, number>();

function registerBatches<T>(label: string, title: string, makeProperty: () => fc.IAsyncProperty<T>): void {
  BATCH_SEEDS.forEach((seed, i) => {
    it(`${label}: ${title} [batch ${i + 1}/${BATCH_SEEDS.length}, seed ${seed}, ${RUNS_PER_BATCH} runs]`, async () => {
      const result = await fc.check(makeProperty(), { numRuns: RUNS_PER_BATCH, seed });
      reportRun(`capsule ${label} batch ${i + 1}/${BATCH_SEEDS.length}`, result, expect.fail);
      expect(result.numRuns).toBe(RUNS_PER_BATCH);
      expect(result.numSkips).toBe(0);
      totals.set(label, (totals.get(label) ?? 0) + result.numRuns);
    });
  });
}

// Valid files by construction: a PNG header followed by arbitrary bytes.
const fileArb = fc.uint8Array({ minLength: 0, maxLength: 200 });
const filesArb = fc.array(fileArb, { minLength: 1, maxLength: 4 });
const replica = replicaWithEntries({ k: "v" });

function toAttachments(tails: ReadonlyArray<Uint8Array>) {
  const seen = new Set<string>();
  const out = [];
  for (const [i, tail] of tails.entries()) {
    const item = attachmentOf(`file-${i}.png`, concatBytes(pngBytes(), tail));
    if (seen.has(item.sha256)) continue;
    seen.add(item.sha256);
    out.push(item);
  }
  return out;
}

describe("version 2 capsule properties", () => {
  afterAll(() => {
    for (const label of ["P-ATT-05", "P-ATT-06", "P-ATT-07", "P-ATT-08"]) {
      expect(totals.get(label)).toBe(BATCH_SEEDS.length * RUNS_PER_BATCH);
    }
  });

  registerBatches("P-ATT-05", "arbitrary bounded binary round-trips exactly", () =>
    fc.asyncProperty(filesArb, async (tails) => {
      const files = toAttachments(tails);
      const decoded = await decodeAnyCapsule(await v2Capsule(files, replica));
      expect(decoded.attachments).toHaveLength(files.length);
      for (const f of files) {
        expect(decoded.attachments.find((a) => a.sha256 === f.sha256)?.bytes).toEqual(f.bytes);
      }
      return true;
    }),
  );

  registerBatches("P-ATT-06", "manifest offset, size and hash mutations (checksum recomputed) are always rejected", () =>
    fc.asyncProperty(
      fc.constantFrom("offset", "size", "sha256" as const),
      fc.integer({ min: 0, max: 1 }),
      fc.integer({ min: 1, max: 9 }),
      async (field, index, delta) => {
        const files = toAttachments([Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5, 6, 7)]);
        const base = await v2Capsule(files, replica);
        expect(manifestOf(base)).toHaveLength(2);
        const forged = resealV2(base, (meta) => {
          const entry = (meta["attachments"] as Array<Record<string, unknown>>)[index]!;
          if (field === "sha256") {
            const hash = entry["sha256"] as string;
            const at = delta % 64;
            const digit = hash.charAt(at) === "0" ? "1" : "0";
            entry["sha256"] = hash.slice(0, at) + digit + hash.slice(at + 1);
          } else {
            entry[field] = (entry[field] as number) + delta;
          }
        });
        let rejected = false;
        try {
          await decodeAnyCapsule(forged);
        } catch (error) {
          rejected = isCapsuleError(error);
        }
        return rejected;
      },
    ),
  );

  registerBatches("P-ATT-07", "flipping any single byte of a capsule is always rejected", () =>
    fc.asyncProperty(fc.nat(), fc.integer({ min: 1, max: 255 }), async (position, mask) => {
      const base = await v2Capsule(toAttachments([Uint8Array.of(9, 9, 9), Uint8Array.of(1)]), replica);
      const flipped = base.slice();
      const at = position % flipped.length;
      flipped[at] = (flipped[at] as number) ^ mask;
      let rejected = false;
      try {
        await decodeAnyCapsule(flipped);
      } catch (error) {
        rejected = isCapsuleError(error);
      }
      return rejected;
    }),
  );

  registerBatches("P-ATT-08", "random bytes only ever fail with CapsuleError", () =>
    fc.asyncProperty(fc.uint8Array({ maxLength: 400 }), fc.boolean(), async (random, withHeader) => {
      const bytes = withHeader ? concatBytes(Uint8Array.of(0x47, 0x53, 0x43, 0x41, 0x50, 0x00, 0x02), random) : random;
      try {
        await decodeAnyCapsule(bytes);
        return false;
      } catch (error) {
        return isCapsuleError(error);
      }
    }),
  );
});
