import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectOoxml, macroMessage, officeStructureMessage, validateAttachmentBytes } from "../src/index.js";
import type { OoxmlResult } from "../src/index.js";
import {
  concat,
  contentTypesXml,
  docxBytes,
  pptxBytes,
  xlsxBytes,
  zipBytes,
  type ZipEntry,
} from "../src/testing/index.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const enc = (s: string) => new TextEncoder().encode(s);

async function inspect(bytes: Uint8Array, family: "docx" | "xlsx" | "pptx" = "docx"): Promise<OoxmlResult> {
  return inspectOoxml(bytes, family);
}

function expectFail(result: OoxmlResult, code: string, reason: string): void {
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.code).toBe(code);
    expect(result.reason).toBe(reason);
  }
}

/** XML padded with a comment so the whole text is exactly `length` bytes. */
function xmlOfLength(length: number): string {
  const head = contentTypesXml();
  const comment = (n: number) => `<!--${"p".repeat(n - 7)}-->`;
  const pad = length - head.length;
  if (pad === 0) return head;
  if (pad < 7) throw new RangeError("cannot pad");
  return head.replace("</Types>", `${comment(pad)}</Types>`);
}

/** A DOCX whose central directory is exactly `target` bytes long. */
function docxWithCentralDirectory(target: number): Uint8Array {
  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: contentTypesXml() },
    { name: "word/document.xml", data: "<root/>" },
  ];
  let used = 2 * 46 + "[Content_Types].xml".length + "word/document.xml".length;
  let i = 0;
  const filler = (nameLength: number): ZipEntry => {
    const stem = `word/f${i++}-`;
    return { name: stem + "a".repeat(nameLength - stem.length), data: "x" };
  };
  while (target - used > 306) {
    const remaining = target - used;
    if (remaining - 306 >= 47) {
      entries.push(filler(260));
      used += 306;
    } else {
      const size = remaining - 47;
      entries.push(filler(size - 46));
      used += size;
    }
  }
  if (target - used > 0) entries.push({ name: "z".repeat(target - used - 46), data: "x" });
  return zipBytes(entries);
}

describe("OOXML structure and the Office inspection limits (AC-ATT-001-4)", () => {
  it("accepts minimal DOCX, XLSX and PPTX, stored or deflated content types", async () => {
    expect((await inspect(docxBytes())).ok).toBe(true);
    expect((await inspect(xlsxBytes(), "xlsx")).ok).toBe(true);
    expect((await inspect(pptxBytes(), "pptx")).ok).toBe(true);
    expect((await inspect(docxBytes({ deflateContentTypes: true }))).ok).toBe(true);
  });

  it("requires the ZIP signature", async () => {
    expectFail(await inspect(enc("not a zip at all, long enough to hold an eocd record")), "TypeMismatch", "OoxmlStructure");
  });

  it("a truncated end-of-central-directory record is a structure failure", async () => {
    const bytes = docxBytes();
    expectFail(await inspect(bytes.subarray(0, bytes.length - 5)), "TypeMismatch", "OoxmlStructure");
  });

  it("2,000 central entries are accepted and 2,001 rejected", async () => {
    const fill = (n: number): ZipEntry[] => [
      { name: "[Content_Types].xml", data: contentTypesXml() },
      { name: "word/document.xml", data: "<root/>" },
      ...Array.from({ length: n - 2 }, (_, i) => ({ name: `word/p${i}.xml`, data: "x" })),
    ];
    expect((await inspect(zipBytes(fill(2000)))).ok).toBe(true);
    expectFail(await inspect(zipBytes(fill(2001))), "TypeMismatch", "OoxmlStructure");
  });

  it("a central directory of 262,144 bytes is accepted and 262,145 rejected", async () => {
    expect((await inspect(docxWithCentralDirectory(262_144))).ok).toBe(true);
    expectFail(await inspect(docxWithCentralDirectory(262_145)), "TypeMismatch", "OoxmlStructure");
  });

  it("an entry name of 260 bytes is accepted and 261 rejected", async () => {
    const named = (length: number) =>
      zipBytes([
        { name: "[Content_Types].xml", data: contentTypesXml() },
        { name: "word/document.xml", data: "<root/>" },
        { name: `word/${"n".repeat(length - 5)}`, data: "x" },
      ]);
    expect((await inspect(named(260))).ok).toBe(true);
    expectFail(await inspect(named(261)), "TypeMismatch", "OoxmlStructure");
  });

  it("rejects ZIP64, encrypted entries and unsafe entry names", async () => {
    const base: ZipEntry[] = [
      { name: "[Content_Types].xml", data: contentTypesXml() },
      { name: "word/document.xml", data: "<root/>" },
    ];
    expectFail(await inspect(zipBytes(base, { zip64Locator: true })), "TypeMismatch", "OoxmlStructure");
    expectFail(await inspect(zipBytes([{ ...base[0]!, flags: 1 }, base[1]!])), "TypeMismatch", "OoxmlStructure");
    for (const bad of ["../evil.xml", "word/../../evil.xml", "/abs.xml", "\\abs.xml", "C:\\x.xml", "word/a\u0000b.xml"]) {
      expectFail(await inspect(zipBytes([...base, { name: bad, data: "x" }])), "TypeMismatch", "OoxmlStructure");
    }
  });

  it("an entry count that disagrees with the directory is a structure failure", async () => {
    const bytes = zipBytes(
      [
        { name: "[Content_Types].xml", data: contentTypesXml() },
        { name: "word/document.xml", data: "<root/>" },
      ],
      { declaredEntryCount: 5 },
    );
    expectFail(await inspect(bytes), "TypeMismatch", "OoxmlStructure");
  });

  it("requires a part under the family directory; a docx with xl/ parts is a TypeMismatch", async () => {
    expectFail(await inspect(xlsxBytes(), "docx"), "TypeMismatch", "OoxmlStructure");
    expectFail(await inspect(docxBytes(), "xlsx"), "TypeMismatch", "OoxmlStructure");
    const empty = zipBytes([{ name: "[Content_Types].xml", data: contentTypesXml() }]);
    expectFail(await inspect(empty), "TypeMismatch", "OoxmlStructure");
  });

  it("never extracts: the reader accepts a file whose other entries are unreadable garbage", async () => {
    const bytes = docxBytes({ extraEntries: [{ name: "word/media/x.bin", data: "x", method: "deflate", rawPayload: Uint8Array.of(1, 2, 3) }] });
    expect((await inspect(bytes)).ok).toBe(true);
  });

  it("messages name the file and say what happened", async () => {
    const result = await validateAttachmentBytes("a.docx", undefined, xlsxBytes());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe(officeStructureMessage("a.docx"));
  });
});

describe("[Content_Types].xml fails closed (AC-ATT-001-8)", () => {
  it("missing", async () => {
    expectFail(await inspect(docxBytes({ omitContentTypes: true })), "TypeMismatch", "OoxmlContentTypesMissing");
  });

  it.each([
    ["unbalanced tags", `<Types><Default Extension="xml"></Types>`],
    ["a root other than Types", `<Other><Default/></Other>`],
    ["a DOCTYPE", `<!DOCTYPE Types><Types/>`],
    ["an ENTITY declaration", `<!ENTITY x "y"><Types/>`],
    ["text before the root", `hello<Types/>`],
    ["two roots", `<Types/><Types/>`],
    ["an unquoted attribute", `<Types a=b/>`],
    ["an empty document", ``],
  ])("malformed: %s", async (_label, xml) => {
    expectFail(await inspect(docxBytes({ contentTypes: xml })), "TypeMismatch", "OoxmlContentTypesMalformed");
  });

  it("not UTF-8", async () => {
    const bytes = zipBytes([
      { name: "[Content_Types].xml", data: Uint8Array.of(0xff, 0xfe, 0xfd) },
      { name: "word/document.xml", data: "<root/>" },
    ]);
    expectFail(await inspect(bytes), "TypeMismatch", "OoxmlContentTypesMalformed");
  });

  it("XML nesting depth 32 is accepted and 33 rejected", async () => {
    const nested = (depth: number) => `<Types>${"<a>".repeat(depth - 1)}${"</a>".repeat(depth - 1)}</Types>`;
    expect((await inspect(docxBytes({ contentTypes: nested(32) }))).ok).toBe(true);
    expectFail(await inspect(docxBytes({ contentTypes: nested(33) })), "TypeMismatch", "OoxmlContentTypesMalformed");
  });

  it("well-formed content types with a comment, a processing instruction and CDATA are accepted", async () => {
    const xml = `<?xml version="1.0"?><!-- c --><Types a="1" b='2'><a><![CDATA[x < y]]></a><b/></Types><!-- tail -->`;
    expect((await inspect(docxBytes({ contentTypes: xml }))).ok).toBe(true);
  });

  it("unreadable: unknown compression method, corrupt deflate data, wrong inflated size", async () => {
    const withEntry = (entry: Partial<ZipEntry>): Uint8Array =>
      zipBytes([
        { name: "[Content_Types].xml", data: contentTypesXml(), ...entry },
        { name: "word/document.xml", data: "<root/>" },
      ]);
    expectFail(await inspect(withEntry({ methodNumber: 99 })), "TypeMismatch", "OoxmlContentTypesUnreadable");
    expectFail(await inspect(withEntry({ method: "deflate", rawPayload: Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0xff) })), "TypeMismatch", "OoxmlContentTypesUnreadable");
    expectFail(await inspect(withEntry({ method: "deflate", declaredUncompressedSize: 10 })), "TypeMismatch", "OoxmlContentTypesUnreadable");
  });

  it("DecompressionStream unavailable: a deflated entry is unreadable, a stored entry still works", async () => {
    vi.stubGlobal("DecompressionStream", undefined);
    expectFail(await inspect(docxBytes({ deflateContentTypes: true })), "TypeMismatch", "OoxmlContentTypesUnreadable");
    expect((await inspect(docxBytes())).ok).toBe(true);
  });

  it("compressed size 65,536 is accepted and 65,537 rejected; inflated 262,144 accepted and 262,145 rejected", async () => {
    const stored = (length: number) => docxBytes({ contentTypes: xmlOfLength(length) });
    expect((await inspect(stored(65_536))).ok).toBe(true);
    expectFail(await inspect(stored(65_537)), "TypeMismatch", "OoxmlContentTypesTooLarge");
    const deflated = (length: number) => docxBytes({ contentTypes: xmlOfLength(length), deflateContentTypes: true });
    expect((await inspect(deflated(262_144))).ok).toBe(true);
    expectFail(await inspect(deflated(262_145)), "TypeMismatch", "OoxmlContentTypesTooLarge");
  });

  it("a deflate stream that inflates beyond the cap is cut off and rejected as too large", async () => {
    const bytes = docxBytes({
      contentTypes: xmlOfLength(400_000),
      deflateContentTypes: true,
      extraEntries: [],
    });
    // Declared size lies (small); the real inflated output exceeds the hard cap.
    const lying = zipBytes([
      { name: "[Content_Types].xml", data: xmlOfLength(400_000), method: "deflate", declaredUncompressedSize: 1000 },
      { name: "word/document.xml", data: "<root/>" },
    ]);
    expectFail(await inspect(lying), "TypeMismatch", "OoxmlContentTypesTooLarge");
    expect(bytes.length).toBeGreaterThan(0);
  });
});

describe("macro-enabled content is rejected (AC-ATT-001-9)", () => {
  it.each(["word/vbaProject.bin", "xl/vbaProject.bin", "VBAPROJECT.BIN", "deep/er/vbaProject.bin"])("an entry named %s is MacroPart", async (name) => {
    expectFail(await inspect(docxBytes({ extraEntries: [{ name, data: "x" }] })), "MacroContent", "MacroPart");
  });

  it("an entry under xl/macrosheets/ is MacroPart", async () => {
    expectFail(await inspect(xlsxBytes({ extraEntries: [{ name: "xl/macrosheets/sheet1.xml", data: "x" }] }), "xlsx"), "MacroContent", "MacroPart");
  });

  it("content types naming macroEnabled or the vbaProject type are MacroContentType", async () => {
    const macro = contentTypesXml('<Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>');
    expectFail(await inspect(docxBytes({ contentTypes: macro })), "MacroContent", "MacroContentType");
    const vba = contentTypesXml('<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>');
    expectFail(await inspect(docxBytes({ contentTypes: vba })), "MacroContent", "MacroContentType");
  });

  it("macro content is rejected even when the XML is otherwise unreadable", async () => {
    expectFail(await inspect(docxBytes({ contentTypes: "<Types><macroEnabled" })), "MacroContent", "MacroContentType");
    expectFail(await inspect(docxBytes({ omitContentTypes: true, extraEntries: [{ name: "word/vbaProject.bin", data: "x" }] })), "MacroContent", "MacroPart");
  });

  it("the validator reports MacroContent with the fixed message", async () => {
    const result = await validateAttachmentBytes("macro.docx", undefined, docxBytes({ extraEntries: [{ name: "word/vbaProject.bin", data: "x" }] }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("MacroContent");
      expect(result.reason).toBe("MacroPart");
      expect(result.message).toBe(macroMessage("macro.docx"));
    }
  });

  it("trailing bytes after the archive never make an invalid file valid", async () => {
    expectFail(await inspect(concat(docxBytes(), Uint8Array.of(1, 2, 3))), "TypeMismatch", "OoxmlStructure");
  });
});
