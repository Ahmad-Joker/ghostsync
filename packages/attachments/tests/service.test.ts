import { describe, expect, it } from "vitest";
import {
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_CAPSULE_ATTACHMENT_BYTES,
  attachmentRefId,
  totalTooLargeMessage,
  tooManyReferencesMessage,
} from "../src/index.js";
import { bytesOfSize, jsonBytes, padTo, pdfBytes, pngBytes, textBytes } from "../src/testing/index.js";
import { cardAdapter, device, prep, sha, type Device } from "./support.js";

/** The attachment collection (schema meta key and records) lives in the Kit state bytes, not in `getState()`. */
function stateMentionsAttachments(d: Device): boolean {
  return Buffer.from(d.replica.exportState().bytes).toString("latin1").includes("attachment");
}

describe("attachment service (U-ATT-11)", () => {
  it("stores the bytes first, then writes one reference", async () => {
    const d = device("r1");
    d.addCard("card-1");
    const file = prep("photo.png", pngBytes());
    const result = await d.service.add("card-1", file);
    expect(result.status).toBe("added");
    expect(d.store.map.get(file.sha256)).toEqual(file.bytes);
    expect(d.service.list("card-1").map((e) => e.id)).toEqual([attachmentRefId("card-1", file.sha256)]);
    const ref = d.service.list("card-1")[0]!.ref;
    expect(ref).toMatchObject({ ownerId: "card-1", name: "photo.png", mime: "image/png", size: file.size, createdBy: "r1" });
  });

  it("does not open the collection until the first add (lazy open)", async () => {
    const d = device("r1");
    d.addCard("card-1");
    expect(d.service.list()).toEqual([]);
    expect(d.service.count()).toBe(0);
    expect(stateMentionsAttachments(d)).toBe(false);
    await d.service.add("card-1", prep("a.txt", textBytes()));
    expect(stateMentionsAttachments(d)).toBe(true);
  });

  it("a store failure creates no reference and no collection key", async () => {
    const d = device("r1");
    d.addCard("card-1");
    d.store.failNext = new Error("quota");
    await expect(d.service.add("card-1", prep("a.txt", textBytes()))).rejects.toThrow("quota");
    expect(d.service.count()).toBe(0);
    expect(stateMentionsAttachments(d)).toBe(false);
  });

  it("attaching the same bytes to the same owner twice is alreadyAttached and never writes", async () => {
    const d = device("r1");
    d.addCard("card-1");
    const file = prep("a.txt", textBytes());
    await d.service.add("card-1", file);
    const before = d.replica.getState();
    const storePuts = d.store.puts;
    const again = await d.service.add("card-1", prep("renamed.md", textBytes()));
    expect(again).toEqual({ status: "alreadyAttached", id: attachmentRefId("card-1", file.sha256) });
    expect(d.replica.getState()).toEqual(before);
    expect(d.store.puts).toBe(storePuts);
    expect(d.service.list("card-1")[0]!.ref.name).toBe("a.txt");
  });

  it("identical bytes on two owners are two references and one stored blob", async () => {
    const d = device("r1");
    d.addCard("card-1");
    d.addCard("card-2");
    const file = prep("a.txt", textBytes());
    await d.service.add("card-1", file);
    await d.service.add("card-2", file);
    expect(d.service.count()).toBe(2);
    expect(d.store.map.size).toBe(1);
  });

  it("the same name with different bytes gives two distinct references", async () => {
    const d = device("r1");
    d.addCard("card-1");
    await d.service.add("card-1", prep("report.pdf", pdfBytes()));
    await d.service.add("card-1", prep("report.pdf", padTo(pdfBytes(), 200, 5)));
    const list = d.service.list("card-1");
    expect(list).toHaveLength(2);
    expect(list.map((e) => e.ref.name)).toEqual(["report.pdf", "report.pdf"]);
    expect(d.store.map.size).toBe(2);
  });

  it("the 20th attachment is accepted and the 21st is rejected TooMany without a write", async () => {
    const d = device("r1");
    d.addCard("card-1");
    for (let i = 0; i < MAX_ATTACHMENTS_PER_DOCUMENT; i++) {
      const r = await d.service.add("card-1", prep(`f${i}.txt`, bytesOfSize(10 + i, i + 1)));
      expect(r.status).toBe("added");
    }
    const puts = d.store.puts;
    const over = await d.service.add("card-1", prep("f20.txt", bytesOfSize(99, 77)));
    expect(over.status).toBe("rejected");
    expect(d.service.count()).toBe(20);
    expect(d.store.puts).toBe(puts);
  });

  it("refuses an owner that does not exist", async () => {
    const d = device("r1");
    const r = await d.service.add("card-missing", prep("a.txt", textBytes()));
    expect(r).toMatchObject({ status: "rejected", code: "NoOwner" });
    expect(d.store.puts).toBe(0);
  });

  it("removing a reference deletes the reference only; the blob and other references stay", async () => {
    const d = device("r1");
    d.addCard("card-1");
    d.addCard("card-2");
    const file = prep("a.txt", textBytes());
    await d.service.add("card-1", file);
    await d.service.add("card-2", file);
    d.service.remove(attachmentRefId("card-1", file.sha256));
    expect(d.service.list("card-1")).toEqual([]);
    expect(d.service.list("card-2")).toHaveLength(1);
    expect(d.store.map.has(file.sha256)).toBe(true);
    expect(await d.service.readBytes(d.service.list("card-2")[0]!.ref)).toEqual(file.bytes);
  });

  it("references whose owner does not exist are ignored by list and count", async () => {
    const d = device("r1");
    d.addCard("card-1");
    await d.service.add("card-1", prep("a.txt", textBytes()));
    d.replica.collection(cardAdapter).delete("card-1");
    expect(d.service.count()).toBe(0);
    expect(d.service.list()).toEqual([]);
  });

  it("availability reports which hashes have bytes on this device", async () => {
    const d = device("r1");
    d.addCard("card-1");
    const file = prep("a.txt", textBytes());
    await d.service.add("card-1", file);
    const available = await d.service.availability([file.sha256, "f".repeat(64), file.sha256]);
    expect([...available]).toEqual([file.sha256]);
    expect((await d.service.availability([])).size).toBe(0);
  });

  it("readBytes returns undefined for missing bytes without throwing", async () => {
    const d = device("r1");
    d.addCard("card-1");
    const file = prep("a.txt", textBytes());
    await d.service.add("card-1", file);
    const ref = d.service.list("card-1")[0]!.ref;
    d.store.map.delete(file.sha256);
    await expect(d.service.readBytes(ref)).resolves.toBeUndefined();
  });
});

describe("export payloads (AC-ATT-002-3)", () => {
  it("returns one blob per hash with the canonical MIME, and counts references whose bytes are missing", async () => {
    const d = device("r1");
    d.addCard("card-1");
    d.addCard("card-2");
    const shared = prep("a.txt", textBytes());
    await d.service.add("card-1", shared);
    await d.service.add("card-2", shared);
    await d.service.add("card-1", prep("data.json", jsonBytes()));
    const gone = prep("gone.png", pngBytes());
    await d.service.add("card-1", gone);
    d.store.map.delete(gone.sha256);
    const result = await d.service.exportPayloads();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.items.map((i) => i.name).sort()).toEqual(["a.txt", "data.json"]);
      expect(result.omittedCount).toBe(1);
      expect(result.items.find((i) => i.name === "a.txt")?.mime).toBe("text/plain");
    }
  });

  it("fails closed above 20 references without reading any bytes", async () => {
    const d = device("r1");
    d.addCard("card-1");
    for (let i = 0; i < 21; i++) {
      d.refs().put(attachmentRefId("card-1", sha(new Uint8Array([i]))), {
        ownerId: "card-1",
        sha256: sha(new Uint8Array([i])),
        name: `f${i}.txt`,
        mime: "text/plain",
        size: 1,
        createdAt: i,
        createdBy: "r1",
      });
    }
    const result = await d.service.exportPayloads();
    expect(result).toEqual({ ok: false, code: "TooMany", message: tooManyReferencesMessage(21) });
  });

  it("exactly 20 MiB is accepted and 20 MiB + 1 byte is TotalTooLarge", async () => {
    const MIB = 1024 * 1024;
    const make = async (lastExtra: number) => {
      const d = device("r1");
      d.addCard("card-1");
      for (let i = 0; i < 3; i++) await d.service.add("card-1", prep(`p${i}.png`, padTo(pngBytes(), 5 * MIB, i + 1)));
      await d.service.add("card-1", prep("last.png", padTo(pngBytes(), 5 * MIB - lastExtra, 9)));
      return d;
    };
    const exact = await (await make(0)).service.exportPayloads();
    expect(exact.ok).toBe(true);
    if (exact.ok) expect(exact.totalBytes).toBe(MAX_CAPSULE_ATTACHMENT_BYTES);
    // 20 MiB + 1 cannot be built from valid 5 MiB files; use a sixth small file.
    const d = await make(0);
    await d.service.add("card-1", prep("tiny.txt", textBytes("x")));
    const over = await d.service.exportPayloads();
    expect(over).toMatchObject({ ok: false, code: "TotalTooLarge" });
    if (!over.ok) expect(over.message).toBe(totalTooLargeMessage(MAX_CAPSULE_ATTACHMENT_BYTES + 1));
  });
});
