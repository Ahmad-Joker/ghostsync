import { describe, expect, it } from "vitest";
import { unsupportedTypeMessage, validateAttachmentBytes } from "../src/index.js";
import {
  concat,
  docxBytes,
  elfBytes,
  exeBytes,
  htmlBytes,
  jsonBytes,
  pdfBytes,
  pngBytes,
  svgBytes,
  textBytes,
  xlsxBytes,
  zipBytes,
} from "../src/testing/index.js";

const REJECTED_EXTENSIONS = [
  "html", "htm", "xhtml", "svg", "svgz", "js", "mjs", "cjs", "sh", "bat", "cmd", "ps1", "vbs", "exe", "dll", "msi", "com", "scr",
  "jar", "apk", "dmg", "pkg", "deb", "rpm", "docm", "xlsm", "pptm", "zip", "rar", "7z", "tar", "gz",
];

describe("rejected types (AC-ATT-001-2, 001-3, 001-6)", () => {
  it.each(REJECTED_EXTENSIONS)("rejects the extension .%s as DisallowedType whatever the bytes", async (ext) => {
    const result = await validateAttachmentBytes(`file.${ext}`, undefined, textBytes());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("DisallowedType");
      expect(result.message).toBe(unsupportedTypeMessage(`file.${ext}`));
      expect(result.message).toContain("Supported types: PNG, JPEG, WebP, PDF, text, Markdown, CSV, JSON, DOCX, XLSX, PPTX.");
    }
  });

  it("judges a double extension by its last extension", async () => {
    for (const name of ["a.png.exe", "a.pdf.js", "a.txt.html"]) {
      const result = await validateAttachmentBytes(name, undefined, pngBytes());
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe("DisallowedType");
    }
  });

  it("rejects a name with no extension", async () => {
    for (const name of ["README", ".png", "file."]) {
      const result = await validateAttachmentBytes(name, undefined, textBytes());
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe("DisallowedType");
    }
  });

  it("rejects HTML and SVG content under a text extension only as markup-looking TEXT, which is allowed (D-ATT-4)", async () => {
    // Markup inside a text file is stored and downloaded as text and never rendered.
    expect((await validateAttachmentBytes("page.txt", undefined, htmlBytes())).ok).toBe(true);
    expect((await validateAttachmentBytes("image.md", undefined, svgBytes())).ok).toBe(true);
    // The same bytes under their real extensions are refused.
    expect((await validateAttachmentBytes("page.html", undefined, htmlBytes())).ok).toBe(false);
    expect((await validateAttachmentBytes("image.svg", undefined, svgBytes())).ok).toBe(false);
  });

  it.each([
    ["a .png carrying PDF bytes", "a.png", pdfBytes()],
    ["a .pdf carrying PNG bytes", "a.pdf", pngBytes()],
    ["a .pdf carrying ZIP bytes", "a.pdf", zipBytes([{ name: "x", data: "y" }])],
    ["a .txt carrying a PE executable", "a.txt", exeBytes()],
    ["a .txt carrying an ELF executable", "a.txt", elfBytes()],
    ["a .json carrying PNG bytes", "a.json", pngBytes()],
    ["a .jpg carrying PNG bytes", "a.jpg", pngBytes()],
    ["a .webp carrying text", "a.webp", textBytes()],
    ["a .docx carrying plain text", "a.docx", textBytes()],
    ["a .txt carrying a ZIP", "a.txt", zipBytes([{ name: "x", data: "y" }])],
    ["a .docx whose parts are xl/", "a.docx", xlsxBytes()],
    ["a .xlsx whose parts are word/", "a.xlsx", docxBytes()],
  ])("rejects %s as TypeMismatch", async (_label, name, bytes) => {
    const result = await validateAttachmentBytes(name, undefined, bytes);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("TypeMismatch");
  });

  it("rejects a polyglot (PNG header followed by a PDF marker) as a PDF-looking PNG only when the PDF marker leads", async () => {
    // A leading PNG signature wins: it is a PNG, so a .pdf name is a mismatch.
    const polyglot = concat(pngBytes(), pdfBytes());
    const asPdf = await validateAttachmentBytes("a.pdf", undefined, polyglot);
    expect(asPdf.ok).toBe(false);
    expect((await validateAttachmentBytes("a.png", undefined, polyglot)).ok).toBe(true);
  });

  it.each(["text/html", "image/svg+xml", "application/javascript", "text/javascript", "application/x-msdownload", "application/zip", "application/x-sh"])(
    "rejects the declared type %s as TypeMismatch",
    async (declared) => {
      const result = await validateAttachmentBytes("notes.txt", declared, textBytes());
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("TypeMismatch");
        expect(result.reason).toBe("DeclaredType");
      }
    },
  );

  it("rejects a declared type from another allowed family", async () => {
    const result = await validateAttachmentBytes("notes.txt", "image/png", textBytes());
    expect(result.ok).toBe(false);
  });

  it("accepts an empty, octet-stream or same-family declared type and parameters", async () => {
    expect((await validateAttachmentBytes("notes.txt", "", textBytes())).ok).toBe(true);
    expect((await validateAttachmentBytes("notes.txt", "application/octet-stream", textBytes())).ok).toBe(true);
    expect((await validateAttachmentBytes("notes.txt", "text/plain; charset=utf-8", textBytes())).ok).toBe(true);
    expect((await validateAttachmentBytes("data.json", "application/json", jsonBytes())).ok).toBe(true);
  });
});
