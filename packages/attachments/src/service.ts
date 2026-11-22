/**
 * Small attachment service over a reference collection and a byte store. Both are
 * injected structurally: the Kit collection and the persist store satisfy them, and
 * tests use in-memory fakes. Order of effects on add: bytes first, then the reference,
 * so a reference never points at bytes that were never stored.
 */
import { sha256Hex } from "./hash.js";
import {
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_CAPSULE_ATTACHMENT_BYTES,
} from "./limits.js";
import { tooManyMessage, tooManyReferencesMessage, totalTooLargeMessage } from "./format.js";
import { attachmentRefId, type AttachmentRef } from "./reference.js";
import { kindMatchesFamily, sniffKind } from "./sniff.js";
import { canonicalMimeOf, familyOfName } from "./types.js";

/** The part of a Kit `Collection<AttachmentRef>` the service uses. */
export interface RefCollectionLike {
  put(id: string, ref: AttachmentRef): void;
  delete(id: string): void;
  has(id: string): boolean;
  listResults(): ReadonlyArray<
    readonly [string, { readonly ok: true; readonly entity: AttachmentRef } | { readonly ok: false; readonly reason: string }]
  >;
}

/** The part of the persist attachment store the service uses. */
export interface BlobStoreLike {
  hasMany(hashes: ReadonlyArray<string>): Promise<ReadonlySet<string>>;
  get(hash: string): Promise<Uint8Array | undefined>;
  putMany(
    items: ReadonlyArray<{ readonly sha256: string; readonly bytes: Uint8Array }>,
  ): Promise<{ readonly added: ReadonlyArray<string>; readonly reused: ReadonlyArray<string> }>;
}

export interface ServiceDeps {
  /** The live collection, or undefined while it has not been opened (lazy open). */
  readonly current: () => RefCollectionLike | undefined;
  /** Open (and create) the collection. Called only before the first write. */
  readonly open: () => RefCollectionLike;
  readonly store: BlobStoreLike;
  readonly now: () => number;
  readonly replicaId: string;
  /** Whether the owner (a card, or the incident) exists in the live document. */
  readonly ownerExists: (ownerId: string) => boolean;
}

export interface PreparedAttachmentLike {
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly sha256: string;
  readonly bytes: Uint8Array;
}

export interface AttachmentEntry {
  readonly id: string;
  readonly ref: AttachmentRef;
}

export type AddResult =
  | { readonly status: "added"; readonly id: string; readonly ref: AttachmentRef }
  | { readonly status: "alreadyAttached"; readonly id: string }
  | { readonly status: "rejected"; readonly code: "TooMany" | "NoOwner"; readonly message: string };

export interface ExportItem {
  readonly sha256: string;
  readonly name: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

export type ExportPayloads =
  | { readonly ok: true; readonly items: ReadonlyArray<ExportItem>; readonly omittedCount: number; readonly totalBytes: number }
  | { readonly ok: false; readonly code: "TooMany" | "TotalTooLarge"; readonly message: string };

export class AttachmentService {
  readonly #deps: ServiceDeps;

  constructor(deps: ServiceDeps) {
    this.#deps = deps;
  }

  /** Every valid reference whose owner exists, sorted by id. One `listResults()` call. */
  list(ownerId?: string): ReadonlyArray<AttachmentEntry> {
    const refs = this.#deps.current();
    if (refs === undefined) return [];
    const out: AttachmentEntry[] = [];
    // One owner check per distinct owner (the document does not change during this synchronous read).
    const ownerKnown = new Map<string, boolean>();
    for (const [id, result] of refs.listResults()) {
      if (!result.ok) continue;
      const ref = result.entity;
      if (ownerId !== undefined && ref.ownerId !== ownerId) continue;
      let exists = ownerKnown.get(ref.ownerId);
      if (exists === undefined) {
        exists = this.#deps.ownerExists(ref.ownerId);
        ownerKnown.set(ref.ownerId, exists);
      }
      if (!exists) continue;
      out.push({ id, ref });
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  count(): number {
    return this.list().length;
  }

  async add(ownerId: string, prepared: PreparedAttachmentLike): Promise<AddResult> {
    if (!this.#deps.ownerExists(ownerId)) {
      return { status: "rejected", code: "NoOwner", message: "This card or report no longer exists." };
    }
    const id = attachmentRefId(ownerId, prepared.sha256);
    const existing = this.#deps.current();
    if (existing !== undefined && existing.has(id)) return { status: "alreadyAttached", id };
    if (this.count() >= MAX_ATTACHMENTS_PER_DOCUMENT) {
      return { status: "rejected", code: "TooMany", message: tooManyMessage() };
    }
    await this.#deps.store.putMany([{ sha256: prepared.sha256, bytes: prepared.bytes }]);
    const ref: AttachmentRef = {
      ownerId,
      sha256: prepared.sha256,
      name: prepared.name,
      mime: canonicalMimeOf(prepared.name) ?? prepared.mime,
      size: prepared.size,
      createdAt: this.#deps.now(),
      createdBy: this.#deps.replicaId,
    };
    this.#deps.open().put(id, ref);
    return { status: "added", id, ref };
  }

  /** Remove the reference only. The stored bytes are never touched. */
  remove(refId: string): void {
    this.#deps.current()?.delete(refId);
  }

  /** Which of the given hashes have bytes on this device (existence only). */
  async availability(hashes: ReadonlyArray<string>): Promise<ReadonlySet<string>> {
    if (hashes.length === 0) return new Set();
    return this.#deps.store.hasMany([...new Set(hashes)]);
  }

  /**
   * Read the stored bytes of a reference, verified: size, SHA-256 and sniffed family must
   * all agree, otherwise the bytes are treated exactly like missing bytes (`undefined`).
   */
  async readBytes(ref: AttachmentRef): Promise<Uint8Array | undefined> {
    const bytes = await this.#deps.store.get(ref.sha256);
    if (bytes === undefined || bytes.length !== ref.size) return undefined;
    if ((await sha256Hex(bytes)) !== ref.sha256) return undefined;
    const family = familyOfName(ref.name);
    if (family === undefined || !kindMatchesFamily(sniffKind(bytes), family)) return undefined;
    return bytes;
  }

  /** Blobs of the live references for a version 2 capsule, or a typed limit failure. */
  async exportPayloads(): Promise<ExportPayloads> {
    const entries = this.list();
    if (entries.length > MAX_ATTACHMENTS_PER_DOCUMENT) {
      return { ok: false, code: "TooMany", message: tooManyReferencesMessage(entries.length) };
    }
    const byHash = new Map<string, AttachmentRef>();
    for (const { ref } of entries) {
      if (!byHash.has(ref.sha256)) byHash.set(ref.sha256, ref);
    }
    const items: ExportItem[] = [];
    const available = new Set<string>();
    let totalBytes = 0;
    for (const [hash, ref] of byHash) {
      const bytes = await this.readBytes(ref);
      if (bytes === undefined) continue;
      totalBytes += bytes.length;
      if (totalBytes > MAX_CAPSULE_ATTACHMENT_BYTES) {
        return { ok: false, code: "TotalTooLarge", message: totalTooLargeMessage(totalBytes) };
      }
      available.add(hash);
      items.push({ sha256: hash, name: ref.name, mime: canonicalMimeOf(ref.name) ?? ref.mime, bytes });
    }
    const omittedCount = entries.filter(({ ref }) => !available.has(ref.sha256)).length;
    return { ok: true, items, omittedCount, totalBytes };
  }
}
