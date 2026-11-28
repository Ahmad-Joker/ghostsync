import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_CAPSULE_ATTACHMENT_BYTES,
  canonicalMimeOf,
  isSha256Hex,
  sanitizeFilename,
} from "@ghostsync/attachments";
import { snapshot } from "./bytes.js";
import { coveredRegion, sha256Hex } from "./checksum.js";
import {
  CAPSULE_FORMAT_VERSION_ATTACHMENTS,
  HEADER_LENGTH,
  MAX_V2_META_BYTES,
  SHA256_HEX_LENGTH,
  VERSION_OFFSET,
  writeHeader,
} from "./format.js";
import { scanMetadata } from "./token-scan.js";

/** One attachment to carry. `mime` is advisory: the manifest always gets the canonical MIME of the name. */
export interface EncodeAttachment {
  readonly sha256: string;
  readonly name: string;
  readonly mime?: string;
  readonly bytes: Uint8Array;
}

interface Prepared {
  readonly sha256: string;
  readonly name: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

async function prepare(items: ReadonlyArray<EncodeAttachment>): Promise<Prepared[]> {
  if (items.length > MAX_ATTACHMENTS_PER_DOCUMENT) throw new TypeError("too many attachments for one capsule");
  const out: Prepared[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const item of items) {
    if (item === null || typeof item !== "object") throw new TypeError("attachment must be an object");
    if (!isSha256Hex(item.sha256)) throw new TypeError("attachment sha256 must be 64 lowercase hex characters");
    if (typeof item.name !== "string" || item.name.length < 1 || sanitizeFilename(item.name) !== item.name) {
      throw new TypeError("attachment name must be a sanitized file name");
    }
    const mime = canonicalMimeOf(item.name);
    if (mime === undefined) throw new TypeError("attachment name has an unsupported extension");
    if (!(item.bytes instanceof Uint8Array)) throw new TypeError("attachment bytes must be a Uint8Array");
    const size = item.bytes.length;
    if (size < 1 || size > MAX_ATTACHMENT_BYTES) throw new TypeError("attachment size must be 1 byte to 5 MiB");
    total += size;
    if (total > MAX_CAPSULE_ATTACHMENT_BYTES) throw new TypeError("attachments exceed 20 MiB for one capsule");
    if (seen.has(item.sha256)) throw new TypeError("the same attachment hash was given twice");
    seen.add(item.sha256);
    const bytes = snapshot(item.bytes);
    if ((await sha256Hex(bytes)) !== item.sha256) throw new TypeError("attachment sha256 does not match its bytes");
    out.push({ sha256: item.sha256, name: item.name, mime, bytes });
  }
  // Deterministic: equal sets of files give equal bytes.
  return out.sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0));
}

/** Encode a version 2 capsule. `update` is already an owned snapshot of a full-state update. */
export async function encodeWithAttachments(input: {
  readonly app: string;
  readonly documentId: string;
  readonly createdAt: string;
  readonly update: Uint8Array;
  readonly attachments: ReadonlyArray<EncodeAttachment>;
}): Promise<Uint8Array> {
  const items = await prepare(input.attachments);
  let offset = 0;
  const manifest = items.map((item) => {
    const entry = { sha256: item.sha256, size: item.bytes.length, offset, name: item.name, mime: item.mime };
    offset += item.bytes.length;
    return entry;
  });
  const placeholder = "0".repeat(SHA256_HEX_LENGTH);
  const meta = new TextEncoder().encode(
    JSON.stringify({
      formatVersion: CAPSULE_FORMAT_VERSION_ATTACHMENTS,
      app: input.app,
      documentId: input.documentId,
      updateByteLength: input.update.length,
      sha256: placeholder,
      createdAt: input.createdAt,
      attachments: manifest,
    }),
  );
  if (meta.length > MAX_V2_META_BYTES) throw new TypeError("capsule metadata exceeds the maximum size");
  const out = new Uint8Array(HEADER_LENGTH + meta.length + input.update.length + offset);
  writeHeader(out, meta.length);
  out[VERSION_OFFSET] = CAPSULE_FORMAT_VERSION_ATTACHMENTS;
  out.set(meta, HEADER_LENGTH);
  out.set(input.update, HEADER_LENGTH + meta.length);
  let at = HEADER_LENGTH + meta.length + input.update.length;
  for (const item of items) {
    out.set(item.bytes, at);
    at += item.bytes.length;
  }
  const sha = scanMetadata(meta).members.find((m) => m.name === "sha256");
  if (sha === undefined) throw new Error("internal error: sha256 member not found");
  const hashOffset = HEADER_LENGTH + sha.start + 1;
  const digest = await sha256Hex(coveredRegion(out, hashOffset));
  out.set(new TextEncoder().encode(digest), hashOffset);
  return out;
}
