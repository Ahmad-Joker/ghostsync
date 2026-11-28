import fc from "fast-check";
import { afterAll, describe, expect } from "vitest";
import { createKit } from "@ghostsync/kit";
import type { Replica } from "@ghostsync/kit";
import { attachmentRefId, createAttachmentRefAdapter, type AttachmentRef } from "../src/index.js";
import { BATCH_SEEDS, RUNS_PER_BATCH, registerBatches } from "./batches.js";
import { APP, DOC } from "./support.js";

const totals = new Map<string, number>();
const adapter = createAttachmentRefAdapter(APP);
const kit = createKit();

const OWNERS = ["card-1", "card-2"] as const;
const HASHES = ["a".repeat(64), "b".repeat(64), "c".repeat(64)] as const;
const NAMES = ["x.txt", "y.md", "z.png"] as const;

type Op = { readonly kind: "add" | "remove"; readonly owner: number; readonly file: number };

const opArb: fc.Arbitrary<Op> = fc.record({
  kind: fc.constantFrom("add" as const, "remove" as const),
  owner: fc.integer({ min: 0, max: 1 }),
  file: fc.integer({ min: 0, max: 2 }),
});
const historyArb = fc.array(opArb, { minLength: 0, maxLength: 8 });

function refFor(op: Op, who: string): AttachmentRef {
  const name = NAMES[op.file]!;
  return {
    ownerId: OWNERS[op.owner]!,
    sha256: HASHES[op.file]!,
    name,
    mime: name.endsWith(".png") ? "image/png" : name.endsWith(".md") ? "text/markdown" : "text/plain",
    size: 10 + op.file,
    createdAt: 1,
    createdBy: who,
  };
}

function run(history: ReadonlyArray<Op>, who: string): Replica {
  const r = kit.createReplica(DOC);
  const col = r.collection(adapter);
  for (const op of history) {
    const id = attachmentRefId(OWNERS[op.owner]!, HASHES[op.file]!);
    if (op.kind === "add") {
      if (!col.has(id)) col.put(id, refFor(op, who));
    } else {
      col.delete(id);
    }
  }
  return r;
}

function refIds(r: Replica): string[] {
  return r
    .collection(adapter)
    .list()
    .map(([id]) => id)
    .sort();
}

function merged(order: ReadonlyArray<Replica>): Replica {
  const target = kit.createReplica(DOC);
  for (const source of order) expect(target.applyUpdate(source.exportState()).ok).toBe(true);
  return target;
}

describe("P-ATT-03 reference merge invariants", () => {
  afterAll(() => {
    expect(totals.get("P-ATT-03")).toBe(BATCH_SEEDS.length * RUNS_PER_BATCH);
  });

  registerBatches(
    "attachments",
    "P-ATT-03",
    "reference sets are commutative and idempotent across random add/remove histories on two replicas",
    () =>
      fc.property(historyArb, historyArb, (ha, hb) => {
        const a = run(ha, "replica-a");
        const b = run(hb, "replica-b");
        const ab = merged([a, b]);
        const ba = merged([b, a]);
        const abab = merged([a, b, a, b]);
        const same = JSON.stringify(refIds(ab)) === JSON.stringify(refIds(ba)) && JSON.stringify(refIds(ab)) === JSON.stringify(refIds(abab));
        // With no removals anywhere the merged set is exactly the union of both sides.
        if ([...ha, ...hb].every((op) => op.kind === "add")) {
          const union = [...new Set([...refIds(a), ...refIds(b)])].sort();
          if (JSON.stringify(union) !== JSON.stringify(refIds(ab))) return false;
        }
        for (const r of [a, b, ab, ba, abab]) r.destroy();
        return same;
      }),
    totals,
  );
});
