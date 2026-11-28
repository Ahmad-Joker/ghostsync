/**
 * Decode a capsule of version 1 or 2. Version 1 goes through the unchanged
 * `decodeCapsule`. Version 2 follows the parse order of the design: sizes and counts are
 * judged from the manifest numbers BEFORE any payload slice is hashed or validated.
 */
import { validateAttachmentBytes } from "@ghostsync/attachments";
import { assertPlainBytes, snapshot } from "./bytes.js";
import { coveredRegion, hexEqual, sha256Hex } from "./checksum.js";
import { decodeCapsule, resolveLimits, type DecodeCapsuleOptions } from "./decode.js";
import { CapsuleError } from "./errors.js";
import {
  ATTACHMENT_CAPSULE_MAX_BYTES,
  CAPSULE_FORMAT_VERSION_ATTACHMENTS,
  CAPSULE_MAGIC,
  COVERED_OFFSET,
  HEADER_LENGTH,
  MAGIC_LENGTH,
  MAX_V2_META_BYTES,
  VERSION_OFFSET,
} from "./format.js";
import { parseMetadataV2, rejected, type CapsuleMetadataV2 } from "./manifest.js";
import type { CapsuleMetadata } from "./metadata.js";

export interface DecodedAttachment {
  readonly sha256: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  /** A view into the decoded snapshot; consumers that store it must copy it. */
  readonly bytes: Uint8Array;
}

export interface DecodedAnyCapsule {
  readonly metadata: CapsuleMetadata | CapsuleMetadataV2;
  /** Caller-owned copy of the Kit update. */
  readonly update: Uint8Array;
  /** Empty for a version 1 capsule. */
  readonly attachments: ReadonlyArray<DecodedAttachment>;
}

export interface CapsuleHeaderInfo {
  /** 1 or 2 for a capsule with a known version; `other` for bad magic, a short input or another version byte. */
  readonly version: 1 | 2 | "other";
}

/** Judge the first 7 bytes only: magic and version byte. */
export function inspectCapsuleHeader(first: Uint8Array): CapsuleHeaderInfo {
  assertPlainBytes(first, "first");
  if (first.length < COVERED_OFFSET) return { version: "other" };
  for (let i = 0; i < MAGIC_LENGTH; i++) {
    if (first[i] !== CAPSULE_MAGIC[i]) return { version: "other" };
  }
  const v = first[VERSION_OFFSET];
  return { version: v === 1 ? 1 : v === CAPSULE_FORMAT_VERSION_ATTACHMENTS ? 2 : "other" };
}

/** True when the bytes are a version 2 capsule (a capsule that carries attachment bytes). */
export function capsuleHasAttachments(bytes: Uint8Array): boolean {
  assertPlainBytes(bytes, "bytes");
  return inspectCapsuleHeader(bytes.subarray(0, COVERED_OFFSET)).version === 2;
}

function isVersion2(bytes: Uint8Array): boolean {
  return inspectCapsuleHeader(bytes.subarray(0, COVERED_OFFSET)).version === 2;
}

export async function decodeAnyCapsule(bytes: Uint8Array, opts?: DecodeCapsuleOptions): Promise<DecodedAnyCapsule> {
  assertPlainBytes(bytes, "bytes");
  const limits = resolveLimits(opts);
  if (!isVersion2(bytes)) {
    // Every other version byte keeps exactly today's behavior and bound.
    const decoded = await decodeCapsule(bytes, opts);
    return { metadata: decoded.metadata, update: decoded.update, attachments: [] };
  }
  const cap = Math.min(opts?.maxCapsuleBytes ?? Number.POSITIVE_INFINITY, ATTACHMENT_CAPSULE_MAX_BYTES);
  if (bytes.length > cap) throw new CapsuleError("OversizedRaw", "capsule exceeds the maximum raw size");
  if (bytes.length < HEADER_LENGTH) throw new CapsuleError("Malformed", "capsule is shorter than the fixed header");
  const snap = snapshot(bytes);
  const metaLength = new DataView(snap.buffer, snap.byteOffset, snap.byteLength).getUint32(COVERED_OFFSET, false);
  if (metaLength > MAX_V2_META_BYTES || HEADER_LENGTH + metaLength > snap.length) {
    throw new CapsuleError("Malformed", "capsule metadata length is out of bounds");
  }
  const metaEnd = HEADER_LENGTH + metaLength;
  const parsed = parseMetadataV2(snap.subarray(HEADER_LENGTH, metaEnd));
  const { metadata } = parsed;
  const updateLength = metadata.updateByteLength;
  if (updateLength > limits.maxUpdateBytes) {
    throw new CapsuleError("OversizedDecoded", "capsule update exceeds the maximum decoded size");
  }
  let payloadLength = 0;
  for (const entry of metadata.attachments) payloadLength += entry.size;
  if (metaEnd + updateLength + payloadLength !== snap.length) {
    throw new CapsuleError("Malformed", "the update and attachment regions do not match the capsule length");
  }
  const hashOffset = HEADER_LENGTH + parsed.hashStart;
  const claimed = new TextDecoder().decode(snap.subarray(hashOffset, HEADER_LENGTH + parsed.hashEnd));
  const actual = await sha256Hex(coveredRegion(snap, hashOffset));
  if (!hexEqual(actual, claimed)) {
    throw new CapsuleError("ChecksumMismatch", "capsule checksum does not match its contents");
  }
  const payloadStart = metaEnd + updateLength;
  const attachments: DecodedAttachment[] = [];
  for (const entry of metadata.attachments) {
    const blob = snap.subarray(payloadStart + entry.offset, payloadStart + entry.offset + entry.size);
    if ((await sha256Hex(blob)) !== entry.sha256) throw rejected("BadHash", "an attachment does not match its hash");
    attachments.push({ sha256: entry.sha256, name: entry.name, mime: entry.mime, size: entry.size, bytes: blob });
  }
  for (const [index, item] of attachments.entries()) {
    const verdict = await validateAttachmentBytes(item.name, undefined, item.bytes);
    if (!verdict.ok) {
      throw rejected(verdict.code, `attachment ${index + 1} failed type validation (${verdict.reason})`);
    }
  }
  return { metadata, update: snapshot(snap.subarray(metaEnd, metaEnd + updateLength)), attachments };
}
