import { ATTACHMENT_CAPSULE_MAX_BYTES, DEFAULT_MAX_CAPSULE_BYTES, encodeCapsule } from "@ghostsync/capsule";
import { IMPORT_HELP_TEXT, sha256Hex } from "@ghostsync/attachments";
import { pdfBytes, pngBytes, textBytes } from "@ghostsync/attachments/testing";
import { createKit } from "@ghostsync/kit";
import { describe, expect, it } from "vitest";
import { incidentAdapter } from "../src/model/adapters.js";
import { IMPORT_TAIL, importMessage } from "../src/model/attachments.js";
import { fileOf, openDevice, prepared, settle, type Device } from "./attachment-seams.js";

/** A sender device with incident details carrying `files`, and the capsule it exports. */
async function senderCapsule(incident = "inc-test", files = ["report.pdf"]): Promise<Uint8Array> {
  const s = await openDevice(incident);
  const list = await Promise.all(files.map((n) => prepared(n, n.endsWith(".png") ? pngBytes() : pdfBytes())));
  const r = await s.c.attachEvidence(list);
  if (!r.ok) throw new Error(r.message);
  const built = await s.c.buildCapsule("export");
  if (built === undefined) throw new Error("no capsule");
  return built.bytes;
}

async function reviewOn(d: Device, bytes: Uint8Array): Promise<void> {
  await d.c.importFile(fileOf(bytes));
  expect(d.c.importView?.state).toBe("review");
}

describe("U-ATT-51 FieldLedger import review for capsules with attachments", () => {
  it("holds the capsule for review: nothing applied, nothing stored, summary from the merged state", async () => {
    const bytes = await senderCapsule("inc-test", ["report.pdf", "photo.png"]);
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    expect(d.calls.apply).toBe(0);
    expect(d.store.putCalls + d.store.stageCalls).toBe(0);
    expect(d.c.model?.incident.kind).toBe("absent");
    const r = d.c.importView?.review;
    expect(r?.destination).toBe("inc-test");
    expect(r?.newReferenceCount).toBe(2);
    expect(r?.uniqueBlobCount).toBe(2);
    expect(r?.totalBytes).toBe(pdfBytes().length + pngBytes().length);
    expect(r?.rows.map((x) => x.name).sort()).toEqual(["photo.png", "report.pdf"]);
    expect(d.c.importPending).toBe(false);
    expect(d.c.focusRequest).toEqual({ kind: "review-heading" });
  });

  it("Import applies once and announces the real counts; a second confirm does nothing", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    await Promise.all([d.c.confirmPendingImport(), d.c.confirmPendingImport()]);
    expect(d.calls.apply).toBe(1);
    expect(d.c.importView?.state).toBe("applied-saved");
    expect(d.c.importView?.message).toBe("Imported 1 attachment. Saved on this device.");
    expect(d.c.importView?.attachmentsAdded).toBe(1);
    expect(d.c.attachmentCount).toBe(1);
    expect(d.store.map.size).toBe(1);
    await d.c.confirmPendingImport();
    expect(d.calls.apply).toBe(1);
  });

  it("re-importing the same capsule adds no reference and reports the file as already here", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    await d.c.confirmPendingImport();
    await reviewOn(d, bytes);
    await d.c.confirmPendingImport();
    expect(d.c.importView?.message).toBe("Imported 1 attachment (1 already on this device). Saved on this device.");
    expect(d.c.attachmentCount).toBe(1);
  });

  it("Discard applies and stores nothing", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    d.c.discardPendingImport();
    expect(d.c.importView).toBeUndefined();
    await d.c.confirmPendingImport();
    expect(d.calls.apply).toBe(0);
    expect(d.store.map.size).toBe(0);
    expect(d.c.focusRequest).toEqual({ kind: "import-file" });
  });

  it("a session switch drops the held review", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    await d.c.discardAndSwitch();
    expect(d.c.importView).toBeUndefined();
    await d.c.confirmPendingImport();
    expect(d.calls.apply).toBe(0);
    expect(d.store.map.size).toBe(0);
  });

  it("while the confirmed import runs, importPending blocks another file import", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    let release: () => void = () => undefined;
    d.flush.hold = new Promise<void>((r) => {
      release = r;
    });
    const running = d.c.confirmPendingImport();
    await new Promise((r) => setTimeout(r, 0));
    expect(d.c.importPending).toBe(true);
    await d.c.importFile(fileOf(bytes));
    expect(d.c.importView?.state).toBe("importing");
    release();
    await running;
    expect(d.calls.apply).toBe(1);
  });

  it("a wrong-incident capsule is rejected before review and before any staging", async () => {
    const bytes = await senderCapsule("other-incident");
    const d = await openDevice();
    await d.c.importFile(fileOf(bytes));
    expect(d.c.importView?.state).toBe("rejected");
    expect(d.c.importView?.code).toBe("DocumentIdentityMismatch");
    expect(d.c.importView?.message).toContain("other-incident");
    expect(d.store.putCalls + d.store.stageCalls).toBe(0);
    expect(d.calls.apply).toBe(0);
  });

  it("a tampered capsule is rejected atomically: incident and store unchanged", async () => {
    const bytes = (await senderCapsule()).slice();
    bytes[bytes.length - 3] = (bytes[bytes.length - 3] ?? 0) ^ 0xff;
    const d = await openDevice();
    await d.c.importFile(fileOf(bytes));
    expect(d.c.importView?.state).toBe("rejected");
    expect(d.c.importView?.code).toBe("ChecksumMismatch");
    expect(d.calls.apply).toBe(0);
    expect(d.store.map.size).toBe(0);
  });

  it("an attachment-free capsule keeps the immediate import with no review", async () => {
    const r = createKit().createReplica("inc-test");
    r.collection(incidentAdapter).put("incident", { title: "From peer", location: "", severity: "medium", status: "open", notes: "" });
    const bytes = await encodeCapsule({ app: "fieldledger", documentId: "inc-test", update: r.exportState() });
    const d = await openDevice("inc-test", null);
    await d.c.importFile(fileOf(bytes));
    expect(d.c.importView?.state).toBe("applied-saved");
    expect(d.c.importView?.message).toBe("Capsule applied and saved locally.");
    expect(d.store.putCalls).toBe(0);
  });

  it("a version 1 capsule with its version byte changed to 2 is still an unknown format", async () => {
    const r = createKit().createReplica("inc-test");
    r.collection(incidentAdapter).put("incident", { title: "From peer", location: "", severity: "medium", status: "open", notes: "" });
    const bytes = (await encodeCapsule({ app: "fieldledger", documentId: "inc-test", update: r.exportState() })).slice();
    bytes[6] = 2;
    const d = await openDevice("inc-test", null);
    await d.c.importFile(fileOf(bytes));
    expect(d.c.importView?.code).toBe("UnsupportedVersion");
    expect(d.calls.apply).toBe(0);
  });

  it("a capsule for the FieldLedger app that PatchBoard made is rejected as the wrong app", async () => {
    const s = await openDevice("inc-test");
    const bytes = await encodeCapsule({ app: "patchboard", documentId: "inc-test", update: s.replica.exportState() });
    const d = await openDevice("inc-test", null);
    await d.c.importFile(fileOf(bytes));
    expect(d.c.importView?.code).toBe("AppIdentityMismatch");
    expect(d.calls.apply).toBe(0);
  });

  it("size branches: above the attachment bound nothing is read; between 16 MiB and it only a version 2 header continues", async () => {
    const d = await openDevice();
    let reads = 0;
    let slices = 0;
    const huge = { size: ATTACHMENT_CAPSULE_MAX_BYTES + 1, arrayBuffer: async () => (reads += 1, new ArrayBuffer(0)), slice: () => (slices += 1, new Blob([])) } as unknown as File;
    await d.c.importFile(huge);
    expect(d.c.importView?.code).toBe("OversizedRaw");
    expect([reads, slices]).toEqual([0, 0]);
    const v1Head = new Uint8Array([0x47, 0x53, 0x43, 0x41, 0x50, 0x00, 0x01]);
    const mid = {
      size: DEFAULT_MAX_CAPSULE_BYTES + 1,
      arrayBuffer: async () => (reads += 1, new ArrayBuffer(0)),
      slice: () => (slices += 1, new Blob([v1Head])),
    } as unknown as File;
    await d.c.importFile(mid);
    expect(d.c.importView?.code).toBe("OversizedRaw");
    expect([reads, slices]).toEqual([0, 1]);
  });

  it("pins the shared help sentence and the FieldLedger tail", () => {
    expect(`${IMPORT_HELP_TEXT} ${IMPORT_TAIL}`).toBe(
      "Choosing a file imports it straight away, with no preview, unless it contains attachments. Capsules with attachments show a review first. Nothing changes until you confirm. The capsule is checked first: a damaged or wrong file is rejected and nothing is changed.",
    );
  });

  it("result sentence: checklist clause, plural forms and the reused parenthesis", () => {
    expect(importMessage(1, 2, 0, true)).toBe("Imported 1 checklist item and 2 attachments. Saved on this device.");
    expect(importMessage(2, 1, 1, true)).toBe("Imported 2 checklist items and 2 attachments (1 already on this device). Saved on this device.");
    expect(importMessage(0, 0, 1, true)).toBe("Imported 1 attachment (1 already on this device). Saved on this device.");
    expect(importMessage(3, 0, 0, false)).toBe("Imported 3 checklist items. NOT saved to this device yet.");
  });
});

/** The sender device and both capsules it can export: with the files (version 2) and with the references only (version 1). */
async function senderBoth(files: string[]): Promise<{ full: Uint8Array; refOnly: Uint8Array }> {
  const sender = await openDevice("inc-test");
  const list = await Promise.all(files.map((n) => prepared(n, n.endsWith(".png") ? pngBytes() : pdfBytes())));
  const added = await sender.c.attachEvidence(list);
  if (!added.ok) throw new Error(added.message);
  const built = await sender.c.buildCapsule("export");
  if (built === undefined) throw new Error("no capsule");
  const refOnly = await encodeCapsule({ app: "fieldledger", documentId: "inc-test", update: sender.replica.exportState() });
  return { full: built.bytes, refOnly };
}
const seen = (d: Device, from: number): Array<string | undefined> => d.states.slice(from).filter((s, i, all) => i === 0 || s !== all[i - 1]);

describe("U-ATT-51 reference-only version 1 capsules and restoration (AC-ATT-010-13, 014-3, 014-4)", () => {
  it("imports straight away with no review, announces the unavailable count, and lists unavailable rows", async () => {
    const { refOnly } = await senderBoth(["report.pdf", "photo.png"]);
    expect(refOnly[6]).toBe(1);
    const d = await openDevice("inc-test", null);
    const from = d.states.length;
    await d.c.importFile(fileOf(refOnly));
    expect(seen(d, from).filter((s) => s !== undefined)).toEqual(["importing", "applied-saved"]);
    expect(d.calls.apply).toBe(1);
    expect(d.c.importView?.attachmentNote).toBe("2 attachment references arrived without their files; they show as unavailable.");
    expect(d.store.map.size).toBe(0);
    await settle();
    expect(d.c.attachmentViews).toHaveLength(2);
    expect(d.c.attachmentViews.every((r) => !r.available)).toBe(true);
  });

  it("one missing file uses the singular sentence; a capsule without references announces nothing extra", async () => {
    const { refOnly } = await senderBoth(["report.pdf"]);
    const d = await openDevice("inc-test", null);
    await d.c.importFile(fileOf(refOnly));
    expect(d.c.importView?.attachmentNote).toBe("1 attachment reference arrived without its file; it shows as unavailable.");
    const plain = await senderCapsule("inc-test", []);
    const e = await openDevice("inc-test", null);
    await e.c.importFile(fileOf(plain));
    expect(e.c.importView?.attachmentNote).toBeUndefined();
    expect(e.c.importView?.message).toBe("Capsule applied and saved locally.");
  });

  it("after a reload the rows are still listed and unavailable; a later capsule with the files restores the same references", async () => {
    const { refOnly, full } = await senderBoth(["report.pdf", "photo.png"]);
    const d = await openDevice("inc-test", null);
    await d.c.importFile(fileOf(refOnly));
    await settle();
    const before = d.c.attachmentViews.map((v) => [v.id, v.name]);
    const reloaded = await openDevice("inc-test", null, d.store, { seed: d.replica.exportState().bytes });
    await settle();
    expect(reloaded.c.attachmentViews.map((v) => [v.id, v.name])).toEqual(before);
    expect(reloaded.c.attachmentViews.every((v) => !v.available)).toBe(true);
    await reviewOn(reloaded, full);
    await reloaded.c.confirmPendingImport();
    await settle();
    expect(reloaded.c.attachmentViews.map((v) => [v.id, v.name])).toEqual(before);
    expect(reloaded.c.attachmentViews.every((v) => v.available)).toBe(true);
    expect(reloaded.store.map.size).toBe(2);
  });

  it("the same file delivered twice, or offered under two names, is stored once (one owner, one reference)", async () => {
    const sender = await openDevice("inc-test");
    await sender.c.attachEvidence([await prepared("report.pdf", pdfBytes()), await prepared("copy.pdf", pdfBytes())]);
    expect(sender.c.attachmentCount).toBe(1);
    const full = (await sender.c.buildCapsule("export"))?.bytes ?? new Uint8Array();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, full);
    await d.c.confirmPendingImport();
    expect(d.store.map.size).toBe(1);
    await reviewOn(d, full);
    await d.c.confirmPendingImport();
    expect(d.store.map.size).toBe(1);
    expect(d.c.attachmentCount).toBe(1);
  });
});

describe("U-ATT-51 rejections before review (AC-ATT-010-6, 010-12)", () => {
  it("a capsule carrying a file that no reference uses is rejected as AttachmentRejected before any review or staging", async () => {
    const r = createKit().createReplica("inc-test");
    r.collection(incidentAdapter).put("incident", { title: "From peer", location: "", severity: "medium", status: "open", notes: "" });
    const bytes = textBytes("orphan\n");
    const bad = await encodeCapsule({
      app: "fieldledger",
      documentId: "inc-test",
      update: r.exportState(),
      attachments: [{ sha256: await sha256Hex(bytes), name: "orphan.txt", mime: "text/plain", bytes }],
    });
    const d = await openDevice("inc-test", null);
    const from = d.states.length;
    await d.c.importFile(fileOf(bad));
    expect(d.c.importView?.state).toBe("rejected");
    expect(d.c.importView?.code).toBe("AttachmentRejected");
    expect(seen(d, from)).not.toContain("review");
    expect(d.calls.apply).toBe(0);
    expect(d.store.putCalls + d.store.stageCalls).toBe(0);
    expect(d.c.model?.incident.kind).toBe("absent");
  });
});
describe("U-ATT-51 guards apply to the new path only (AC-ATT-010-10)", () => {
  it("changeIncident is a no-op while a review is held, and works again after Discard", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    await d.c.changeIncident();
    expect(d.c.phase).toBe("ready");
    expect(d.c.importView?.state).toBe("review");
    d.c.discardPendingImport();
    await d.c.changeIncident();
    expect(d.c.phase).toBe("join");
  });

  it("changeIncident with no review and no new-path import behaves as before: it leaves the incident", async () => {
    const d = await openDevice();
    await d.c.changeIncident();
    expect(d.c.phase).toBe("join");
  });

  it("openJoin with a held review clears it, and a later confirm applies nothing", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    d.c.openJoin();
    expect(d.c.importView).toBeUndefined();
    await d.c.confirmPendingImport();
    expect(d.calls.apply).toBe(0);
    expect(d.store.map.size).toBe(0);
  });

  it("a stale generation after open() discards the result of a running confirmed import", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    let release: () => void = () => undefined;
    d.flush.hold = new Promise<void>((r) => {
      release = r;
    });
    const running = d.c.confirmPendingImport();
    await new Promise((r) => setTimeout(r, 0));
    expect(d.c.importView?.state).toBe("importing");
    d.flush.hold = undefined;
    await d.c.open("inc-test");
    release();
    await running;
    expect(d.c.importView).toBeUndefined();
    // The run is over: a new review can start.
    await reviewOn(d, bytes);
  });
});

/** A File stand-in that counts reads and slices; `head` is what slice(0, 7) returns. */
function spyFile(size: number, opts: { head?: Uint8Array; whole?: Uint8Array; noSlice?: true } = {}): { file: File; calls: { reads: number; slices: number } } {
  const calls = { reads: 0, slices: 0 };
  const whole = opts.whole ?? new Uint8Array(0);
  const file = {
    size,
    arrayBuffer: async () => {
      calls.reads += 1;
      return whole.buffer.slice(whole.byteOffset, whole.byteOffset + whole.byteLength);
    },
    ...(opts.noSlice === true
      ? {}
      : {
          slice: () => {
            calls.slices += 1;
            return new Blob([(opts.head ?? new Uint8Array(0)) as BlobPart]);
          },
        }),
  } as unknown as File;
  return { file, calls };
}
const HEAD = (version: number): Uint8Array => new Uint8Array([0x47, 0x53, 0x43, 0x41, 0x50, 0x00, version]);

describe("U-ATT-41 file size branches and review replacement (AC-ATT-010-1, 010-2, 010-5, 010-8)", () => {
  it("a version 1 file within 16 MiB: states importing then applied-saved, exactly one read, no slice", async () => {
    const r = createKit().createReplica("inc-test");
    r.collection(incidentAdapter).put("incident", { title: "From peer", location: "", severity: "medium", status: "open", notes: "" });
    const bytes = await encodeCapsule({ app: "fieldledger", documentId: "inc-test", update: r.exportState() });
    const d = await openDevice("inc-test", null);
    const { file, calls } = spyFile(bytes.length, { whole: bytes });
    const from = d.states.length;
    await d.c.importFile(file);
    expect(calls).toEqual({ reads: 1, slices: 0 });
    expect(seen(d, from).filter((s) => s !== undefined)).toEqual(["importing", "applied-saved"]);
  });

  it("a version 2 file within 16 MiB reaches review with one read and no slice; nothing is applied or stored", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    const { file, calls } = spyFile(bytes.length, { whole: bytes });
    await d.c.importFile(file);
    expect(calls).toEqual({ reads: 1, slices: 0 });
    expect(d.c.importView?.state).toBe("review");
    expect(d.calls.apply).toBe(0);
    expect(d.store.putCalls + d.store.stageCalls).toBe(0);
  });

  it("above 16 MiB with no slice function: OversizedRaw and no read", async () => {
    const d = await openDevice("inc-test", null);
    const { file, calls } = spyFile(DEFAULT_MAX_CAPSULE_BYTES + 1, { noSlice: true });
    await d.c.importFile(file);
    expect(d.c.importView?.code).toBe("OversizedRaw");
    expect(calls).toEqual({ reads: 0, slices: 0 });
  });

  it.each([
    ["version 0", HEAD(0)],
    ["version 1", HEAD(1)],
    ["version 3", HEAD(3)],
    ["version 255", HEAD(255)],
    ["a bad magic", new Uint8Array([1, 2, 3, 4, 5, 0, 2])],
    ["fewer than 7 header bytes", new Uint8Array([0x47, 0x53, 0x43])],
  ])("above 16 MiB with %s in the header: OversizedRaw after exactly one slice and no full read", async (_label, head) => {
    const d = await openDevice("inc-test", null);
    const { file, calls } = spyFile(DEFAULT_MAX_CAPSULE_BYTES + 1, { head });
    await d.c.importFile(file);
    expect(d.c.importView?.code).toBe("OversizedRaw");
    expect(calls).toEqual({ reads: 0, slices: 1 });
  });

  it("29,425,676 bytes is OversizedRaw with no slice and no read; exactly 29,425,675 bytes with a version 2 header proceeds to the full read", async () => {
    expect(ATTACHMENT_CAPSULE_MAX_BYTES).toBe(29_425_675);
    const d = await openDevice("inc-test", null);
    const over = spyFile(ATTACHMENT_CAPSULE_MAX_BYTES + 1, { head: HEAD(2) });
    await d.c.importFile(over.file);
    expect(d.c.importView?.code).toBe("OversizedRaw");
    expect(over.calls).toEqual({ reads: 0, slices: 0 });
    const exact = spyFile(ATTACHMENT_CAPSULE_MAX_BYTES, { head: HEAD(2) });
    await d.c.importFile(exact.file);
    expect(exact.calls).toEqual({ reads: 1, slices: 1 });
  });

  it("a valid version 2 capsule above 16 MiB reaches review after one header slice and one full read", async () => {
    const MIB = 1024 * 1024;
    const sender = await openDevice();
    const files = await Promise.all(["a", "b", "c", "d"].map((ch) => prepared(`big-${ch}.txt`, textBytes(ch.repeat(4 * MIB + 256 * 1024 - 1) + "\n"))));
    const added = await sender.c.attachEvidence(files);
    if (!added.ok) throw new Error(added.message);
    const built = await sender.c.buildCapsule("export");
    const bytes = built?.bytes ?? new Uint8Array();
    expect(bytes.length).toBeGreaterThan(DEFAULT_MAX_CAPSULE_BYTES);
    expect(bytes.length).toBeLessThanOrEqual(ATTACHMENT_CAPSULE_MAX_BYTES);
    const real = fileOf(bytes);
    const calls = { reads: 0, slices: 0 };
    const spy = {
      size: real.size,
      slice: (a: number, b: number) => (calls.slices += 1, real.slice(a, b)),
      arrayBuffer: () => (calls.reads += 1, real.arrayBuffer()),
    } as unknown as File;
    const d = await openDevice("inc-test", null);
    await d.c.importFile(spy);
    expect(calls).toEqual({ reads: 1, slices: 1 });
    expect(d.c.importView?.state).toBe("review");
    expect(d.calls.apply).toBe(0);
  });

  it("choosing a second file replaces the held review: the first capsule is never applied", async () => {
    const first = await senderCapsule();
    const second = await senderCapsule("inc-test", ["photo.png"]);
    const d = await openDevice("inc-test", null);
    await reviewOn(d, first);
    await reviewOn(d, second);
    await d.c.confirmPendingImport();
    expect(d.calls.apply).toBe(1);
    expect(d.store.map.size).toBe(1);
    expect(d.c.attachmentViews.map((v) => v.name)).toEqual(["photo.png"]);
  });

  it("a failed save after confirm is announced as applied but NOT saved, and the files stay stored", async () => {
    const bytes = await senderCapsule();
    const d = await openDevice("inc-test", null);
    await reviewOn(d, bytes);
    d.flush.fail = true;
    await d.c.confirmPendingImport();
    expect(d.c.importView?.state).toBe("applied-unsaved");
    expect(d.c.importView?.message).toContain("NOT saved");
    expect(d.c.importView?.attachmentsAdded).toBe(1);
    expect(d.store.map.size).toBe(1);
    expect(d.c.attachmentCount).toBe(1);
  });
});
