import { describe, expect, it } from "vitest";
import { createKit } from "@ghostsync/kit";
import type { Fields } from "@ghostsync/kit";
import {
  attachmentRefId,
  boundReferences,
  createAttachmentRefAdapter,
  overflowLine,
  type AttachmentRef,
} from "../src/index.js";

const adapter = createAttachmentRefAdapter("patchboard");
const HASH = "a".repeat(64);
const ref = (over: Partial<AttachmentRef> = {}): AttachmentRef => ({
  ownerId: "card-1",
  sha256: HASH,
  name: "photo.png",
  mime: "image/png",
  size: 1234,
  createdAt: 1_700_000_000_000,
  createdBy: "replica-1",
  ...over,
});
const fields = (over: Record<string, unknown> = {}): Fields => ({ ...adapter.toFields(ref()), ...over }) as Fields;

describe("attachment reference adapter (AC-ATT-004-1, 004-3)", () => {
  it("declares the attachment schema for the app", () => {
    expect(adapter.schema).toEqual({ app: "patchboard", entityType: "attachment", schemaVersion: 1 });
  });

  it("round-trips through toFields and fromFields with scalar fields only", () => {
    const f = adapter.toFields(ref());
    expect(Object.keys(f).sort()).toEqual(["createdAt", "createdBy", "mime", "name", "ownerId", "sha256", "size"]);
    for (const v of Object.values(f)) expect(["string", "number"]).toContain(typeof v);
    expect(adapter.fromFields(f)).toEqual(ref());
  });

  it("derives the id from owner and hash, never from the name", () => {
    expect(attachmentRefId("card-1", HASH)).toBe(`att-card-1-${HASH}`);
  });

  it.each([
    ["a hash that is not hex", { sha256: "z".repeat(64) }],
    ["an upper-case hash", { sha256: "A".repeat(64) }],
    ["a short hash", { sha256: "abc" }],
    ["a size of zero", { size: 0 }],
    ["a size above 5 MiB", { size: 5 * 1024 * 1024 + 1 }],
    ["a fractional size", { size: 1.5 }],
    ["an unsanitized name", { name: "../a.png" }],
    ["a name without an extension", { name: "photo" }],
    ["an unsupported extension", { name: "run.exe", mime: "image/png" }],
    ["an empty owner", { ownerId: "" }],
    ["an owner above 200 characters", { ownerId: "o".repeat(201) }],
    ["a MIME outside the allow-list", { mime: "text/html" }],
    ["a MIME of another family", { mime: "application/pdf" }],
    ["a negative createdAt", { createdAt: -1 }],
    ["a replica id above 64 characters", { createdBy: "r".repeat(65) }],
    ["an empty replica id", { createdBy: "" }],
  ])("validate rejects %s", (_label, over) => {
    expect(() => adapter.validate(ref(over as Partial<AttachmentRef>))).toThrow(TypeError);
  });

  it("validate accepts a same-family MIME (a merged a.txt with text/markdown)", () => {
    expect(() => adapter.validate(ref({ name: "a.txt", mime: "text/markdown" }))).not.toThrow();
  });

  it("fromFields treats the CRDT as untrusted: it re-sanitizes the name", () => {
    const back = adapter.fromFields(fields({ name: "../../evil/photo.png" }));
    expect(back.name).toBe("photo.png");
    const bidi = adapter.fromFields(fields({ name: "pho\u202Eto.png" }));
    expect(bidi.name).toBe("photo.png");
  });

  it.each([
    ["a bad hash", { sha256: "nope" }],
    ["a bad size", { size: -4 }],
    ["a disallowed extension after sanitizing", { name: "x.html", mime: "image/png" }],
    ["a MIME of another family", { mime: "application/pdf" }],
    ["a missing owner", { ownerId: undefined }],
    ["a non-string name", { name: 7 }],
  ])("fromFields throws for %s", (_label, over) => {
    expect(() => adapter.fromFields(fields(over as Record<string, unknown>))).toThrow();
  });

  it("a hostile peer's defective record is an invalidRecord for the Kit and stays hidden from list()", () => {
    // A peer that does not validate (same schema identity, permissive adapter) writes any fields it likes.
    const permissive = {
      schema: adapter.schema,
      validate: () => undefined,
      toFields: (e: Fields): Fields => e,
      fromFields: (f: Fields): Fields => f,
    };
    const hostile = createKit().createReplica("board-1");
    const hostileCol = hostile.collection(permissive);
    hostileCol.put("good", adapter.toFields(ref()));
    hostileCol.put("bad-hash", adapter.toFields(ref({ sha256: "nope" })));
    hostileCol.put("bad-name", adapter.toFields(ref({ name: "../../etc/photo.png" })));
    const victim = createKit().createReplica("board-1");
    expect(victim.applyUpdate(hostile.exportState()).ok).toBe(true);
    const col = victim.collection(adapter);
    const listed = new Map(col.list());
    expect([...listed.keys()].sort()).toEqual(["bad-name", "good"]);
    expect(listed.get("bad-name")?.name).toBe("photo.png");
    const invalid = col.listResults().filter(([, r]) => !r.ok);
    expect(invalid.map(([id]) => id)).toEqual(["bad-hash"]);
  });
});

describe("boundReferences and overflowLine (AC-ATT-010-14)", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id-${String(i).padStart(4, "0")}`, name: `file-${String(i % 7)}.txt` }));

  it("returns everything up to 100 rows and nothing hidden", () => {
    const out = boundReferences(rows(100));
    expect(out.shown).toHaveLength(100);
    expect(out.hiddenCount).toBe(0);
  });

  it("shows the first 100 in a deterministic order and reports the rest", () => {
    const input = rows(3000);
    const out = boundReferences(input);
    expect(out.shown).toHaveLength(100);
    expect(out.hiddenCount).toBe(2900);
    expect(boundReferences([...input].reverse()).shown).toEqual(out.shown);
    expect(input).toHaveLength(3000);
  });

  it("sorts by name by code unit, then by id", () => {
    const out = boundReferences([
      { id: "b", name: "z.txt" },
      { id: "a", name: "z.txt" },
      { id: "c", name: "A.txt" },
    ]);
    expect(out.shown.map((r) => r.id)).toEqual(["c", "a", "b"]);
  });

  it("formats the overflow line", () => {
    expect(overflowLine(1)).toBe("and 1 more attachment not listed here");
    expect(overflowLine(2900)).toBe("and 2900 more attachments not listed here");
  });
});
