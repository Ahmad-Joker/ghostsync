/**
 * Version 2 metadata and attachment manifest. The metadata is the version 1 JSON object
 * plus one `attachments` array. Every limit is checked against the manifest numbers
 * BEFORE any payload slice is hashed or copied.
 */
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_CAPSULE_ATTACHMENT_BYTES,
  canonicalMimeOf,
  isSha256Hex,
  sanitizeFilename,
} from "@ghostsync/attachments";
import { CapsuleError, type AttachmentRejectionReason } from "./errors.js";
import { CAPSULE_FORMAT_VERSION_ATTACHMENTS, SHA256_HEX_LENGTH } from "./format.js";
import { isCanonicalIsoUtc } from "./metadata.js";
import { scanMetadata } from "./token-scan.js";

export interface ManifestEntry {
  readonly sha256: string;
  readonly size: number;
  readonly offset: number;
  readonly name: string;
  readonly mime: string;
}

export interface CapsuleMetadataV2 {
  readonly formatVersion: 2;
  readonly app: string;
  readonly documentId: string;
  readonly updateByteLength: number;
  readonly sha256: string;
  readonly createdAt: string;
  readonly attachments: ReadonlyArray<ManifestEntry>;
}

export interface ParsedMetadataV2 {
  readonly metadata: CapsuleMetadataV2;
  readonly hashStart: number;
  readonly hashEnd: number;
}

const META_KEYS = ["formatVersion", "app", "documentId", "updateByteLength", "sha256", "createdAt", "attachments"] as const;
const ENTRY_KEYS = ["sha256", "size", "offset", "name", "mime"] as const;

function malformed(reason: string): CapsuleError {
  return new CapsuleError("Malformed", `capsule metadata is malformed: ${reason}`);
}

export function rejected(reason: AttachmentRejectionReason, message: string): CapsuleError {
  return new CapsuleError("AttachmentRejected", message, undefined, reason);
}

/** True when any JSON object in `text` (nested ones included) repeats a key. `text` must be valid JSON. */
export function hasDuplicateKeys(text: string): boolean {
  const stack: Array<Set<string> | null> = [];
  let expectKey = false;
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === '"') {
      let j = i + 1;
      while (text.charAt(j) !== '"') {
        if (text.charAt(j) === "\\") j++;
        j++;
      }
      const token = text.slice(i, j + 1);
      i = j + 1;
      const top = stack[stack.length - 1];
      if (top instanceof Set && expectKey) {
        const key = JSON.parse(token) as string;
        if (top.has(key)) return true;
        top.add(key);
        expectKey = false;
      }
      continue;
    }
    if (c === "{") {
      stack.push(new Set());
      expectKey = true;
    } else if (c === "[") {
      stack.push(null);
      expectKey = false;
    } else if (c === "}" || c === "]") {
      stack.pop();
      expectKey = false;
    } else if (c === ",") {
      expectKey = stack[stack.length - 1] instanceof Set;
    }
    i++;
  }
  return false;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function sameKeys(obj: Record<string, unknown>, keys: ReadonlyArray<string>): boolean {
  const own = Object.keys(obj);
  return own.length === keys.length && keys.every((k) => own.includes(k));
}

function parseManifest(value: unknown): ManifestEntry[] {
  if (!Array.isArray(value)) throw rejected("ManifestMalformed", "the attachment manifest is not an array");
  if (value.length === 0) throw rejected("ManifestMalformed", "the attachment manifest is empty");
  if (value.length > MAX_ATTACHMENTS_PER_DOCUMENT) throw rejected("TooMany", "the capsule carries too many attachments");
  const entries: ManifestEntry[] = [];
  const seen = new Set<string>();
  let expectedOffset = 0;
  let previousHash = "";
  for (const raw of value as unknown[]) {
    if (!isPlainObject(raw) || !sameKeys(raw, ENTRY_KEYS)) {
      throw rejected("ManifestMalformed", "an attachment manifest entry has unexpected or missing fields");
    }
    const sha256 = raw["sha256"];
    const size = raw["size"];
    const offset = raw["offset"];
    const name = raw["name"];
    const mime = raw["mime"];
    if (!isSha256Hex(sha256)) throw rejected("ManifestMalformed", "an attachment hash is not 64 lowercase hex characters");
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 1) {
      throw rejected("ManifestMalformed", "an attachment size is not a positive integer");
    }
    if (size > MAX_ATTACHMENT_BYTES) throw rejected("TooLarge", "an attachment exceeds the per-file limit");
    if (expectedOffset + size > MAX_CAPSULE_ATTACHMENT_BYTES) {
      throw rejected("TotalTooLarge", "the attachments exceed the per-capsule limit");
    }
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset !== expectedOffset) {
      throw rejected("BadOffset", "an attachment offset is not contiguous");
    }
    if (typeof name !== "string" || name.length < 1 || name.length > 120 || sanitizeFilename(name) !== name) {
      throw rejected("ManifestMalformed", "an attachment name is not in canonical form");
    }
    const canonical = canonicalMimeOf(name);
    if (canonical === undefined) throw rejected("DisallowedType", "an attachment type is not supported");
    if (mime !== canonical) throw rejected("ManifestMalformed", "an attachment type does not match its name");
    if (seen.has(sha256)) throw rejected("DuplicateHash", "the capsule carries the same file twice");
    if (sha256 < previousHash) throw rejected("ManifestMalformed", "the attachment manifest is not in hash order");
    seen.add(sha256);
    previousHash = sha256;
    entries.push({ sha256, size, offset, name, mime });
    expectedOffset += size;
  }
  return entries;
}

/** Decode, scan and validate the metadata region of a version 2 capsule. */
export function parseMetadataV2(meta: Uint8Array): ParsedMetadataV2 {
  const { text, members } = scanMetadata(meta);
  const sha = members.find((m) => m.name === "sha256");
  if (sha === undefined) throw malformed("missing sha256");
  if (sha.end - sha.start !== SHA256_HEX_LENGTH + 2 || meta[sha.start] !== 0x22 || meta[sha.end - 1] !== 0x22) {
    throw malformed("sha256 token must be a plain 64-character string");
  }
  for (let i = sha.start + 1; i < sha.end - 1; i++) {
    const b = meta[i] as number;
    if (!((b >= 0x30 && b <= 0x39) || (b >= 0x61 && b <= 0x66))) throw malformed("sha256 must be 64 lowercase hex characters");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw malformed("not valid JSON");
  }
  if (!isPlainObject(parsed)) throw malformed("not a JSON object");
  if (!sameKeys(parsed, META_KEYS)) throw rejected("ManifestMalformed", "unexpected or missing fields");
  if (parsed["formatVersion"] !== CAPSULE_FORMAT_VERSION_ATTACHMENTS) {
    throw malformed("formatVersion disagrees with the header");
  }
  if (hasDuplicateKeys(text)) throw rejected("ManifestMalformed", "a key is repeated in the metadata");
  const app = parsed["app"];
  const documentId = parsed["documentId"];
  const updateByteLength = parsed["updateByteLength"];
  const sha256 = parsed["sha256"];
  const createdAt = parsed["createdAt"];
  if (typeof app !== "string" || app.length === 0) throw malformed("app must be a non-empty string");
  if (typeof documentId !== "string" || documentId.length === 0) throw malformed("documentId must be a non-empty string");
  if (typeof updateByteLength !== "number" || !Number.isSafeInteger(updateByteLength) || updateByteLength < 0) {
    throw malformed("updateByteLength must be a non-negative safe integer");
  }
  if (typeof sha256 !== "string") throw malformed("sha256 must be a string");
  if (typeof createdAt !== "string" || !isCanonicalIsoUtc(createdAt)) throw malformed("createdAt must be canonical ISO-8601 UTC");
  const attachments = parseManifest(parsed["attachments"]);
  return {
    metadata: {
      formatVersion: CAPSULE_FORMAT_VERSION_ATTACHMENTS,
      app,
      documentId,
      updateByteLength,
      sha256,
      createdAt,
      attachments,
    },
    hashStart: sha.start + 1,
    hashEnd: sha.end - 1,
  };
}
