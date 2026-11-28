import { boundReferences, overflowLine } from "@ghostsync/attachments";
import { beforeAll, describe, expect, it } from "vitest";
import { MemStore, fileOf, openDevice, settle } from "./attachment-seams.js";
import { HOSTILE_COUNT, HOSTILE_OWNER, buildHostileCapsule, type HostileCapsule } from "./hostile-review-fixture.js";

/** Sanity ceiling only. It is NOT the proof of AC-ATT-010-14; the structural assertions are. */
const SANITY_CEILING_MS = 60_000;
const EIGHT_MIB = 8 * 1024 * 1024;

/** Built once in a hook (the Kit builds 3,000 records slowly, which is fixture cost, not feature cost). Default hook timeout. */
let built: HostileCapsule | undefined;
beforeAll(async () => {
  built = await buildHostileCapsule("test-board");
});
const fixture = async (): Promise<HostileCapsule> => {
  if (built === undefined) throw new Error("fixture not built");
  return built;
};

describe("U-ATT-40 / U-ATT-41 AC-ATT-010-14: a hostile capsule with 3,000 references to one card (real encoder, real review)", () => {
  it("builds a valid capsule within the 8 MiB update bound", async () => {
    const f = await fixture();
    console.info(`[AC-ATT-010-14 PatchBoard] capsule ${f.bytes.length} bytes, Kit update ${f.updateBytes} bytes`);
    expect(f.updateBytes).toBeLessThan(EIGHT_MIB);
    expect(f.bytes[6]).toBe(2);
  });

  it("completes review preparation; counts and totals cover all 3,000; the list bound is 100 rows plus the exact overflow line", async () => {
    const f = await fixture();
    const d = await openDevice("test-board", new MemStore());
    const t0 = performance.now();
    await d.c.importFile(fileOf(f.bytes));
    const prepMs = performance.now() - t0;
    console.info(`[AC-ATT-010-14 PatchBoard] review preparation ${prepMs.toFixed(0)} ms`);
    expect(prepMs).toBeLessThan(SANITY_CEILING_MS);
    expect(d.c.importView?.state).toBe("review");
    const review = d.c.importView?.review;
    expect(review?.newReferenceCount).toBe(f.expected.references);
    expect(review?.alreadyHereCount).toBe(0);
    expect(review?.uniqueBlobCount).toBe(f.expected.uniqueBlobs);
    expect(review?.totalBytes).toBe(f.expected.totalBytes);
    expect(review?.contentNotIncludedCount).toBe(f.expected.contentNotIncluded);
    expect(review?.rows).toHaveLength(HOSTILE_COUNT);
    // What the review table renders is exactly this bound (app-view.ts calls boundReferences and overflowLine).
    const bound = boundReferences((review?.rows ?? []).map((r) => ({ ...r })));
    expect(bound.shown).toHaveLength(f.expected.rendered);
    expect(bound.hiddenCount).toBe(f.expected.hidden);
    expect(bound.shown[0]?.name).toBe(f.expected.firstName);
    expect(bound.shown[bound.shown.length - 1]?.name).toBe(f.expected.lastShownName);
    expect(overflowLine(bound.hiddenCount)).toBe("and 2900 more attachments not listed here");
    // Import and Discard are available: a review is held, nothing applied or stored, no import is running.
    expect(d.c.importPending).toBe(false);
    expect(d.calls.apply).toBe(0);
    expect(d.store.putCalls + d.store.stageCalls).toBe(0);
  });

  it("Discard changes nothing; Import applies all 3,000 references and the card list is bounded to 100 rows plus the overflow line", async () => {
    const f = await fixture();
    const d = await openDevice("test-board", new MemStore());
    await d.c.importFile(fileOf(f.bytes));
    expect(d.c.importView?.state).toBe("review");
    d.c.discardPendingImport();
    expect(d.c.importView).toBeUndefined();
    expect(d.calls.apply).toBe(0);
    expect(d.c.attachmentCount).toBe(0);
    await d.c.importFile(fileOf(f.bytes));
    expect(d.c.importView?.state).toBe("review");
    const t0 = performance.now();
    await d.c.confirmPendingImport();
    await settle();
    const applyMs = performance.now() - t0;
    console.info(`[AC-ATT-010-14 PatchBoard] import (apply + settle) ${applyMs.toFixed(0)} ms`);
    expect(applyMs).toBeLessThan(SANITY_CEILING_MS);
    expect(d.c.importView?.state).toBe("applied-saved");
    expect(d.c.attachmentCount).toBe(f.expected.references);
    expect(d.store.map.size).toBe(f.expected.uniqueBlobs);
    const rows = d.c.attachmentViews.get(HOSTILE_OWNER) ?? [];
    expect(rows).toHaveLength(f.expected.references);
    const bound = boundReferences(rows);
    expect(bound.shown).toHaveLength(f.expected.rendered);
    expect(overflowLine(bound.hiddenCount)).toBe(f.expected.overflowLine);
  });
});
