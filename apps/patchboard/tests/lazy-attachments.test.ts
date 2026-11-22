import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodeCapsule } from "@ghostsync/capsule";
import { pdfBytes } from "@ghostsync/attachments/testing";
import { QR_MAX_CAPSULE_BYTES } from "@ghostsync/qr-transfer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cardAdapter } from "../src/model/adapters.js";
import { attachmentAdapter } from "../src/model/attachments.js";
import { QrTransferController } from "../src/transfer/qr/qr-controller.js";
import { MemStore, cardIds, openDevice, prepared, settle, writeSyntheticRefs, type Device } from "./attachment-seams.js";

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));
const FIXTURE_BOARD = "prefeature-board";
const FIXED_NOW = "2026-01-01T00:00:00.000Z";
const attachmentOpens = (d: Device): number => d.opened.filter((a) => a === attachmentAdapter).length;
const qrDeps = { createScan: () => ({ start: async () => undefined, stop: () => undefined }), decodeCapsule, chooseScale: () => 4 };

afterEach(() => {
  vi.useRealTimers();
});

describe("U-ATT-45 lazy attachment collection and byte identity of attachment-free boards (PatchBoard)", () => {
  it("opening a persisted attachment-free board opens no attachment collection and writes nothing", async () => {
    const seed = fixture("prefeature-board.state");
    const d = await openDevice(FIXTURE_BOARD, new MemStore(), { seed });
    expect(d.opened).toEqual([cardAdapter]);
    expect(attachmentOpens(d)).toBe(0);
    expect(d.calls).toEqual({ apply: 0, flush: 0 });
    expect(d.store.putCalls + d.store.stageCalls).toBe(0);
    expect(d.c.attachmentCount).toBe(0);
    expect(cardIds(d)).toHaveLength(3);
    expect(d.replica.exportState().bytes).toEqual(seed);
  });

  it("the exported capsule is byte-equal to the checked-in pre-feature fixture (HEAD 34165cd)", async () => {
    const seed = fixture("prefeature-board.state");
    const d = await openDevice(FIXTURE_BOARD, new MemStore(), { seed });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(FIXED_NOW));
    const built = await d.c.buildCapsule("export");
    expect(built).toBeDefined();
    const expected = fixture("prefeature-board.gscap");
    expect(built?.bytes.length).toBe(expected.length);
    expect(Buffer.from(built?.bytes ?? new Uint8Array()).equals(Buffer.from(expected))).toBe(true);
    expect(built?.bytes[6]).toBe(1);
    expect(attachmentOpens(d)).toBe(0);
    expect(d.replica.exportState().bytes).toEqual(seed);
  });

  it("a board at exactly 1,232 capsule bytes is ready for QR and 1,233 is rejected as too large", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(FIXED_NOW));
    const outcomes: Array<{ bytes: number; state: string; message: string; collections: number }> = [];
    for (const target of [QR_MAX_CAPSULE_BYTES, QR_MAX_CAPSULE_BYTES + 1]) {
      let notes = Math.max(0, target - 380);
      let device: Device | undefined;
      for (let attempt = 0; attempt < 60 && device === undefined; attempt += 1) {
        const d = await openDevice("qr-boundary");
        d.c.addCard("From peer", "n".repeat(notes));
        const built = await d.c.buildCapsule("export");
        const length = built?.bytes.length ?? 0;
        if (length === target) device = d;
        else notes = Math.max(0, notes + (target - length));
      }
      expect(device, `a board of exactly ${target} capsule bytes`).toBeDefined();
      if (device === undefined) return;
      const qr = new QrTransferController(device.c, qrDeps as never, () => undefined);
      await qr.showQr(1000);
      outcomes.push({ bytes: target, state: qr.showState, message: qr.showMessage, collections: attachmentOpens(device) });
    }
    expect(outcomes.map((o) => [o.bytes, o.state])).toEqual([
      [1232, "ready"],
      [1233, "too-large"],
    ]);
    expect(outcomes[1]?.message).toBe("This capsule is 1233 bytes. A QR code holds at most 1232 bytes. Use Export capsule (.gscap) instead.");
    expect(outcomes.every((o) => o.collections === 0)).toBe(true);
  });

  it("the first add opens the attachment collection once; later adds reuse it", async () => {
    const d = await openDevice();
    expect(attachmentOpens(d)).toBe(0);
    await d.c.addCardWithAttachments("One", "", [await prepared("a.pdf", pdfBytes())]);
    expect(attachmentOpens(d)).toBe(1);
    await d.c.attachToCard(cardIds(d)[0] ?? "", [await prepared("b.txt", new TextEncoder().encode("b\n"))]);
    expect(attachmentOpens(d)).toBe(1);
  });

  it("a board whose state already holds references lists them at session open (the probe finds them)", async () => {
    const sender = await openDevice("shared-board");
    await sender.c.addCardWithAttachments("One", "", [await prepared("a.pdf", pdfBytes())]);
    const d = await openDevice("shared-board", new MemStore(), { seed: sender.replica.exportState().bytes });
    expect(d.c.attachmentCount).toBe(1);
    expect(attachmentOpens(d)).toBe(1);
    expect(d.calls.flush).toBe(0);
    await settle();
    expect([...d.c.attachmentViews.values()].flat().map((v) => [v.name, v.available])).toEqual([["a.pdf", false]]);
  });

  it("a board whose references were all removed does not open the collection", async () => {
    const sender = await openDevice("shared-board");
    await sender.c.addCardWithAttachments("One", "", [await prepared("a.pdf", pdfBytes())]);
    const ref = [...sender.c.attachmentViews.values()].flat()[0];
    expect(sender.c.removeAttachmentRef(ref?.id ?? "")).toBe(true);
    const d = await openDevice("shared-board", new MemStore(), { seed: sender.replica.exportState().bytes });
    expect(d.c.attachmentCount).toBe(0);
    expect(attachmentOpens(d)).toBe(0);
  });

  it("recovery session (not mutable): counts and lists come from the probe, the live collection is never opened, writes are refused", async () => {
    const d = await openDevice();
    d.c.addCard("Card", "");
    const owner = cardIds(d)[0] ?? "";
    d.close.fail = true;
    await d.c.changeBoard();
    expect(d.c.phase).toBe("recovery");
    // State arrives behind the controller's back (a merged peer state); the controller only reads it.
    writeSyntheticRefs(d.replica, owner, 2);
    d.c.refresh();
    expect(d.c.attachmentCount).toBe(2);
    expect([...d.c.attachmentViews.values()].flat().map((v) => v.name)).toEqual(["file-0000.txt", "file-0001.txt"]);
    expect(attachmentOpens(d)).toBe(0);
    const refused = await d.c.attachToCard(owner, [await prepared("a.pdf", pdfBytes())]);
    expect(refused.ok).toBe(false);
    const first = [...d.c.attachmentViews.values()].flat()[0];
    expect(d.c.removeAttachmentRef(first?.id ?? "")).toBe(false);
    expect(d.store.putCalls).toBe(0);
    expect(d.c.attachmentCount).toBe(2);
    expect(attachmentOpens(d)).toBe(0);
  });
});
