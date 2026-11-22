import { createAttachmentRefAdapter, formatBytes, type AttachmentRef, type ReviewRow } from "@ghostsync/attachments";
import { APP_ID } from "../config.js";
import { INCIDENT_RECORD_ID } from "./adapters.js";

/** The attachment reference collection of FieldLedger. Evidence belongs to the one incident record. */
export const attachmentAdapter = createAttachmentRefAdapter(APP_ID);

/** Owner id of every evidence reference (design D-ATT-3: incident-level evidence). */
export const EVIDENCE_OWNER_ID = INCIDENT_RECORD_ID;

export type { AttachmentRef };

/** One listed evidence file, as the view needs it. */
export interface AttachmentView {
  readonly id: string;
  readonly ownerId: string;
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
  readonly typeLabel: string;
  /** False when this device has no usable bytes for the content. */
  readonly available: boolean;
}

/** Everything the import review shows. Counts cover every reference, rows are bounded by the view. */
export interface ReviewSummary {
  readonly destination: string;
  readonly rows: ReadonlyArray<ReviewRow>;
  readonly newReferenceCount: number;
  readonly alreadyHereCount: number;
  readonly uniqueBlobCount: number;
  readonly totalBytes: number;
  readonly contentNotIncludedCount: number;
}

export const EVIDENCE_HEADING = "Evidence";
export const ATTACH_LABEL = "Attach evidence files";
export const ATTACH_HELP = "Attachments stay on this device until you export a .gscap file.";
export const ATTACH_LIMITS =
  "Up to 5 MB each, 20 per incident, 20 MB per exported file. PNG, JPEG, WebP, PDF, text, Markdown, CSV, JSON, DOCX, XLSX, PPTX. 1 MB means 1,048,576 bytes.";
export const NEEDS_DETAILS_TEXT = "Create the incident details above first. Evidence is attached to the incident record.";
export const UNSAFE_CONTENT_WARNING =
  "Attachments can contain unsafe content. GhostSync checked that the capsule was not corrupted, but it cannot prove who created it. Import only files you expected.";
export const UNKNOWN_SENDER_WARNING = "Files are not authenticated: only import capsules from people you trust.";
export const UNAVAILABLE_STATUS = "Unavailable on this device.";
export const UNAVAILABLE_GUIDANCE =
  "This device does not have the file's content. Ask the sender to export the capsule again, then import it here.";
export const REMOVE_CONFIRM_TEXT = "Remove this reference from the incident? The file stays on this device.";
export const TRANSFER_FILE_ONLY_TEXT = "FieldLedger shares by .gscap file only; attachments travel inside the file.";
export const IMPORT_TAIL = "The capsule is checked first: a damaged or wrong file is rejected and nothing is changed.";

export function attachmentCountText(n: number): string {
  return n === 1 ? "1 attachment" : `${n} attachments`;
}

export function filesCountText(n: number): string {
  return n === 1 ? "1 file" : `${n} files`;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

/** The real-result sentence announced after a capsule with attachments was applied. */
export function importMessage(itemsAdded: number, attachmentsAdded: number, attachmentsReused: number, saved: boolean): string {
  const files = attachmentsAdded + attachmentsReused;
  const parts: string[] = [];
  if (itemsAdded > 0) parts.push(plural(itemsAdded, "checklist item", "checklist items"));
  if (files > 0) parts.push(plural(files, "attachment", "attachments"));
  let text = parts.length === 0 ? "Imported nothing new" : `Imported ${parts.join(" and ")}`;
  if (files > 0 && attachmentsReused > 0) text += ` (${attachmentsReused} already on this device)`;
  return saved ? `${text}. Saved on this device.` : `${text}. NOT saved to this device yet.`;
}

export function unavailableSentence(n: number): string {
  return n === 1
    ? "1 attachment reference arrived without its file; it shows as unavailable."
    : `${n} attachment references arrived without their files; they show as unavailable.`;
}

export function exportOmittedLine(n: number): string {
  return n === 1
    ? "1 file could not be included because its content is not on this device."
    : `${n} files could not be included because their content is not on this device.`;
}

export function exportSizeLine(totalBytes: number): string {
  return `These files total ${formatBytes(totalBytes)}; one exported .gscap holds at most 20 MB.`;
}

export const EXPORT_SIZE_WARN_BYTES = 20 * 1024 * 1024;
