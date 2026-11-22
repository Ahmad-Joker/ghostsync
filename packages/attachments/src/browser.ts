/**
 * Browser entry: bounded file reading and safe downloads. Never opens, renders or
 * executes a file; the only effect of a download is a Blob URL on an anchor, revoked
 * after use.
 */
import { emptyMessage, tooLargeMessage, tooManyMessage, unsupportedTypeMessage } from "./format.js";
import { HashUnavailableError, sha256Hex } from "./hash.js";
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_DOCUMENT } from "./limits.js";
import { sanitizeFilename } from "./sanitize.js";
import { sniffKind } from "./sniff.js";
import { familyOfName, typeInfoForName } from "./types.js";
import { validateAttachmentBytes, type RejectionCode, type ValidationReason } from "./validate.js";

/** The parts of a `File` that preparation uses. */
export interface FileLike {
  readonly name: string;
  readonly size: number;
  readonly type?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface PreparedAttachment {
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly sha256: string;
  readonly bytes: Uint8Array;
}

export type PrepareFailureCode =
  | "TooLarge"
  | "TooMany"
  | "Empty"
  | "ReadFailed"
  | "HashUnavailable"
  | RejectionCode;

export type PrepareResult =
  | { readonly ok: true; readonly prepared: PreparedAttachment }
  | {
      readonly ok: false;
      readonly name: string;
      readonly code: PrepareFailureCode;
      readonly reason?: ValidationReason;
      readonly message: string;
    };

function failure(name: string, code: PrepareFailureCode, message: string, reason?: ValidationReason): PrepareResult {
  return reason === undefined ? { ok: false, name, code, message } : { ok: false, name, code, reason, message };
}

/** Validate and hash one file. The size is judged on `file.size` BEFORE the file is read. */
export async function prepareAttachment(file: FileLike): Promise<PrepareResult> {
  const name = sanitizeFilename(file.name);
  if (file.size > MAX_ATTACHMENT_BYTES) return failure(name, "TooLarge", tooLargeMessage(file.size));
  if (file.size === 0) return failure(name, "Empty", emptyMessage(name));
  if (typeInfoForName(name) === undefined) {
    return failure(name, "DisallowedType", unsupportedTypeMessage(name), "Extension");
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return failure(name, "ReadFailed", `${name}: this file could not be read.`);
  }
  if (bytes.length > MAX_ATTACHMENT_BYTES) return failure(name, "TooLarge", tooLargeMessage(bytes.length));
  if (bytes.length === 0) return failure(name, "Empty", emptyMessage(name));
  const verdict = await validateAttachmentBytes(name, file.type, bytes);
  if (!verdict.ok) return failure(name, verdict.code, verdict.message, verdict.reason);
  try {
    const sha256 = await sha256Hex(bytes);
    return { ok: true, prepared: { name, mime: verdict.mime, size: bytes.length, sha256, bytes } };
  } catch (error) {
    if (error instanceof HashUnavailableError) {
      return failure(name, "HashUnavailable", `${name}: this browser cannot compute the file's checksum.`);
    }
    throw error;
  }
}

/**
 * Prepare a selection in input order. `existingCount` is the number of live references
 * already on the document; files beyond the 20-reference limit are rejected `TooMany`
 * before they are read. A rejected file never blocks the accepted ones.
 */
export async function prepareAttachments(
  files: ReadonlyArray<FileLike>,
  existingCount: number,
): Promise<ReadonlyArray<PrepareResult>> {
  const results: PrepareResult[] = [];
  let accepted = 0;
  for (const file of files) {
    if (existingCount + accepted >= MAX_ATTACHMENTS_PER_DOCUMENT) {
      results.push(failure(sanitizeFilename(file.name), "TooMany", tooManyMessage()));
      continue;
    }
    const result = await prepareAttachment(file);
    if (result.ok) accepted++;
    results.push(result);
  }
  return results;
}

/** Type for a download, re-derived from the stored bytes. Never HTML-capable; octet-stream when unsure. */
export function downloadTypeFor(name: string, bytes: Uint8Array): string {
  const info = typeInfoForName(name);
  const family = familyOfName(name);
  if (info === undefined || family === undefined) return "application/octet-stream";
  const kind = sniffKind(bytes);
  switch (family) {
    case "png":
    case "jpeg":
    case "webp":
    case "pdf":
      return kind === family ? info.mime : "application/octet-stream";
    case "docx":
    case "xlsx":
    case "pptx":
      return kind === "zip" ? info.mime : "application/octet-stream";
    case "text":
    case "json":
      // Text is only ever offered as text/plain so a browser never treats it as markup.
      return kind === "other" ? "text/plain" : "application/octet-stream";
  }
}

export interface DownloadDeps {
  readonly urlApi: Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;
  readonly doc: Pick<Document, "createElement" | "body">;
  /** Runs `fn` after the browser had time to start the download. */
  readonly schedule: (fn: () => void) => void;
}

const defaultDeps = (): DownloadDeps => ({
  urlApi: URL,
  doc: document,
  schedule: (fn) => {
    window.setTimeout(fn, 1000);
  },
});

/** Download stored bytes through a Blob URL on an anchor; the URL is revoked once. */
export function downloadAttachment(bytes: Uint8Array, name: string, deps: DownloadDeps = defaultDeps()): void {
  const safeName = sanitizeFilename(name);
  const blob = new Blob([bytes as BlobPart], { type: downloadTypeFor(safeName, bytes) });
  const url = deps.urlApi.createObjectURL(blob);
  const a = deps.doc.createElement("a");
  a.href = url;
  a.download = safeName;
  a.hidden = true;
  deps.doc.body.append(a);
  a.click();
  a.remove();
  deps.schedule(() => deps.urlApi.revokeObjectURL(url));
}
