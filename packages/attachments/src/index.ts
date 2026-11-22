/**
 * @ghostsync/attachments: shared attachment policy. No DOM types, no network.
 * Type validation by content, filename sanitization, limits, the reference record
 * stored in the CRDT, a small service, and import reference verification.
 * Browser helpers live in `@ghostsync/attachments/browser`.
 *
 * A checksum detects corruption; it does not authenticate the sender. Nothing here
 * encrypts, scans for malware or opens a file.
 */
export * from "./limits.js";
export {
  ALLOWED_EXTENSIONS,
  ALLOWED_MIMES,
  DENIED_DECLARED_MIMES,
  SUPPORTED_TYPES_TEXT,
  canonicalMimeOf,
  extensionOf,
  familyOfMime,
  familyOfName,
  sameFamilyMime,
  typeInfoForName,
  typeLabelOfName,
} from "./types.js";
export type { AttachmentFamily, TypeInfo } from "./types.js";
export { sanitizeFilename } from "./sanitize.js";
export { kindMatchesFamily, sniffKind } from "./sniff.js";
export type { SniffedKind } from "./sniff.js";
export { checkText } from "./text.js";
export { inspectOoxml } from "./ooxml.js";
export type { OoxmlFamily, OoxmlReason, OoxmlResult } from "./ooxml.js";
export { validateAttachmentBytes } from "./validate.js";
export type { RejectionCode, ValidationReason, ValidationResult } from "./validate.js";
export { HashUnavailableError, bytesToHex, isSha256Hex, sha256Hex } from "./hash.js";
export {
  IMPORT_HELP_TEXT,
  SIZE_UNIT_NOTE,
  emptyMessage,
  formatBytes,
  macroMessage,
  officeStructureMessage,
  textInvalidMessage,
  tooLargeMessage,
  tooManyMessage,
  tooManyReferencesMessage,
  totalTooLargeMessage,
  typeMismatchMessage,
  unsupportedTypeMessage,
} from "./format.js";
export {
  ATTACHMENT_ENTITY_TYPE,
  ATTACHMENT_SCHEMA_VERSION,
  attachmentRefId,
  boundReferences,
  createAttachmentRefAdapter,
  overflowLine,
} from "./reference.js";
export type { AttachmentRef, BoundedReferences } from "./reference.js";
export { AttachmentService } from "./service.js";
export type {
  AddResult,
  AttachmentEntry,
  BlobStoreLike,
  ExportItem,
  ExportPayloads,
  PreparedAttachmentLike,
  RefCollectionLike,
  ServiceDeps,
} from "./service.js";
export { ImportVerificationError, probeReferences, verifyImportReferences } from "./verify-import.js";
export type {
  ImportRejectionReason,
  KeptReference,
  ProbeInput,
  ReviewRow,
  VerifiedImport,
  VerifyInput,
} from "./verify-import.js";
