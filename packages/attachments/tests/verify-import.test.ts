import { describe, expect, it } from "vitest";
import { createKit } from "@ghostsync/kit";
import type { Replica } from "@ghostsync/kit";
import {
  ImportVerificationError,
  attachmentRefId,
  createAttachmentRefAdapter,
  probeReferences,
  verifyImportReferences,
  type AttachmentRef,
  type VerifyInput,
} from "../src/index.js";
import { docxBytes, pdfBytes, pngBytes, textBytes } from "../src/testing/index.js";
import { APP, DOC, cardAdapter, ownerExistsIn, sha } from "./support.js";

const kit = createKit();
const adapter = createAttachmentRefAdapter(APP);

function refOf(ownerId: string, name: string, bytes: Uint8Array, over: Partial<AttachmentRef> = {}): AttachmentRef {
  const lower = name.toLowerCase();
  const mime = lower.endsWith(".png") ? "image/png" : lower.endsWith(".pdf") ? "application/pdf" : lower.endsWith(".docx") ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : lower.endsWith(".md") ? "text/markdown" : "text/plain";
  return { ownerId, sha256: sha(bytes), name, mime, size: bytes.length, createdAt: 1, createdBy: "peer", ...over };
}

/** A source document with the given cards and references; returns its full-state bytes. */
function sourceState(cards: string[], refs: Array<AttachmentRef>): Uint8Array {
  const r: Replica = kit.createReplica(DOC);
  for (const c of cards) r.collection(cardAdapter).put(c, { title: c });
  const col = r.collection(adapter);
  for (const ref of refs) col.put(attachmentRefId(ref.ownerId, ref.sha256), ref);
  const bytes = r.exportState().bytes;
  r.destroy();
  return bytes;
}

function input(over: Partial<VerifyInput> & Pick<VerifyInput, "update">): VerifyInput {
  return {
    kit,
    appId: APP,
    documentId: DOC,
    state: undefined,
    ownerExists: ownerExistsIn,
    blobs: new Map(),
    localRefIds: new Set(),
    localBlobs: new Set(),
    ...over,
  };
}

async function reasonOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ImportVerificationError);
    return (error as ImportVerificationError).reason;
  }
  throw new Error("expected a rejection");
}

describe("verifyImportReferences (U-ATT-27, AC-ATT-007-8, 008-9)", () => {
  it("describes the merged document: rows, counts and total bytes", async () => {
    const png = pngBytes();
    const txt = textBytes();
    const update = sourceState(["c1", "c2"], [refOf("c1", "photo.png", png), refOf("c2", "notes.txt", txt)]);
    const result = await verifyImportReferences(input({ update, blobs: new Map([[sha(png), png], [sha(txt), txt]]) }));
    expect(result.rows.map((r) => [r.name, r.ownerId, r.typeLabel, r.delivered]).sort()).toEqual([
      ["notes.txt", "c2", "Plain text", true],
      ["photo.png", "c1", "PNG image", true],
    ]);
    expect(result).toMatchObject({ newReferenceCount: 2, alreadyHereCount: 0, uniqueBlobCount: 2, contentNotIncludedCount: 0 });
    expect(result.totalBytes).toBe(png.length + txt.length);
  });

  it("rejects a manifest blob that no kept reference uses (UnreferencedBlob)", async () => {
    const png = pngBytes();
    const stray = textBytes("stray");
    const update = sourceState(["c1"], [refOf("c1", "photo.png", png)]);
    const blobs = new Map([[sha(png), png], [sha(stray), stray]]);
    expect(await reasonOf(verifyImportReferences(input({ update, blobs })))).toBe("UnreferencedBlob");
  });

  it("validates each reference under its own name when two references share one hash", async () => {
    const bytes = textBytes("shared bytes");
    const ok = sourceState(["c1"], [refOf("c1", "a.txt", bytes), refOf("c1", "b.md", bytes)]);
    // Same hash, two owners: ids differ by owner.
    const two = sourceState(["c1", "c2"], [refOf("c1", "a.txt", bytes), refOf("c2", "b.md", bytes)]);
    const blobs = new Map([[sha(bytes), bytes]]);
    const result = await verifyImportReferences(input({ update: two, blobs }));
    expect(result.rows).toHaveLength(2);
    expect(result.uniqueBlobCount).toBe(1);
    expect(ok.length).toBeGreaterThan(0);
    // The same bytes under a .png name fail that reference's validation and reject everything.
    const mixed = sourceState(["c1", "c2"], [refOf("c1", "a.txt", bytes), refOf("c2", "fake.png", bytes)]);
    expect(await reasonOf(verifyImportReferences(input({ update: mixed, blobs })))).toBe("TypeMismatch");
  });

  it("rejects a reference whose name does not fit its bytes (spoofed type) and macro Office files", async () => {
    const png = pngBytes();
    const update = sourceState(["c1"], [refOf("c1", "report.pdf", png)]);
    expect(await reasonOf(verifyImportReferences(input({ update, blobs: new Map([[sha(png), png]]) })))).toBe("TypeMismatch");
    const macro = docxBytes({ extraEntries: [{ name: "word/vbaProject.bin", data: "x" }] });
    const macroState = sourceState(["c1"], [refOf("c1", "letter.docx", macro)]);
    expect(await reasonOf(verifyImportReferences(input({ update: macroState, blobs: new Map([[sha(macro), macro]]) })))).toBe("MacroContent");
  });

  it("rejects a reference whose size differs from the manifest blob (ManifestMalformed)", async () => {
    const png = pngBytes();
    const update = sourceState(["c1"], [refOf("c1", "photo.png", png, { size: png.length + 1 })]);
    expect(await reasonOf(verifyImportReferences(input({ update, blobs: new Map([[sha(png), png]]) })))).toBe("ManifestMalformed");
  });

  it("judges owner existence on the MERGED state: an owner that exists only locally keeps the reference", async () => {
    const png = pngBytes();
    const local = kit.createReplica(DOC);
    local.collection(cardAdapter).put("c9", { title: "local only" });
    const state = local.exportState().bytes;
    // The incoming document references c9 but does not contain the card.
    const update = sourceState([], [refOf("c9", "photo.png", png)]);
    const result = await verifyImportReferences(input({ update, state, blobs: new Map([[sha(png), png]]) }));
    expect(result.newReferenceCount).toBe(1);
    expect(result.rows[0]?.ownerId).toBe("c9");
    local.destroy();
  });

  it("a reference whose owner exists nowhere is kept in the document but hidden, and justifies no blob", async () => {
    const png = pngBytes();
    const update = sourceState([], [refOf("ghost", "photo.png", png)]);
    const none = await verifyImportReferences(input({ update }));
    expect(none).toMatchObject({ rows: [], newReferenceCount: 0, uniqueBlobCount: 0 });
    expect(await reasonOf(verifyImportReferences(input({ update, blobs: new Map([[sha(png), png]]) })))).toBe("UnreferencedBlob");
    // Hidden but still in the scratch collection (never rejected or deleted by import).
    const scratch = kit.createReplica(DOC, update);
    expect(scratch.collection(adapter).listResults()).toHaveLength(1);
    scratch.destroy();
  });

  it("counts references whose content is neither included nor on this device", async () => {
    const png = pngBytes();
    const txt = textBytes();
    const update = sourceState(["c1"], [refOf("c1", "photo.png", png), refOf("c1", "notes.txt", txt)]);
    const missing = await verifyImportReferences(input({ update }));
    expect(missing.contentNotIncludedCount).toBe(2);
    expect(missing.rows).toHaveLength(2);
    const present = await verifyImportReferences(input({ update, localBlobs: new Set([sha(png)]) }));
    expect(present.contentNotIncludedCount).toBe(1);
  });

  it("splits new references from ones already here", async () => {
    const png = pngBytes();
    const ref = refOf("c1", "photo.png", png);
    const update = sourceState(["c1"], [ref]);
    const result = await verifyImportReferences(input({ update, localRefIds: new Set([attachmentRefId("c1", ref.sha256)]) }));
    expect(result).toMatchObject({ newReferenceCount: 0, alreadyHereCount: 1, rows: [] });
  });

  it("a local reference justifies a blob delivered later (restoration)", async () => {
    const png = pngBytes();
    const ref = refOf("c1", "photo.png", png);
    const state = sourceState(["c1"], [ref]);
    const result = await verifyImportReferences(
      input({ update: state, state, blobs: new Map([[sha(png), png]]), localRefIds: new Set([attachmentRefId("c1", ref.sha256)]) }),
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.delivered).toBe(true);
    expect(result).toMatchObject({ newReferenceCount: 0, alreadyHereCount: 1, uniqueBlobCount: 1 });
  });

  it("re-sanitizes names from the document before the review sees them", async () => {
    const txt = textBytes();
    const permissive = {
      schema: adapter.schema,
      validate: () => undefined,
      toFields: (e: Record<string, string | number>) => e,
      fromFields: (f: Record<string, string | number>) => f,
    };
    const r = kit.createReplica(DOC);
    r.collection(cardAdapter).put("c1", { title: "c1" });
    r.collection(permissive as never).put(attachmentRefId("c1", sha(txt)), { ...refOf("c1", "x.txt", txt), name: "../../evil/notes.txt" } as never);
    const update = r.exportState().bytes;
    const result = await verifyImportReferences(input({ update, blobs: new Map([[sha(txt), txt]]) }));
    expect(result.rows[0]?.name).toBe("notes.txt");
    r.destroy();
  });

  it("leaves the inputs untouched and never writes to a live replica", async () => {
    const png = pngBytes();
    const live = kit.createReplica(DOC);
    live.collection(cardAdapter).put("c1", { title: "c1" });
    const state = live.exportState().bytes;
    const stateCopy = state.slice();
    const before = live.getState();
    const update = sourceState(["c1"], [refOf("c1", "photo.png", png)]);
    await verifyImportReferences(input({ update, state, blobs: new Map([[sha(png), png]]) }));
    expect(state).toEqual(stateCopy);
    expect(live.getState()).toEqual(before);
    live.destroy();
  });

  it("an update that cannot be applied is rejected as ManifestMalformed", async () => {
    expect(await reasonOf(verifyImportReferences(input({ update: Uint8Array.of(1, 2, 3) })))).toBe("ManifestMalformed");
  });
});

describe("probeReferences", () => {
  it("returns the kept references of a state without opening anything live", () => {
    const png = pngBytes();
    const state = sourceState(["c1"], [refOf("c1", "photo.png", png), refOf("ghost", "notes.txt", textBytes())]);
    const kept = probeReferences({ kit, appId: APP, documentId: DOC, state, ownerExists: ownerExistsIn });
    expect(kept.map((k) => k.ref.name)).toEqual(["photo.png"]);
    expect(probeReferences({ kit, appId: APP, documentId: DOC, state: undefined, ownerExists: ownerExistsIn })).toEqual([]);
    expect(pdfBytes().length).toBeGreaterThan(0);
  });
});
