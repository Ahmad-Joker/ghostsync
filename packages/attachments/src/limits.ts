/** Attachment limits. One definition each; every package and test uses these. */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_DOCUMENT = 20;
export const MAX_CAPSULE_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_FILENAME_CHARS = 120;
/** Presentation bound only: lists render at most this many references. */
export const MAX_RENDERED_REFERENCES = 100;
export const MAX_OWNER_ID_CHARS = 200;
export const MAX_REPLICA_ID_CHARS = 64;
/** `%PDF-` must begin at or before this offset (the whole marker lies in the first 1,024 bytes). */
export const PDF_MARKER_MAX_OFFSET = 1019;

/** Office inspection limits (OIL). Defined once; at the limit accepted, one over rejected. */
export const OIL_EOCD_SEARCH_WINDOW = 65_557;
export const OIL_MAX_ENTRIES = 2_000;
export const OIL_MAX_CENTRAL_DIRECTORY_BYTES = 262_144;
export const OIL_MAX_ENTRY_NAME_BYTES = 260;
export const OIL_MAX_CONTENT_TYPES_COMPRESSED = 65_536;
export const OIL_MAX_CONTENT_TYPES_INFLATED = 262_144;
export const OIL_MAX_XML_DEPTH = 32;
