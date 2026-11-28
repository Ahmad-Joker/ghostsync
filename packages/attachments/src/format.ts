import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_DOCUMENT, MAX_CAPSULE_ATTACHMENT_BYTES } from "./limits.js";
import { SUPPORTED_TYPES_TEXT } from "./types.js";

const KIB = 1024;
const MIB = 1024 * 1024;

/** "MB" in all copy means 1,048,576 bytes (MiB); "KB" means 1,024 bytes. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 bytes";
  if (bytes < KIB) return `${Math.floor(bytes)} bytes`;
  const kb = bytes / KIB;
  if (bytes < MIB && kb.toFixed(1) !== "1024.0") return `${kb.toFixed(1)} KB`;
  return `${(bytes / MIB).toFixed(1)} MB`;
}

export const SIZE_UNIT_NOTE = "1 MB means 1,048,576 bytes.";

export function tooLargeMessage(size: number): string {
  return `This file is ${formatBytes(size)}; the limit is ${MAX_ATTACHMENT_BYTES / MIB} MB.`;
}

export function emptyMessage(name: string): string {
  return `${name}: this file is empty, so it was not added.`;
}

export function tooManyMessage(): string {
  return `A board or report can hold at most ${MAX_ATTACHMENTS_PER_DOCUMENT} attachments. This file was not added.`;
}

export function unsupportedTypeMessage(name: string): string {
  return `${name}: this file type is not supported. Supported types: ${SUPPORTED_TYPES_TEXT}.`;
}

export function typeMismatchMessage(name: string): string {
  return `${name}: the file content does not match its type, so it is not accepted.`;
}

export function officeStructureMessage(name: string): string {
  return `${name}: this Office file's structure could not be verified, so it is not accepted.`;
}

export function macroMessage(name: string): string {
  return `${name}: this Office file contains macros, which are not supported.`;
}

export function textInvalidMessage(name: string): string {
  return `${name}: this file is not valid text, so it is not accepted.`;
}

export function totalTooLargeMessage(total: number): string {
  return `These attachments add up to ${formatBytes(total)}; one exported file can carry ${MAX_CAPSULE_ATTACHMENT_BYTES / MIB} MB. Remove some attachment references, then export again.`;
}

export function tooManyReferencesMessage(count: number): string {
  return `This document holds ${count} attachments; one exported file can carry at most ${MAX_ATTACHMENTS_PER_DOCUMENT}. Remove some attachment references, then export again.`;
}

/** First part of the file-import help paragraph in both apps (design 10.2). */
export const IMPORT_HELP_TEXT =
  "Choosing a file imports it straight away, with no preview, unless it contains attachments. Capsules with attachments show a review first. Nothing changes until you confirm.";
