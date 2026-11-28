import { describe, expect, it } from "vitest";
import { sniffKind, validateAttachmentBytes } from "../src/index.js";
import { concat, elfBytes, exeBytes, jpegBytes, pdfBytes, pngBytes, webpBytes, zipBytes } from "../src/testing/index.js";

const marker = new TextEncoder().encode("%PDF-");

function pdfAt(offset: number): Uint8Array {
  const out = new Uint8Array(offset + 20);
  out.fill(0x20);
  out.set(marker, offset);
  return out;
}

describe("magic bytes (AC-ATT-001-3)", () => {
  it("recognises PNG, JPEG, WebP, PDF, ZIP and executables", () => {
    expect(sniffKind(pngBytes())).toBe("png");
    expect(sniffKind(jpegBytes())).toBe("jpeg");
    expect(sniffKind(webpBytes())).toBe("webp");
    expect(sniffKind(pdfBytes())).toBe("pdf");
    expect(sniffKind(zipBytes([{ name: "a", data: "b" }]))).toBe("zip");
    expect(sniffKind(exeBytes())).toBe("exe");
    expect(sniffKind(elfBytes())).toBe("exe");
    expect(sniffKind(new TextEncoder().encode("plain"))).toBe("other");
    expect(sniffKind(new Uint8Array(0))).toBe("other");
  });

  it("RIFF without WEBP at offset 8 is not WebP", () => {
    const wav = concat(new TextEncoder().encode("RIFF"), Uint8Array.of(4, 0, 0, 0), new TextEncoder().encode("WAVE"));
    expect(sniffKind(wav)).toBe("other");
  });

  it("a text file that merely starts with MZ is not an executable", () => {
    expect(sniffKind(new TextEncoder().encode("MZ Corp meeting notes, long enough to pass any length check........."))).toBe("other");
  });

  it("the PDF marker at offset 1,019 is accepted and at 1,020 rejected", async () => {
    expect(sniffKind(pdfAt(1019))).toBe("pdf");
    expect(sniffKind(pdfAt(1020))).toBe("other");
    expect((await validateAttachmentBytes("a.pdf", undefined, pdfAt(1019))).ok).toBe(true);
    const rejected = await validateAttachmentBytes("a.pdf", undefined, pdfAt(1020));
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.code).toBe("TypeMismatch");
  });

  it("a PDF marker at offset 0 and at offset 1 are both found", () => {
    expect(sniffKind(pdfAt(0))).toBe("pdf");
    expect(sniffKind(pdfAt(1))).toBe("pdf");
  });
});
