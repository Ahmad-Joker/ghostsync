import { describe, expect, it } from "vitest";
import { attachmentRefId, type AttachmentRef } from "../src/index.js";
import { jsonBytes, pngBytes, textBytes } from "../src/testing/index.js";
import { cardAdapter, device, exchange, prep, type Device } from "./support.js";

/** Two devices of one document that both hold card-1. */
async function pair(): Promise<{ a: Device; b: Device }> {
  const a = device("replica-a");
  a.addCard("card-1");
  const b = device("replica-b", a.replica.exportState().bytes);
  await a.service.add("card-1", prep("seed.txt", textBytes("seed")));
  exchange(a, b);
  b.refs();
  return { a, b };
}

const ids = (d: Device): string[] => d.service.list().map((e) => e.id).sort();

describe("merge semantics (U-ATT-12, AC-ATT-008)", () => {
  it("concurrent additions of different files are both preserved, in either exchange order", async () => {
    const { a, b } = await pair();
    await a.service.add("card-1", prep("a.png", pngBytes()));
    await b.service.add("card-1", prep("b.json", jsonBytes()));
    const aThenB = device("x", a.replica.exportState().bytes);
    aThenB.refs();
    exchange(a, aThenB);
    exchange(b, aThenB);
    const bThenA = device("y", b.replica.exportState().bytes);
    bThenA.refs();
    exchange(b, bThenA);
    exchange(a, bThenA);
    expect(ids(aThenB)).toHaveLength(3);
    expect(ids(aThenB)).toEqual(ids(bThenA));
    exchange(a, b);
    exchange(b, a);
    expect(ids(a)).toEqual(ids(b));
    expect(ids(a)).toEqual(ids(aThenB));
  });

  it("the same file added concurrently to one owner is one reference", async () => {
    const { a, b } = await pair();
    const file = prep("same.txt", textBytes("same bytes"));
    await a.service.add("card-1", file);
    await b.service.add("card-1", { ...file, name: "other-name.md" });
    exchange(a, b);
    exchange(b, a);
    const expectedId = attachmentRefId("card-1", file.sha256);
    expect(ids(a)).toEqual(ids(b));
    expect(ids(a).filter((id) => id === expectedId)).toHaveLength(1);
    expect(ids(a)).toHaveLength(2);
  });

  it("per-field last-writer-wins can mix name and MIME of two replicas; the record stays valid, listed and typed by its name", async () => {
    const { a, b } = await pair();
    const bytes = textBytes("mixed name");
    await a.service.add("card-1", prep("a.txt", bytes));
    await b.service.add("card-1", prep("a.md", bytes));
    exchange(a, b);
    exchange(b, a);
    const ref: AttachmentRef = a.service.list("card-1").find((e) => e.id.endsWith(prep("x.txt", bytes).sha256))!.ref;
    expect(["a.txt", "a.md"]).toContain(ref.name);
    expect(["text/plain", "text/markdown"]).toContain(ref.mime);
    expect(a.service.list("card-1").map((e) => e.ref.name)).toEqual(b.service.list("card-1").map((e) => e.ref.name));
  });

  it("removing a reference on one replica removes it on the other after exchange; the blob stays", async () => {
    const { a, b } = await pair();
    const seedId = a.service.list()[0]!.id;
    a.service.remove(seedId);
    exchange(a, b);
    expect(ids(b)).toEqual([]);
    expect(a.store.map.size).toBe(1);
  });

  it("a re-add concurrent with a removal survives, complete", async () => {
    const { a, b } = await pair();
    const file = prep("seed.txt", textBytes("seed"));
    const id = attachmentRefId("card-1", file.sha256);
    a.service.remove(id);
    b.service.remove(id);
    const readded = await b.service.add("card-1", file);
    expect(readded.status).toBe("added");
    exchange(a, b);
    exchange(b, a);
    for (const d of [a, b]) {
      expect(ids(d)).toEqual([id]);
      expect(d.service.list()[0]!.ref).toMatchObject({ sha256: file.sha256, name: "seed.txt", size: file.size, createdBy: "replica-b" });
    }
  });

  it("applying the same update twice is a no-op", async () => {
    const { a, b } = await pair();
    await a.service.add("card-1", prep("a.png", pngBytes()));
    exchange(a, b);
    const once = ids(b);
    const state = b.replica.getState();
    exchange(a, b);
    exchange(a, b);
    expect(ids(b)).toEqual(once);
    expect(b.replica.getState()).toEqual(state);
  });

  it("a replica that never opened the attachment collection still imports the document and lists its cards (AC-ATT-004-5)", async () => {
    const { a } = await pair();
    const cold = device("cold");
    exchange(a, cold);
    expect(cold.service.list()).toEqual([]);
    expect(cold.replica.collection(cardAdapter).has("card-1")).toBe(true);
  });

  it("the Kit state holds no attachment bytes and grows by at most 2,048 bytes per reference", async () => {
    const d = device("r1");
    d.addCard("card-1");
    const empty = d.replica.exportState().bytes.length;
    const marker = new TextEncoder().encode("A-DISTINCT-64-BYTE-WINDOW-OF-ATTACHMENT-CONTENT-0123456789abcdefghij");
    const big = new Uint8Array(1024 * 1024);
    big.fill(0x20);
    big.set(marker, 5000);
    await d.service.add("card-1", prep("long-descriptive-attachment-name-for-measuring-state-growth.txt", big));
    const state = d.replica.exportState().bytes;
    const text = Buffer.from(state).toString("latin1");
    expect(text.includes(Buffer.from(marker).toString("latin1"))).toBe(false);
    expect(state.length - empty).toBeLessThanOrEqual(2048);
  });
});
