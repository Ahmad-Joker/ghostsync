/**
 * The attachment reference record stored in the CRDT document: scalar fields only, no
 * bytes. One Kit collection (entity type `attachment`) per app. The record id is derived
 * from the owner and the content hash, never from the file name.
 */
import type { EntityAdapter, Fields } from "@ghostsync/kit";
import { isSha256Hex } from "./hash.js";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_FILENAME_CHARS,
  MAX_OWNER_ID_CHARS,
  MAX_REPLICA_ID_CHARS,
  MAX_RENDERED_REFERENCES,
} from "./limits.js";
import { sanitizeFilename } from "./sanitize.js";
import { sameFamilyMime, typeInfoForName } from "./types.js";

export interface AttachmentRef {
  readonly ownerId: string;
  readonly sha256: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly createdAt: number;
  readonly createdBy: string;
}

export const ATTACHMENT_ENTITY_TYPE = "attachment";
export const ATTACHMENT_SCHEMA_VERSION = 1;

/** Deterministic reference id: same owner and same bytes are one reference. */
export function attachmentRefId(ownerId: string, sha256: string): string {
  return `att-${ownerId}-${sha256}`;
}

function isOwnerId(v: unknown): v is string {
  return typeof v === "string" && v.length >= 1 && v.length <= MAX_OWNER_ID_CHARS;
}

function isReplicaId(v: unknown): v is string {
  return typeof v === "string" && v.length >= 1 && v.length <= MAX_REPLICA_ID_CHARS;
}

function assertShape(ref: AttachmentRef, strictName: boolean): void {
  if (!isOwnerId(ref.ownerId)) throw new TypeError("attachment ownerId must be a string of 1 to 200 characters");
  if (!isSha256Hex(ref.sha256)) throw new TypeError("attachment sha256 must be 64 lowercase hex characters");
  if (typeof ref.name !== "string" || ref.name.length < 1 || ref.name.length > MAX_FILENAME_CHARS) {
    throw new TypeError("attachment name must be a string of 1 to 120 characters");
  }
  if (strictName && sanitizeFilename(ref.name) !== ref.name) throw new TypeError("attachment name must be sanitized");
  if (typeInfoForName(ref.name) === undefined) throw new TypeError("attachment name has an unsupported extension");
  if (typeof ref.mime !== "string" || !sameFamilyMime(ref.name, ref.mime)) {
    throw new TypeError("attachment mime must be allow-listed and match the name");
  }
  if (!Number.isSafeInteger(ref.size) || ref.size < 1 || ref.size > MAX_ATTACHMENT_BYTES) {
    throw new TypeError("attachment size must be an integer from 1 to 5 MiB");
  }
  if (!Number.isSafeInteger(ref.createdAt) || ref.createdAt < 0) {
    throw new TypeError("attachment createdAt must be a non-negative integer");
  }
  if (!isReplicaId(ref.createdBy)) throw new TypeError("attachment createdBy must be a string of 1 to 64 characters");
}

/**
 * Adapter for the attachment collection of one app. `validate` is strict for local
 * writes. `fromFields` treats the CRDT as untrusted: it re-sanitizes the name and
 * throws (a controlled `invalidRecord` in the Kit) for any defective field.
 */
export function createAttachmentRefAdapter(app: string): EntityAdapter<AttachmentRef> {
  return {
    schema: { app, entityType: ATTACHMENT_ENTITY_TYPE, schemaVersion: ATTACHMENT_SCHEMA_VERSION },
    validate(ref: AttachmentRef): void {
      assertShape(ref, true);
    },
    toFields(ref: AttachmentRef): Fields {
      return {
        ownerId: ref.ownerId,
        sha256: ref.sha256,
        name: ref.name,
        mime: ref.mime,
        size: ref.size,
        createdAt: ref.createdAt,
        createdBy: ref.createdBy,
      };
    },
    fromFields(fields: Fields): AttachmentRef {
      const name = fields["name"];
      if (typeof name !== "string") throw new TypeError("attachment name must be a string");
      const ref: AttachmentRef = {
        ownerId: fields["ownerId"] as string,
        sha256: fields["sha256"] as string,
        name: sanitizeFilename(name),
        mime: fields["mime"] as string,
        size: fields["size"] as number,
        createdAt: fields["createdAt"] as number,
        createdBy: fields["createdBy"] as string,
      };
      assertShape(ref, false);
      return ref;
    },
  };
}

export interface BoundedReferences<T> {
  readonly shown: ReadonlyArray<T>;
  readonly hiddenCount: number;
}

/**
 * Presentation bound: sort deterministically (sanitized name by code unit, then id) and
 * return at most `MAX_RENDERED_REFERENCES` rows. Never mutates or drops data.
 */
export function boundReferences<T extends { readonly id: string; readonly name: string }>(
  refs: ReadonlyArray<T>,
  limit: number = MAX_RENDERED_REFERENCES,
): BoundedReferences<T> {
  const sorted = [...refs].sort((a, b) => {
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return { shown: sorted.slice(0, limit), hiddenCount: Math.max(0, sorted.length - limit) };
}

export function overflowLine(hiddenCount: number): string {
  return hiddenCount === 1 ? "and 1 more attachment not listed here" : `and ${hiddenCount} more attachments not listed here`;
}
