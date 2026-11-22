/** Allow-list of attachment types (v1) and helpers that derive facts from a file name. */
export type AttachmentFamily = "png" | "jpeg" | "webp" | "pdf" | "text" | "json" | "docx" | "xlsx" | "pptx";

export interface TypeInfo {
  readonly ext: string;
  readonly mime: string;
  readonly family: AttachmentFamily;
  readonly label: string;
}

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const TABLE: ReadonlyArray<TypeInfo> = [
  { ext: "png", mime: "image/png", family: "png", label: "PNG image" },
  { ext: "jpg", mime: "image/jpeg", family: "jpeg", label: "JPEG image" },
  { ext: "jpeg", mime: "image/jpeg", family: "jpeg", label: "JPEG image" },
  { ext: "webp", mime: "image/webp", family: "webp", label: "WebP image" },
  { ext: "pdf", mime: "application/pdf", family: "pdf", label: "PDF document" },
  { ext: "txt", mime: "text/plain", family: "text", label: "Plain text" },
  { ext: "md", mime: "text/markdown", family: "text", label: "Markdown" },
  { ext: "markdown", mime: "text/markdown", family: "text", label: "Markdown" },
  { ext: "csv", mime: "text/csv", family: "text", label: "CSV" },
  { ext: "json", mime: "application/json", family: "json", label: "JSON" },
  { ext: "docx", mime: DOCX, family: "docx", label: "Word document (DOCX)" },
  { ext: "xlsx", mime: XLSX, family: "xlsx", label: "Excel workbook (XLSX)" },
  { ext: "pptx", mime: PPTX, family: "pptx", label: "PowerPoint deck (PPTX)" },
];

const BY_EXT: ReadonlyMap<string, TypeInfo> = new Map(TABLE.map((t) => [t.ext, t]));

/** Every allowed canonical MIME type. */
export const ALLOWED_MIMES: ReadonlySet<string> = new Set(TABLE.map((t) => t.mime));

/** Every allowed extension. */
export const ALLOWED_EXTENSIONS: ReadonlyArray<string> = TABLE.map((t) => t.ext);

export const SUPPORTED_TYPES_TEXT = "PNG, JPEG, WebP, PDF, text, Markdown, CSV, JSON, DOCX, XLSX, PPTX";

/** Declared (browser-reported) MIME types that are refused outright. */
export const DENIED_DECLARED_MIMES: ReadonlySet<string> = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "application/javascript",
  "text/javascript",
  "application/x-msdownload",
  "application/zip",
  "application/x-sh",
]);

/** Lowercase text after the last dot; empty when there is no extension (a leading dot alone is not one). */
export function extensionOf(name: string): string {
  const idx = name.lastIndexOf(".");
  if (idx <= 0 || idx === name.length - 1) return "";
  return name.slice(idx + 1).toLowerCase();
}

export function typeInfoForName(name: string): TypeInfo | undefined {
  return BY_EXT.get(extensionOf(name));
}

/** Canonical MIME type of a name's extension, or undefined when the extension is not allowed. */
export function canonicalMimeOf(name: string): string | undefined {
  return typeInfoForName(name)?.mime;
}

export function familyOfName(name: string): AttachmentFamily | undefined {
  return typeInfoForName(name)?.family;
}

export function familyOfMime(mime: string): AttachmentFamily | undefined {
  for (const t of TABLE) {
    if (t.mime === mime) return t.family;
  }
  return undefined;
}

/** Type label derived from the NAME's extension (never from a stored MIME). */
export function typeLabelOfName(name: string): string {
  return typeInfoForName(name)?.label ?? "Unknown type";
}

/** True when `mime` is allow-listed and belongs to the same family as the name's extension. */
export function sameFamilyMime(name: string, mime: string): boolean {
  const nameFamily = familyOfName(name);
  return nameFamily !== undefined && familyOfMime(mime) === nameFamily;
}
