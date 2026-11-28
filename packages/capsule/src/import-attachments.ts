/**
 * Atomic import of a capsule that may carry attachments.
 *
 * Order: decode (pure) -> identity check -> `verifyDecoded` (awaited) -> inside ONE
 * exclusive section: stage blobs, apply the update (rollback of the blobs this import
 * added if it fails) -> after the section: flush. Nothing is staged before the identity
 * check and the reference verification have passed, so a wrong-board or malformed
 * capsule leaves the document and the blob store untouched.
 */
import type { DecodeCapsuleOptions } from "./decode.js";
import { decodeAnyCapsule, inspectCapsuleHeader, type DecodedAnyCapsule } from "./decode-any.js";
import { CapsuleError } from "./errors.js";
import { COVERED_OFFSET } from "./format.js";
import { applyDecoded, checkIdentity, isNonEmptyString, toPersistLike } from "./import.js";
import { importCapsuleIntoPersisted } from "./import.js";
import type { PersistImportResult, PersistLikeError, PersistTarget } from "./types.js";
import type { CapsuleMetadata } from "./metadata.js";
import type { CapsuleMetadataV2 } from "./manifest.js";
import type { AttachmentRejectionReason } from "./errors.js";

/** Structural storage surface for attachment bytes (a persist `AttachmentStore.asSink()` satisfies it). */
export interface AttachmentSink {
  /** Write the blobs, reporting which hashes this call added and which already existed. */
  stage(items: ReadonlyArray<{ readonly sha256: string; readonly bytes: Uint8Array }>): Promise<{
    readonly added: ReadonlyArray<string>;
    readonly reused: ReadonlyArray<string>;
  }>;
  /** Remove exactly these hashes (the ones this import added). */
  rollback(hashes: ReadonlyArray<string>): Promise<void>;
  /** The store's single critical section. `stage` and `rollback` are called inside it. */
  exclusive<T>(run: () => Promise<T>): Promise<T>;
}

export interface ImportAttachmentsOptions extends DecodeCapsuleOptions {
  /**
   * Runs after the identity check and before any staging; may be asynchronous. It throws
   * (or rejects) to refuse the capsule; non-`CapsuleError` failures are converted.
   */
  readonly verifyDecoded?: (decoded: DecodedAnyCapsule) => void | Promise<void>;
}

export interface AttachmentImportResult {
  readonly applied: true;
  readonly metadata: CapsuleMetadata | CapsuleMetadataV2;
  readonly persisted: boolean;
  readonly saveError?: PersistLikeError;
  readonly attachments: {
    readonly added: ReadonlyArray<string>;
    readonly reused: ReadonlyArray<string>;
  };
}

const REASONS: ReadonlySet<string> = new Set<AttachmentRejectionReason>([
  "ManifestMalformed",
  "TooMany",
  "TooLarge",
  "TotalTooLarge",
  "BadOffset",
  "BadHash",
  "DuplicateHash",
  "DisallowedType",
  "TypeMismatch",
  "MacroContent",
  "UnreferencedBlob",
]);

function toCapsuleError(error: unknown): CapsuleError {
  if (error instanceof CapsuleError) return error;
  if (error !== null && typeof error === "object") {
    const e = error as { code?: unknown; reason?: unknown };
    if (e.code === "AttachmentRejected" && typeof e.reason === "string" && REASONS.has(e.reason)) {
      return new CapsuleError("AttachmentRejected", "the capsule's attachments do not match its references", undefined, e.reason as AttachmentRejectionReason);
    }
  }
  return new CapsuleError("SdkRejection", "the capsule's references could not be verified", error);
}

/** Import into a persisted session, staging attachment bytes first. Version 1 bytes take the unchanged path. */
export async function importCapsuleWithAttachments(
  target: PersistTarget,
  sink: AttachmentSink,
  bytes: Uint8Array,
  opts?: ImportAttachmentsOptions,
): Promise<AttachmentImportResult> {
  if (
    target === null ||
    typeof target !== "object" ||
    target.identity === null ||
    typeof target.identity !== "object" ||
    !isNonEmptyString(target.identity.app) ||
    !isNonEmptyString(target.identity.documentId) ||
    typeof target.applyUpdate !== "function" ||
    typeof target.flush !== "function"
  ) {
    throw new TypeError("target must expose identity.app, identity.documentId, applyUpdate and flush");
  }
  if (sink === null || typeof sink !== "object" || typeof sink.stage !== "function" || typeof sink.rollback !== "function" || typeof sink.exclusive !== "function") {
    throw new TypeError("sink must expose stage, rollback and exclusive");
  }
  const none = { added: [] as string[], reused: [] as string[] };
  if (bytes instanceof Uint8Array && inspectCapsuleHeader(bytes.subarray(0, COVERED_OFFSET)).version !== 2) {
    const result: PersistImportResult = await importCapsuleIntoPersisted(target, bytes, opts);
    return result.persisted
      ? { applied: true, metadata: result.metadata, persisted: true, attachments: none }
      : {
          applied: true,
          metadata: result.metadata,
          persisted: false,
          ...(result.saveError === undefined ? {} : { saveError: result.saveError }),
          attachments: none,
        };
  }
  const { app, documentId } = target.identity;
  const decoded = await decodeAnyCapsule(bytes, opts);
  checkIdentity(decoded, app, documentId);
  if (opts?.verifyDecoded !== undefined) {
    try {
      await opts.verifyDecoded(decoded);
    } catch (error) {
      throw toCapsuleError(error);
    }
  }
  const items = decoded.attachments.map((a) => ({ sha256: a.sha256, bytes: a.bytes }));
  const staged = await sink.exclusive(async () => {
    const result = await sink.stage(items);
    try {
      applyDecoded((carrier) => target.applyUpdate(carrier), decoded);
    } catch (error) {
      try {
        await sink.rollback(result.added);
      } catch {
        // The original error is reported; leftover bytes are unreferenced and harmless.
      }
      throw error;
    }
    return result;
  });
  try {
    await target.flush();
  } catch (error) {
    return { applied: true, metadata: decoded.metadata, persisted: false, saveError: toPersistLike(error), attachments: staged };
  }
  return { applied: true, metadata: decoded.metadata, persisted: true, attachments: staged };
}
