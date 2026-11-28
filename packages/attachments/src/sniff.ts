import { PDF_MARKER_MAX_OFFSET } from "./limits.js";
import type { AttachmentFamily } from "./types.js";

/** What the leading bytes look like. `other` means no known magic (plain text or unknown). */
export type SniffedKind = "png" | "jpeg" | "webp" | "pdf" | "zip" | "exe" | "other";

function startsWith(bytes: Uint8Array, magic: ReadonlyArray<number>, at = 0): boolean {
  if (bytes.length < at + magic.length) return false;
  for (let i = 0; i < magic.length; i++) {
    if (bytes[at + i] !== magic[i]) return false;
  }
  return true;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const ELF = [0x7f, 0x45, 0x4c, 0x46];
const MACHO: ReadonlyArray<ReadonlyArray<number>> = [
  [0xfe, 0xed, 0xfa, 0xce],
  [0xfe, 0xed, 0xfa, 0xcf],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe],
];

function isPortableExecutable(bytes: Uint8Array): boolean {
  if (!startsWith(bytes, [0x4d, 0x5a]) || bytes.length < 0x40) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pe = view.getUint32(0x3c, true);
  return pe <= bytes.length - 4 && startsWith(bytes, [0x50, 0x45, 0x00, 0x00], pe);
}

function hasPdfMarker(bytes: Uint8Array): boolean {
  const last = Math.min(PDF_MARKER_MAX_OFFSET, bytes.length - PDF.length);
  for (let at = 0; at <= last; at++) {
    if (startsWith(bytes, PDF, at)) return true;
  }
  return false;
}

/** Content sniffing by magic bytes only. Never reads past the first 1,024 bytes except for the PE header offset. */
export function sniffKind(bytes: Uint8Array): SniffedKind {
  if (startsWith(bytes, PNG)) return "png";
  if (startsWith(bytes, JPEG)) return "jpeg";
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return "webp";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) return "zip";
  if (startsWith(bytes, ELF) || MACHO.some((m) => startsWith(bytes, m)) || isPortableExecutable(bytes)) return "exe";
  if (hasPdfMarker(bytes)) return "pdf";
  return "other";
}

/** Whether sniffed content agrees with the family implied by a file name. */
export function kindMatchesFamily(kind: SniffedKind, family: AttachmentFamily): boolean {
  switch (family) {
    case "png":
    case "jpeg":
    case "webp":
    case "pdf":
      return kind === family;
    case "docx":
    case "xlsx":
    case "pptx":
      return kind === "zip";
    case "text":
    case "json":
      return kind === "other";
  }
}
