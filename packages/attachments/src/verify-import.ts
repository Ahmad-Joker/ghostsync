/**
 * App-side reference verification for a decoded version 2 capsule. The incoming Kit
 * update is applied to a SCRATCH in-memory replica seeded with the live local state, so
 * the checks and the review describe the MERGED document, not manifest labels. Nothing
 * is written to the live replica or to storage.
 */
import type { Kit, Replica } from "@ghostsync/kit";
import { createAttachmentRefAdapter, type AttachmentRef } from "./reference.js";
import { typeLabelOfName } from "./types.js";
import { validateAttachmentBytes } from "./validate.js";

export type ImportRejectionReason =
  | "UnreferencedBlob"
  | "ManifestMalformed"
  | "DisallowedType"
  | "TypeMismatch"
  | "MacroContent";

/** Thrown for a capsule that fails reference verification. The capsule package converts it to `CapsuleError`. */
export class ImportVerificationError extends Error {
  readonly code = "AttachmentRejected" as const;
  readonly reason: ImportRejectionReason;
  constructor(reason: ImportRejectionReason, message: string) {
    super(message);
    this.name = "ImportVerificationError";
    this.reason = reason;
  }
}

export interface KeptReference {
  readonly id: string;
  readonly ref: AttachmentRef;
}

export interface ProbeInput {
  readonly kit: Kit;
  readonly appId: string;
  readonly documentId: string;
  /** Full-state bytes of the live replica (`exportState().bytes`), or undefined for an empty one. */
  readonly state: Uint8Array | undefined;
  /** Whether an owner exists in the given (scratch) replica. */
  readonly ownerExists: (replica: Replica, ownerId: string) => boolean;
}

function readKept(replica: Replica, input: { appId: string; ownerExists: ProbeInput["ownerExists"] }): KeptReference[] {
  const collection = replica.collection(createAttachmentRefAdapter(input.appId));
  const kept: KeptReference[] = [];
  // One owner check per distinct owner: the replica does not change during this read, and a check scans the owner's
  // collection, so asking once per reference would be quadratic for many references to one owner.
  const ownerKnown = new Map<string, boolean>();
  for (const [id, result] of collection.listResults()) {
    if (!result.ok) continue;
    const ownerId = result.entity.ownerId;
    let exists = ownerKnown.get(ownerId);
    if (exists === undefined) {
      exists = input.ownerExists(replica, ownerId);
      ownerKnown.set(ownerId, exists);
    }
    if (!exists) continue;
    kept.push({ id, ref: result.entity });
  }
  return kept;
}

/** The kept (valid, owner existing) references of one state, read on a scratch replica. */
export function probeReferences(input: ProbeInput): ReadonlyArray<KeptReference> {
  const scratch =
    input.state === undefined ? input.kit.createReplica(input.documentId) : input.kit.createReplica(input.documentId, input.state);
  try {
    return readKept(scratch, input);
  } finally {
    scratch.destroy();
  }
}

export interface VerifyInput extends ProbeInput {
  /** The decoded Kit update of the capsule. */
  readonly update: Uint8Array;
  /** Manifest blobs by hash. */
  readonly blobs: ReadonlyMap<string, Uint8Array>;
  /** Ids of references already in the live document. */
  readonly localRefIds: ReadonlySet<string>;
  /** Hashes whose bytes are on this device. */
  readonly localBlobs: ReadonlySet<string>;
}

export interface ReviewRow {
  readonly id: string;
  readonly ownerId: string;
  readonly sha256: string;
  readonly name: string;
  readonly typeLabel: string;
  readonly size: number;
  /** True when this capsule delivers the bytes of the row. */
  readonly delivered: boolean;
}

export interface VerifiedImport {
  readonly rows: ReadonlyArray<ReviewRow>;
  readonly newReferenceCount: number;
  readonly alreadyHereCount: number;
  readonly uniqueBlobCount: number;
  readonly totalBytes: number;
  readonly contentNotIncludedCount: number;
}

/**
 * Verify that the manifest blobs and the references that will actually be applied agree.
 * Rejects the whole capsule (throws `ImportVerificationError`) on an unreferenced blob,
 * a reference whose name does not fit its bytes, or a size that differs from the manifest.
 */
export async function verifyImportReferences(input: VerifyInput): Promise<VerifiedImport> {
  const scratch =
    input.state === undefined ? input.kit.createReplica(input.documentId) : input.kit.createReplica(input.documentId, input.state);
  let kept: KeptReference[];
  try {
    const outcome = scratch.applyUpdate({ documentId: input.documentId, kind: "full", bytes: input.update });
    if (!outcome.ok) throw new ImportVerificationError("ManifestMalformed", "The capsule's document could not be read.");
    kept = readKept(scratch, input);
  } finally {
    scratch.destroy();
  }
  const used = new Set<string>();
  for (const { ref } of kept) used.add(ref.sha256);
  for (const hash of input.blobs.keys()) {
    if (!used.has(hash)) {
      throw new ImportVerificationError("UnreferencedBlob", "The capsule carries a file that no attachment refers to.");
    }
  }
  const verdicts = new Map<string, Promise<Awaited<ReturnType<typeof validateAttachmentBytes>>>>();
  for (const { ref } of kept) {
    const bytes = input.blobs.get(ref.sha256);
    if (bytes === undefined) continue;
    if (ref.size !== bytes.length) {
      throw new ImportVerificationError("ManifestMalformed", "An attachment's size does not match the file it came with.");
    }
    const extension = ref.name.slice(ref.name.lastIndexOf(".") + 1).toLowerCase();
    const key = `${ref.sha256}\u0000${extension}`;
    let verdict = verdicts.get(key);
    if (verdict === undefined) {
      verdict = validateAttachmentBytes(ref.name, undefined, bytes);
      verdicts.set(key, verdict);
    }
    const result = await verdict;
    if (!result.ok) throw new ImportVerificationError(result.code, result.message);
  }
  const rows: ReviewRow[] = [];
  let newReferenceCount = 0;
  let alreadyHereCount = 0;
  let contentNotIncludedCount = 0;
  for (const { id, ref } of kept) {
    const isNew = !input.localRefIds.has(id);
    const delivered = input.blobs.has(ref.sha256);
    if (isNew) newReferenceCount++;
    else alreadyHereCount++;
    if (isNew && !delivered && !input.localBlobs.has(ref.sha256)) contentNotIncludedCount++;
    if (isNew || delivered) {
      rows.push({
        id,
        ownerId: ref.ownerId,
        sha256: ref.sha256,
        name: ref.name,
        typeLabel: typeLabelOfName(ref.name),
        size: ref.size,
        delivered,
      });
    }
  }
  let totalBytes = 0;
  for (const bytes of input.blobs.values()) totalBytes += bytes.length;
  return {
    rows,
    newReferenceCount,
    alreadyHereCount,
    uniqueBlobCount: input.blobs.size,
    totalBytes,
    contentNotIncludedCount,
  };
}
