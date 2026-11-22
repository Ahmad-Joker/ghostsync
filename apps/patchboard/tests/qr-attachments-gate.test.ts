import { decodeCapsule, encodeCapsule, isCapsuleError } from "@ghostsync/capsule";
import { sha256Hex } from "@ghostsync/attachments";
import { textBytes } from "@ghostsync/attachments/testing";
import { createKit } from "@ghostsync/kit";
import { QR_MAX_CAPSULE_BYTES } from "@ghostsync/qr-transfer";
import { describe, expect, it } from "vitest";
import { cardAdapter } from "../src/model/adapters.js";
import { QR_ATTACHMENTS_COPY } from "../src/model/attachments.js";
import { QrTransferController, type QrSessionPort } from "../src/transfer/qr/qr-controller.js";
import { openDevice, prepared, settle } from "./attachment-seams.js";

const COPY =
  "This update contains attachments, so it must be shared as a .gscap file. QR sharing is available for updates without attachments.";

/**
 * A tiny version 2 capsule that carries one 2-byte file over an empty document: far below the 1,232-byte QR limit.
 * (A real board with a reference is larger; this proves the size check is not what keeps attachments off QR.)
 */
async function tinyAttachmentCapsule(): Promise<Uint8Array> {
  const r = createKit().createReplica("test-board");
  const bytes = textBytes("x\n");
  const sha256 = await sha256Hex(bytes);
  return encodeCapsule({ app: "patchboard", documentId: "test-board", update: r.exportState(), attachments: [{ sha256, name: "x.txt", mime: "text/plain", bytes }] });
}

function port(over: Partial<QrSessionPort> & { built?: Uint8Array }): QrSessionPort & { builds: number } {
  const p = {
    builds: 0,
    boardId: "test-board",
    importPending: false,
    sessionGeneration: 1,
    importView: undefined,
    async buildCapsule() {
      p.builds += 1;
      return over.built === undefined ? undefined : { bytes: over.built };
    },
    async importBytes() {
      return true;
    },
    hasAppliedQr: () => false,
    onSessionEnd: () => () => undefined,
    onImportStart: () => () => undefined,
    ...over,
  };
  return p;
}

const deps = { createScan: () => ({ start: async () => undefined, stop: () => undefined }), decodeCapsule, chooseScale: () => 4 };

describe("U-ATT-42 QR gating for attachments", () => {
  it("the copy is exactly the required sentence", () => {
    expect(QR_ATTACHMENTS_COPY).toBe(COPY);
  });

  it("with attachment references, Show QR code explains and never builds or encodes a capsule", async () => {
    const p = port({ attachmentCount: 1 });
    const qr = new QrTransferController(p, deps as never, () => undefined);
    expect(qr.attachmentsBlockQr).toBe(true);
    await qr.showQr(800);
    expect(qr.showState).toBe("attachments");
    expect(qr.showMessage).toBe(COPY);
    expect(qr.shown).toBeUndefined();
    expect(p.builds).toBe(0);
  });

  it("defence in depth: a built capsule with attachment bytes is refused even under 1,232 bytes", async () => {
    const tiny = await tinyAttachmentCapsule();
    expect(tiny.length).toBeLessThan(QR_MAX_CAPSULE_BYTES);
    const p = port({ attachmentCount: 0, built: tiny });
    const qr = new QrTransferController(p, deps as never, () => undefined);
    await qr.showQr(800);
    expect(p.builds).toBe(1);
    expect(qr.showState).toBe("attachments");
    expect(qr.shown).toBeUndefined();
  });

  it("an attachment-free capsule still draws a code (a port without attachmentCount keeps working)", async () => {
    const r = createKit().createReplica("test-board");
    r.collection(cardAdapter).put("card-1", { title: "A", notes: "", placement: "todo|00001024" });
    const bytes = await encodeCapsule({ app: "patchboard", documentId: "test-board", update: r.exportState() });
    const p = port({ built: bytes });
    const qr = new QrTransferController(p, deps as never, () => undefined);
    expect(qr.attachmentsBlockQr).toBe(false);
    await qr.showQr(800);
    expect(qr.showState).toBe("ready");
    expect(qr.shown?.bytes).toBe(bytes.length);
  });

  it("a scanned frame carrying a version 2 capsule is rejected by the unchanged decoder", async () => {
    const tiny = await tinyAttachmentCapsule();
    const err = await decodeCapsule(tiny, { maxCapsuleBytes: QR_MAX_CAPSULE_BYTES }).catch((e: unknown) => e);
    expect(isCapsuleError(err, "UnsupportedVersion")).toBe(true);
  });
});

describe("U-ATT-42 the QR import path through the real controller", () => {
  it("a scanned version 2 capsule is recorded as rejected UnsupportedVersion and nothing is applied (AC-ATT-009-4)", async () => {
    const tiny = await tinyAttachmentCapsule();
    const d = await openDevice();
    await d.c.importBytes(tiny, "qr");
    expect(d.c.importView?.state).toBe("rejected");
    expect(d.c.importView?.code).toBe("UnsupportedVersion");
    expect(d.calls.apply).toBe(0);
    expect(d.store.putCalls + d.store.stageCalls).toBe(0);
  });

  it("a reference-bearing version 1 capsule can never fit a QR code: the unchanged size bound refuses it, and the shared pipeline imports it by file (AC-ATT-009-7)", async () => {
    const sender = await openDevice("test-board");
    await sender.c.addCardWithAttachments("Pump leak", "", [await prepared("a.txt", textBytes("a\n")), await prepared("b.txt", textBytes("b\n"))]);
    const refOnly = await encodeCapsule({ app: "patchboard", documentId: "test-board", update: sender.replica.exportState() });
    expect(refOnly[6]).toBe(1);
    // Each reference record adds about 1.1 KB to the update, so one reference already exceeds the 1,232-byte QR limit.
    expect(refOnly.length).toBeGreaterThan(QR_MAX_CAPSULE_BYTES);
    const scanned = await openDevice();
    await scanned.c.importBytes(refOnly, "qr");
    expect(scanned.c.importView?.state).toBe("rejected");
    expect(scanned.c.importView?.code).toBe("OversizedRaw");
    expect(scanned.calls.apply).toBe(0);
    // The same bytes through the shared pipeline (file source, no QR bound) import with no review and the unavailable sentence.
    const d = await openDevice();
    const from = d.states.length;
    await d.c.importBytes(refOnly, "file");
    expect(d.states.slice(from).filter((s) => s !== undefined)).not.toContain("review");
    expect(d.c.importView?.state).toBe("applied-saved");
    expect(d.calls.apply).toBe(1);
    expect(d.c.importView?.attachmentNote).toBe("2 attachment references arrived without their files; they show as unavailable.");
    await settle();
    expect([...d.c.attachmentViews.values()].flat().every((v) => !v.available)).toBe(true);
  });
});
