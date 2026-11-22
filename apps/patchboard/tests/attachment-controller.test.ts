import { boundReferences, overflowLine } from "@ghostsync/attachments";
import { capsuleHasAttachments, decodeAnyCapsule, encodeCapsule } from "@ghostsync/capsule";
import { pdfBytes, pngBytes, textBytes } from "@ghostsync/attachments/testing";
import { PersistenceError } from "@ghostsync/persist";
import { describe, expect, it } from "vitest";
import { cardAdapter } from "../src/model/adapters.js";
import { MemStore, cardIds, openDevice, prepared, settle, writeSyntheticRefs } from "./attachment-seams.js";

const pdf = (): Promise<Awaited<ReturnType<typeof prepared>>> => prepared("report.pdf", pdfBytes());
const png = (): Promise<Awaited<ReturnType<typeof prepared>>> => prepared("photo.png", pngBytes());

describe("U-ATT-40 PatchBoard attachment controller", () => {
  it("adds a card with its files: bytes stored first, one reference per file, count and list", async () => {
    const d = await openDevice();
    const r = await d.c.addCardWithAttachments("Pump leak", "Check it", [await pdf(), await png()]);
    expect(r).toEqual({ ok: true, notes: [] });
    const [id] = cardIds(d);
    expect(id).toBeDefined();
    expect(d.c.attachmentCount).toBe(2);
    expect(d.store.map.size).toBe(2);
    const views = d.c.attachmentViews.get(id ?? "") ?? [];
    expect(views.map((v) => v.name).sort()).toEqual(["photo.png", "report.pdf"]);
    await settle();
    expect((d.c.attachmentViews.get(id ?? "") ?? []).every((v) => v.available)).toBe(true);
  });

  it("a storage failure creates nothing: no card, no reference, and the message names the reason", async () => {
    const d = await openDevice();
    d.store.failPut = new PersistenceError("QuotaExceededError", "quota");
    const r = await d.c.addCardWithAttachments("Pump leak", "", [await pdf()]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("not enough storage space");
    expect(cardIds(d)).toEqual([]);
    expect(d.c.attachmentCount).toBe(0);
  });

  it("the same file on the same card is one reference; the user is told", async () => {
    const d = await openDevice();
    await d.c.addCardWithAttachments("Pump leak", "", [await pdf()]);
    const [id] = cardIds(d);
    const r = await d.c.attachToCard(id ?? "", [await pdf()]);
    expect(r).toEqual({ ok: true, notes: ["report.pdf is already attached to this card."] });
    expect(d.c.attachmentCount).toBe(1);
  });

  it("refuses the 21st attachment of a board before storing anything", async () => {
    const d = await openDevice();
    const files = await Promise.all(Array.from({ length: 20 }, (_, i) => prepared(`n${i}.txt`, textBytes(`note ${i}\n`))));
    expect((await d.c.addCardWithAttachments("Many", "", files)).ok).toBe(true);
    expect(d.c.attachmentCount).toBe(20);
    const puts = d.store.putCalls;
    const r = await d.c.attachToCard(cardIds(d)[0] ?? "", [await prepared("extra.txt", textBytes("21\n"))]);
    expect(r.ok).toBe(false);
    expect(d.store.putCalls).toBe(puts);
    expect(d.c.attachmentCount).toBe(20);
  });

  it("removing a reference keeps the stored file and another card's reference to it", async () => {
    const d = await openDevice();
    await d.c.addCardWithAttachments("One", "", [await pdf()]);
    await d.c.addCardWithAttachments("Two", "", [await pdf()]);
    expect(d.store.map.size).toBe(1);
    const [first] = cardIds(d);
    const ref = d.c.attachmentViews.get(first ?? "")?.[0];
    expect(d.c.removeAttachmentRef(ref?.id ?? "")).toBe(true);
    expect(d.c.attachmentCount).toBe(1);
    expect(d.store.map.size).toBe(1);
  });

  it("deleting a card removes its references, never the stored bytes", async () => {
    const d = await openDevice();
    await d.c.addCardWithAttachments("One", "", [await pdf()]);
    d.c.deleteCard(cardIds(d)[0] ?? "");
    expect(d.c.attachmentCount).toBe(0);
    expect(d.store.map.size).toBe(1);
  });

  it("missing content is unavailable: no crash, no download, the view says so", async () => {
    const d = await openDevice();
    const p = await pdf();
    await d.c.addCardWithAttachments("One", "", [p]);
    d.store.map.delete(p.sha256);
    const id = cardIds(d)[0] ?? "";
    const ref = d.c.attachmentViews.get(id)?.[0];
    expect(await d.c.downloadAttachment(ref?.id ?? "")).toBe("unavailable");
    expect(d.downloads).toEqual([]);
    expect(d.c.attachmentViews.get(id)?.[0]?.available).toBe(false);
  });

  it("stored bytes that fail the hash check are treated as missing", async () => {
    const d = await openDevice();
    const p = await pdf();
    await d.c.addCardWithAttachments("One", "", [p]);
    const bad = p.bytes.slice();
    bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 0xff;
    d.store.map.set(p.sha256, bad);
    const ref = d.c.attachmentViews.get(cardIds(d)[0] ?? "")?.[0];
    expect(await d.c.downloadAttachment(ref?.id ?? "")).toBe("unavailable");
    expect(d.downloads).toEqual([]);
  });

  it("downloads the verified bytes under the sanitized name", async () => {
    const d = await openDevice();
    const p = await prepared("../../etc/report.pdf", pdfBytes());
    await d.c.addCardWithAttachments("One", "", [p]);
    const ref = d.c.attachmentViews.get(cardIds(d)[0] ?? "")?.[0];
    expect(await d.c.downloadAttachment(ref?.id ?? "")).toBe("downloaded");
    expect(d.downloads).toHaveLength(1);
    expect(d.downloads[0]?.name).toBe("report.pdf");
    expect(d.downloads[0]?.bytes).toEqual(pdfBytes());
  });

  it("an attachment-free board exports the exact pre-feature version 1 capsule and never opens the collection", async () => {
    const d = await openDevice();
    d.c.addCard("Plain", "");
    const state = d.replica.exportState().bytes;
    const built = await d.c.buildCapsule("export");
    expect(built).toBeDefined();
    expect(capsuleHasAttachments(built?.bytes ?? new Uint8Array())).toBe(false);
    expect(d.replica.exportState().bytes).toEqual(state);
    const decoded = await decodeAnyCapsule(built?.bytes ?? new Uint8Array());
    const again = await encodeCapsule({ app: "patchboard", documentId: "test-board", update: d.replica.exportState(), createdAt: decoded.metadata.createdAt });
    expect(built?.bytes).toEqual(again);
  });

  it("exports the stored files inside a version 2 capsule; missing content is left out and reported", async () => {
    const d = await openDevice();
    const a = await pdf();
    const b = await png();
    await d.c.addCardWithAttachments("One", "", [a, b]);
    const built = await d.c.buildCapsule("export");
    expect(capsuleHasAttachments(built?.bytes ?? new Uint8Array())).toBe(true);
    const decoded = await decodeAnyCapsule(built?.bytes ?? new Uint8Array());
    expect(decoded.attachments.map((x) => x.sha256).sort()).toEqual([a.sha256, b.sha256].sort());
    expect(d.c.exportMessage).toBeUndefined();
    d.store.map.delete(b.sha256);
    const partial = await d.c.buildCapsule("export");
    expect((await decodeAnyCapsule(partial?.bytes ?? new Uint8Array())).attachments.map((x) => x.sha256)).toEqual([a.sha256]);
    expect(partial?.omittedCount).toBe(1);
    expect(d.c.exportMessage).toBe("1 file could not be included because its content is not on this device.");
  });

  it("an export above 20 MB of files fails closed with the reason; a backup still keeps the references", async () => {
    const d = await openDevice();
    const big = await Promise.all(
      ["a", "b", "c", "d", "e"].map((ch) => prepared(`${ch}.txt`, textBytes(ch.repeat(5 * 1024 * 1024 - 1) + "\n"))),
    );
    expect((await d.c.addCardWithAttachments("Big", "", big)).ok).toBe(true);
    expect(d.c.attachmentTotalBytes).toBe(25 * 1024 * 1024);
    expect(await d.c.buildCapsule("export")).toBeUndefined();
    expect(d.c.exportMessage).toContain("one exported file can carry 20 MB");
    const backup = await d.c.buildCapsule("backup");
    expect(backup).toBeDefined();
    expect(capsuleHasAttachments(backup?.bytes ?? new Uint8Array())).toBe(false);
    expect(backup?.omittedCount).toBe(5);
  });

  it("two replicas that each hold 20 references merge to 40: all 40 are listed and the export fails closed (AC-ATT-008-8)", async () => {
    const a = await openDevice("test-board");
    const b = await openDevice("test-board");
    const files = (p: string): Promise<Array<Awaited<ReturnType<typeof prepared>>>> =>
      Promise.all(Array.from({ length: 20 }, (_, i) => prepared(`${p}${i}.txt`, textBytes(`${p} ${i}\n`))));
    expect((await a.c.addCardWithAttachments("A", "", await files("a"))).ok).toBe(true);
    expect((await b.c.addCardWithAttachments("B", "", await files("b"))).ok).toBe(true);
    expect(a.replica.applyUpdate(b.replica.exportState()).ok).toBe(true);
    a.c.refresh();
    expect(a.c.attachmentCount).toBe(40);
    const rows = [...a.c.attachmentViews.values()].flat();
    expect(rows).toHaveLength(40);
    expect(boundReferences(rows).hiddenCount).toBe(0);
    const built = await a.c.buildCapsule("export");
    expect(built).toBeUndefined();
    expect(a.c.exportMessage).toContain("This document holds 40 attachments; one exported file can carry at most 20.");
  });

  it("a state with 101 references to one card: every count and the gating cover all 101; the list bound is 100 rows plus the overflow line (AC-ATT-010-14)", async () => {
    // The 3,000-reference case of AC-ATT-010-14 is NOT run here: the Kit's listResults is quadratic (about 8 s for 400
    // references), so 3,000 references would take minutes. See .agents/tasks/file-attachments/ac-evidence.md, gap G-1.
    const hostile = await openDevice("test-board");
    writeSyntheticRefs(hostile.replica, "card-hostile", 101);
    const d = await openDevice("test-board", new MemStore(), { seed: hostile.replica.exportState().bytes });
    expect(d.c.attachmentCount).toBe(101);
    expect(d.c.attachmentTotalBytes).toBe(1010);
    const rows = d.c.attachmentViews.get("card-hostile") ?? [];
    expect(rows).toHaveLength(101);
    const bound = boundReferences(rows);
    expect(bound.shown).toHaveLength(100);
    expect(bound.shown[0]?.name).toBe("file-0000.txt");
    expect(overflowLine(bound.hiddenCount)).toBe("and 1 more attachment not listed here");
    expect(await d.c.buildCapsule("export")).toBeUndefined();
    expect(d.c.exportMessage).toContain("This document holds 101 attachments");
    const exactly100 = boundReferences(rows.slice(0, 100));
    expect([exactly100.shown.length, exactly100.hiddenCount]).toEqual([100, 0]);
  });

  it("a card carrying a reference whose card was deleted by a peer is hidden from the list, the count and the export (AC-ATT-008-7)", async () => {
    const d = await openDevice();
    await d.c.addCardWithAttachments("One", "", [await pdf()]);
    const id = cardIds(d)[0] ?? "";
    d.replica.collection(cardAdapter).delete(id);
    d.c.refresh();
    expect(d.c.attachmentCount).toBe(0);
    expect(d.c.attachmentViews.get(id)).toBeUndefined();
    const built = await d.c.buildCapsule("export");
    expect(capsuleHasAttachments(built?.bytes ?? new Uint8Array())).toBe(false);
  });
});
