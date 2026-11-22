/**
 * Bounded OOXML (DOCX, XLSX, PPTX) inspection. Reads the ZIP end-of-central-directory
 * and central directory and, at most, the `[Content_Types].xml` entry. Nothing is
 * extracted and entry names are only ever inspected as strings, never used as paths.
 * Fails closed: a file whose content types cannot be inspected is never accepted.
 */
import {
  OIL_EOCD_SEARCH_WINDOW,
  OIL_MAX_CENTRAL_DIRECTORY_BYTES,
  OIL_MAX_CONTENT_TYPES_COMPRESSED,
  OIL_MAX_CONTENT_TYPES_INFLATED,
  OIL_MAX_ENTRIES,
  OIL_MAX_ENTRY_NAME_BYTES,
  OIL_MAX_XML_DEPTH,
} from "./limits.js";
import { inflateRaw } from "./platform.js";

export type OoxmlFamily = "docx" | "xlsx" | "pptx";

export type OoxmlReason =
  | "OoxmlStructure"
  | "OoxmlContentTypesMissing"
  | "OoxmlContentTypesMalformed"
  | "OoxmlContentTypesUnreadable"
  | "OoxmlContentTypesTooLarge";

export type OoxmlResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "TypeMismatch"; readonly reason: OoxmlReason }
  | { readonly ok: false; readonly code: "MacroContent"; readonly reason: "MacroPart" | "MacroContentType" };

const FAMILY_DIR: Record<OoxmlFamily, string> = { docx: "word/", xlsx: "xl/", pptx: "ppt/" };
const CONTENT_TYPES = "[Content_Types].xml";
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

interface Entry {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localOffset: number;
}

const fail = (reason: OoxmlReason): OoxmlResult => ({ ok: false, code: "TypeMismatch", reason });

function findEocd(bytes: Uint8Array, view: DataView): number {
  const lowest = Math.max(0, bytes.length - OIL_EOCD_SEARCH_WINDOW);
  for (let at = bytes.length - 22; at >= lowest; at--) {
    if (view.getUint32(at, true) !== SIG_EOCD) continue;
    const commentLength = view.getUint16(at + 20, true);
    if (at + 22 + commentLength === bytes.length) return at;
  }
  return -1;
}

function unsafeName(name: string): boolean {
  if (name.includes("\u0000")) return true;
  if (name.startsWith("/") || name.startsWith("\\") || /^[A-Za-z]:/.test(name)) return true;
  return name.split(/[\\/]/).some((segment) => segment === "..");
}

type CentralDirectory = { readonly ok: true; readonly entries: ReadonlyArray<Entry>; readonly cdOffset: number } | { readonly ok: false };

function readCentralDirectory(bytes: Uint8Array, view: DataView): CentralDirectory {
  const eocd = findEocd(bytes, view);
  if (eocd < 0) return { ok: false };
  if (eocd >= 20 && view.getUint32(eocd - 20, true) === SIG_ZIP64_LOCATOR) return { ok: false };
  const disk = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const countOnDisk = view.getUint16(eocd + 8, true);
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (disk !== 0 || cdDisk !== 0 || countOnDisk !== count) return { ok: false };
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return { ok: false };
  if (count === 0 || count > OIL_MAX_ENTRIES || cdSize > OIL_MAX_CENTRAL_DIRECTORY_BYTES) return { ok: false };
  if (cdOffset + cdSize > eocd) return { ok: false };
  const entries: Entry[] = [];
  const decoder = new TextDecoder("utf-8");
  let pos = cdOffset;
  const end = cdOffset + cdSize;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || view.getUint32(pos, true) !== SIG_CENTRAL) return { ok: false };
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    if ((flags & 1) !== 0) return { ok: false };
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      return { ok: false };
    }
    if (nameLength > OIL_MAX_ENTRY_NAME_BYTES || nameLength === 0) return { ok: false };
    const next = pos + 46 + nameLength + extraLength + commentLength;
    if (next > end) return { ok: false };
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLength));
    if (unsafeName(name)) return { ok: false };
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
    pos = next;
  }
  return { ok: true, entries, cdOffset };
}

function isMacroPart(name: string): boolean {
  const lower = name.toLowerCase();
  const last = lower.split(/[\\/]/).pop() ?? "";
  return last === "vbaproject.bin" || lower.startsWith("xl/macrosheets/");
}

/** Bounded, dependency-free tag scanner. Returns false for anything not well-formed. */
function wellFormedTypesXml(text: string): boolean {
  if (/<!doctype|<!entity/i.test(text)) return false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;
  const stack: string[] = [];
  let rootClosed = false;
  let sawRoot = false;
  const nameRe = /[A-Za-z_][\w.:-]*/y;
  while (i < n) {
    const lt = text.indexOf("<", i);
    const between = text.slice(i, lt === -1 ? n : lt);
    if (/[^\s]/.test(between) && (stack.length === 0 || between.includes(">"))) return false;
    if (lt === -1) break;
    i = lt;
    if (text.startsWith("<!--", i)) {
      const close = text.indexOf("-->", i + 4);
      if (close === -1) return false;
      i = close + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", i)) {
      if (stack.length === 0) return false;
      const close = text.indexOf("]]>", i + 9);
      if (close === -1) return false;
      i = close + 3;
      continue;
    }
    if (text.startsWith("<?", i)) {
      const close = text.indexOf("?>", i + 2);
      if (close === -1) return false;
      i = close + 2;
      continue;
    }
    if (rootClosed) return false;
    if (text.startsWith("</", i)) {
      nameRe.lastIndex = i + 2;
      const m = nameRe.exec(text);
      if (m === null) return false;
      let j = nameRe.lastIndex;
      while (j < n && /\s/.test(text.charAt(j))) j++;
      if (text.charAt(j) !== ">") return false;
      if (stack.pop() !== m[0]) return false;
      i = j + 1;
      if (stack.length === 0) rootClosed = true;
      continue;
    }
    nameRe.lastIndex = i + 1;
    const open = nameRe.exec(text);
    if (open === null) return false;
    const tag = open[0];
    if (!sawRoot) {
      if (tag !== "Types") return false;
      sawRoot = true;
    } else if (stack.length === 0) {
      return false;
    }
    let j = nameRe.lastIndex;
    let selfClosing = false;
    for (;;) {
      while (j < n && /\s/.test(text.charAt(j))) j++;
      const c = text.charAt(j);
      if (c === ">") {
        j++;
        break;
      }
      if (c === "/" && text.charAt(j + 1) === ">") {
        selfClosing = true;
        j += 2;
        break;
      }
      nameRe.lastIndex = j;
      const attr = nameRe.exec(text);
      if (attr === null) return false;
      j = nameRe.lastIndex;
      while (j < n && /\s/.test(text.charAt(j))) j++;
      if (text.charAt(j) !== "=") return false;
      j++;
      while (j < n && /\s/.test(text.charAt(j))) j++;
      const quote = text.charAt(j);
      if (quote !== '"' && quote !== "'") return false;
      const close = text.indexOf(quote, j + 1);
      if (close === -1 || text.slice(j + 1, close).includes("<")) return false;
      j = close + 1;
    }
    i = j;
    if (!selfClosing) {
      stack.push(tag);
      if (stack.length > OIL_MAX_XML_DEPTH) return false;
    } else if (stack.length === 0) {
      rootClosed = true;
    }
  }
  return sawRoot && rootClosed && stack.length === 0;
}

async function readContentTypes(
  bytes: Uint8Array,
  view: DataView,
  entry: Entry,
  cdOffset: number,
): Promise<{ ok: true; text: string } | { ok: false; reason: OoxmlReason }> {
  if (entry.method !== 0 && entry.method !== 8) return { ok: false, reason: "OoxmlContentTypesUnreadable" };
  if (entry.compressedSize > OIL_MAX_CONTENT_TYPES_COMPRESSED || entry.uncompressedSize > OIL_MAX_CONTENT_TYPES_INFLATED) {
    return { ok: false, reason: "OoxmlContentTypesTooLarge" };
  }
  const lho = entry.localOffset;
  if (lho + 30 > cdOffset || view.getUint32(lho, true) !== SIG_LOCAL) {
    return { ok: false, reason: "OoxmlContentTypesUnreadable" };
  }
  const start = lho + 30 + view.getUint16(lho + 26, true) + view.getUint16(lho + 28, true);
  const end = start + entry.compressedSize;
  if (end > cdOffset) return { ok: false, reason: "OoxmlContentTypesUnreadable" };
  const data = bytes.subarray(start, end);
  let raw: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.uncompressedSize) return { ok: false, reason: "OoxmlContentTypesUnreadable" };
    raw = data;
  } else {
    const inflated = await inflateRaw(data, OIL_MAX_CONTENT_TYPES_INFLATED);
    if (!inflated.ok) {
      return { ok: false, reason: inflated.reason === "toolarge" ? "OoxmlContentTypesTooLarge" : "OoxmlContentTypesUnreadable" };
    }
    if (inflated.bytes.length !== entry.uncompressedSize) return { ok: false, reason: "OoxmlContentTypesUnreadable" };
    raw = inflated.bytes;
  }
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw) };
  } catch {
    return { ok: false, reason: "OoxmlContentTypesMalformed" };
  }
}

/** Inspect an OOXML container for the family implied by the file name. */
export async function inspectOoxml(bytes: Uint8Array, family: OoxmlFamily): Promise<OoxmlResult> {
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    return fail("OoxmlStructure");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const cd = readCentralDirectory(bytes, view);
  if (!cd.ok) return fail("OoxmlStructure");
  if (cd.entries.some((e) => isMacroPart(e.name))) return { ok: false, code: "MacroContent", reason: "MacroPart" };
  const dir = FAMILY_DIR[family];
  if (!cd.entries.some((e) => e.name.startsWith(dir) && e.name.length > dir.length)) return fail("OoxmlStructure");
  const contentTypes = cd.entries.find((e) => e.name === CONTENT_TYPES);
  if (contentTypes === undefined) return fail("OoxmlContentTypesMissing");
  const read = await readContentTypes(bytes, view, contentTypes, cd.cdOffset);
  if (!read.ok) return fail(read.reason);
  if (read.text.includes("macroEnabled") || read.text.includes("application/vnd.ms-office.vbaProject")) {
    return { ok: false, code: "MacroContent", reason: "MacroContentType" };
  }
  if (!wellFormedTypesXml(read.text)) return fail("OoxmlContentTypesMalformed");
  return { ok: true };
}
