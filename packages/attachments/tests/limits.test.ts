import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_CAPSULE_ATTACHMENT_BYTES,
  MAX_RENDERED_REFERENCES,
  tooLargeMessage,
} from "../src/index.js";
import { prepareAttachment, prepareAttachments, type FileLike } from "../src/browser.js";
import { padTo, pngBytes, textBytes } from "../src/testing/index.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function fileOf(name: string, bytes: Uint8Array, type = ""): FileLike & { reads: number } {
  const file = {
    name,
    size: bytes.length,
    type,
    reads: 0,
    arrayBuffer: async () => {
      file.reads++;
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    },
  };
  return file;
}

function fakeFile(name: string, size: number): FileLike & { reads: number } {
  const file = {
    name,
    size,
    reads: 0,
    arrayBuffer: async () => {
      file.reads++;
      return new ArrayBuffer(0);
    },
  };
  return file;
}

describe("limits (AC-ATT-002-1, 002-2)", () => {
  it("pins the constants", () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(5_242_880);
    expect(MAX_ATTACHMENTS_PER_DOCUMENT).toBe(20);
    expect(MAX_CAPSULE_ATTACHMENT_BYTES).toBe(20_971_520);
    expect(MAX_RENDERED_REFERENCES).toBe(100);
  });

  it("accepts exactly 5 MiB and reads it once", async () => {
    const file = fileOf("big.png", padTo(pngBytes(), MAX_ATTACHMENT_BYTES));
    const result = await prepareAttachment(file);
    expect(result.ok).toBe(true);
    expect(file.reads).toBe(1);
    if (result.ok) {
      expect(result.prepared.size).toBe(MAX_ATTACHMENT_BYTES);
      expect(result.prepared.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(result.prepared.mime).toBe("image/png");
    }
  });

  it("rejects 5 MiB + 1 byte as TooLarge and NEVER reads the file", async () => {
    const file = fakeFile("big.png", MAX_ATTACHMENT_BYTES + 1);
    const result = await prepareAttachment(file);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("TooLarge");
      expect(result.message).toBe(tooLargeMessage(MAX_ATTACHMENT_BYTES + 1));
    }
    expect(file.reads).toBe(0);
  });

  it("shows the documented sentence for a 7.2 MB file", async () => {
    const result = await prepareAttachment(fakeFile("huge.pdf", 7_549_747));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe("This file is 7.2 MB; the limit is 5 MB.");
  });

  it("rejects an unsupported extension BEFORE reading the file", async () => {
    const file = fakeFile("run.exe", 100);
    const result = await prepareAttachment(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("DisallowedType");
    expect(file.reads).toBe(0);
  });

  it("rejects an empty file without reading it", async () => {
    const file = fakeFile("empty.txt", 0);
    const result = await prepareAttachment(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("Empty");
    expect(file.reads).toBe(0);
  });

  it("re-checks the byte length after the read (a file whose size lied)", async () => {
    const bytes = padTo(pngBytes(), MAX_ATTACHMENT_BYTES + 5);
    const liar: FileLike = { name: "liar.png", size: 100, arrayBuffer: async () => bytes.buffer as ArrayBuffer };
    const result = await prepareAttachment(liar);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("TooLarge");
  });

  it("sanitizes the name and reports a rejection by the sanitized name", async () => {
    const result = await prepareAttachment(fileOf("../../evil.html", textBytes()));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.name).toBe("evil.html");
      expect(result.message).toContain("evil.html");
    }
  });

  it("a declared type that conflicts with the extension family is a TypeMismatch", async () => {
    const result = await prepareAttachment(fileOf("notes.txt", textBytes(), "text/html"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("TypeMismatch");
  });

  it("reports an unreadable file and a missing WebCrypto without throwing", async () => {
    const broken: FileLike = { name: "a.txt", size: 3, arrayBuffer: () => Promise.reject(new Error("io")) };
    const read = await prepareAttachment(broken);
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.code).toBe("ReadFailed");
    vi.stubGlobal("crypto", {});
    const hash = await prepareAttachment(fileOf("a.txt", textBytes()));
    expect(hash.ok).toBe(false);
    if (!hash.ok) expect(hash.code).toBe("HashUnavailable");
  });
});

describe("count limit: 20 accepted, the 21st rejected before it is read", () => {
  it("rejects every file when the document already holds 20", async () => {
    const files = [fileOf("a.txt", textBytes()), fileOf("b.txt", textBytes("b"))];
    const results = await prepareAttachments(files, 20);
    expect(results.map((r) => (r.ok ? "ok" : r.code))).toEqual(["TooMany", "TooMany"]);
    expect(files.map((f) => f.reads)).toEqual([0, 0]);
  });

  it("with 19 existing, accepts one and rejects the second without reading it", async () => {
    const files = [fileOf("a.txt", textBytes()), fileOf("b.txt", textBytes("b"))];
    const results = await prepareAttachments(files, 19);
    expect(results.map((r) => (r.ok ? "ok" : r.code))).toEqual(["ok", "TooMany"]);
    expect(files.map((f) => f.reads)).toEqual([1, 0]);
  });

  it("a rejected file does not block the accepted ones and keeps input order", async () => {
    const files = [fileOf("a.txt", textBytes()), fileOf("evil.exe", textBytes()), fileOf("c.txt", textBytes("c"))];
    const results = await prepareAttachments(files, 0);
    expect(results.map((r) => (r.ok ? r.prepared.name : r.name))).toEqual(["a.txt", "evil.exe", "c.txt"]);
    expect(results.map((r) => r.ok)).toEqual([true, false, true]);
  });

  it("a rejected file does not consume a slot of the 20", async () => {
    const results = await prepareAttachments([fileOf("bad.exe", textBytes()), fileOf("good.txt", textBytes())], 19);
    expect(results.map((r) => r.ok)).toEqual([false, true]);
  });
});
