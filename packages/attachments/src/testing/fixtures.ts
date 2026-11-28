/**
 * Deterministic fixture builders for tests (unit and Playwright). Valid MINIMAL files of
 * every allowed type, a ZIP builder for OOXML cases, and spoof builders. Imported by
 * tests only; app sources never import this entry, so no fixture reaches a build.
 */
import { deflateRawSync } from "node:zlib";

const enc = new TextEncoder();

export function concat(...parts: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Deterministic non-zero filler of exactly `n` bytes (a function of `seed`). */
export function bytesOfSize(n: number, seed = 1): Uint8Array {
  const out = new Uint8Array(n);
  let x = (seed >>> 0) || 1;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = 0x20 + (x >>> 24) % 0x5f;
  }
  return out;
}

/** Pad (with a deterministic filler) or fail if the base is already longer than `size`. */
export function padTo(base: Uint8Array, size: number, seed = 7): Uint8Array {
  if (base.length > size) throw new RangeError("fixture base is larger than the requested size");
  return concat(base, bytesOfSize(size - base.length, seed));
}

export function pngBytes(): Uint8Array {
  return Uint8Array.of(
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00,
    0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  );
}

export function jpegBytes(): Uint8Array {
  return Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9);
}

export function webpBytes(): Uint8Array {
  const body = concat(enc.encode("WEBP"), enc.encode("VP8 "), Uint8Array.of(0x0a, 0, 0, 0), bytesOfSize(10, 3));
  const out = concat(enc.encode("RIFF"), Uint8Array.of(body.length, 0, 0, 0), body);
  return out;
}

export function pdfBytes(): Uint8Array {
  return enc.encode("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
}

export function textBytes(text = "Plain notes from the field.\n"): Uint8Array {
  return enc.encode(text);
}
export function markdownBytes(): Uint8Array {
  return enc.encode("# Notes\n\n- one\n- two\n");
}
export function csvBytes(): Uint8Array {
  return enc.encode("name,count\nladder,2\nrope,1\n");
}
export function jsonBytes(): Uint8Array {
  return enc.encode('{"ok":true,"items":[1,2,3]}\n');
}

// ---- ZIP builder (stored or deflate entries, real CRC-32) ---------------------------------

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  readonly name: string;
  readonly data: Uint8Array | string;
  /** Default `stored`. */
  readonly method?: "stored" | "deflate";
  /** General-purpose flag bits (bit 0 = encrypted). */
  readonly flags?: number;
  /** Override the central directory compressed size (for corrupt-size cases). */
  readonly declaredCompressedSize?: number;
  /** Override the central directory uncompressed size. */
  readonly declaredUncompressedSize?: number;
  /** Write this raw (already compressed) payload instead of compressing `data`. */
  readonly rawPayload?: Uint8Array;
  /** Compression method number written to the headers (overrides `method`). */
  readonly methodNumber?: number;
}

export interface ZipOptions {
  readonly comment?: string;
  /** Write a ZIP64 end-of-central-directory locator before the EOCD. */
  readonly zip64Locator?: boolean;
  /** Override the entry count in the EOCD. */
  readonly declaredEntryCount?: number;
  /** Override the central directory size in the EOCD. */
  readonly declaredCentralDirectorySize?: number;
}

function u16(n: number): Uint8Array {
  return Uint8Array.of(n & 0xff, (n >>> 8) & 0xff);
}
function u32(n: number): Uint8Array {
  return Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
}

export function zipBytes(entries: ReadonlyArray<ZipEntry>, options: ZipOptions = {}): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const data = typeof entry.data === "string" ? enc.encode(entry.data) : entry.data;
    const name = enc.encode(entry.name);
    const deflate = entry.method === "deflate";
    const payload = entry.rawPayload ?? (deflate ? new Uint8Array(deflateRawSync(data)) : data);
    const method = entry.methodNumber ?? (deflate ? 8 : 0);
    const flags = entry.flags ?? 0;
    const crc = crc32(data);
    const compressedSize = entry.declaredCompressedSize ?? payload.length;
    const uncompressedSize = entry.declaredUncompressedSize ?? data.length;
    const local = concat(
      u32(0x04034b50), u16(20), u16(flags), u16(method), u16(0), u16(0x21), u32(crc), u32(payload.length), u32(data.length),
      u16(name.length), u16(0), name, payload,
    );
    const central = concat(
      u32(0x02014b50), u16(20), u16(20), u16(flags), u16(method), u16(0), u16(0x21), u32(crc), u32(compressedSize), u32(uncompressedSize),
      u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name,
    );
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const cd = concat(...centrals);
  const comment = enc.encode(options.comment ?? "");
  const locator = options.zip64Locator === true ? concat(u32(0x07064b50), u32(0), u32(0), u32(0), u32(0)) : new Uint8Array(0);
  const eocd = concat(
    u32(0x06054b50), u16(0), u16(0), u16(options.declaredEntryCount ?? entries.length), u16(options.declaredEntryCount ?? entries.length),
    u32(options.declaredCentralDirectorySize ?? cd.length), u32(offset), u16(comment.length), comment,
  );
  return concat(...locals, cd, locator, eocd);
}

// ---- OOXML fixtures --------------------------------------------------------------------------

const CT_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export function contentTypesXml(extra = ""): string {
  return `${CT_HEAD}<Types><Default Extension="xml" ContentType="application/xml"/>${extra}</Types>`;
}

export interface OoxmlOptions {
  /** Replace the `[Content_Types].xml` text. */
  readonly contentTypes?: string;
  /** Extra entries (for example `word/vbaProject.bin`). */
  readonly extraEntries?: ReadonlyArray<ZipEntry>;
  /** Omit the `[Content_Types].xml` entry. */
  readonly omitContentTypes?: boolean;
  /** Store `[Content_Types].xml` deflated. */
  readonly deflateContentTypes?: boolean;
  readonly zip?: ZipOptions;
}

function ooxml(dir: string, part: string, options: OoxmlOptions): Uint8Array {
  const entries: ZipEntry[] = [];
  if (options.omitContentTypes !== true) {
    entries.push({
      name: "[Content_Types].xml",
      data: options.contentTypes ?? contentTypesXml(),
      method: options.deflateContentTypes === true ? "deflate" : "stored",
    });
  }
  entries.push({ name: `${dir}${part}`, data: "<root/>" });
  entries.push(...(options.extraEntries ?? []));
  return zipBytes(entries, options.zip);
}

export function docxBytes(options: OoxmlOptions = {}): Uint8Array {
  return ooxml("word/", "document.xml", options);
}
export function xlsxBytes(options: OoxmlOptions = {}): Uint8Array {
  return ooxml("xl/", "workbook.xml", options);
}
export function pptxBytes(options: OoxmlOptions = {}): Uint8Array {
  return ooxml("ppt/", "presentation.xml", options);
}

// ---- spoof and rejected-content builders ---------------------------------------------------

/** A minimal PE file header ("MZ" ... "PE\0\0"). */
export function exeBytes(): Uint8Array {
  const out = new Uint8Array(0x80);
  out[0] = 0x4d;
  out[1] = 0x5a;
  out[0x3c] = 0x40;
  out.set([0x50, 0x45, 0, 0], 0x40);
  return out;
}

export function elfBytes(): Uint8Array {
  return Uint8Array.of(0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0);
}

export function htmlBytes(): Uint8Array {
  return enc.encode("<!doctype html><html><body><script>alert(1)</script></body></html>");
}

export function svgBytes(): Uint8Array {
  return enc.encode('<svg><script>alert(1)</script></svg>');
}

/** A catalogue of one valid minimal file per allowed extension. */
export function validFixtures(): ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }> {
  return [
    { name: "photo.png", bytes: pngBytes() },
    { name: "photo.jpg", bytes: jpegBytes() },
    { name: "photo.jpeg", bytes: jpegBytes() },
    { name: "photo.webp", bytes: webpBytes() },
    { name: "report.pdf", bytes: pdfBytes() },
    { name: "notes.txt", bytes: textBytes() },
    { name: "notes.md", bytes: markdownBytes() },
    { name: "notes.markdown", bytes: markdownBytes() },
    { name: "table.csv", bytes: csvBytes() },
    { name: "data.json", bytes: jsonBytes() },
    { name: "letter.docx", bytes: docxBytes() },
    { name: "sheet.xlsx", bytes: xlsxBytes() },
    { name: "deck.pptx", bytes: pptxBytes() },
  ];
}
