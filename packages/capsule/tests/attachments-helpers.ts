/** Shared helpers for the attachment capsule tests (not a test file). */
import { createHash } from "node:crypto";
import { createKit } from "@ghostsync/kit";
import type { ApplyOutcome, Replica, State } from "@ghostsync/kit";
import { bytesOfSize, jsonBytes, padTo, pdfBytes, pngBytes, textBytes } from "@ghostsync/attachments/testing";
import { encodeCapsule } from "../src/index.js";
import type { EncodeAttachment, PersistTarget } from "../src/index.js";
import { APP, DOC } from "./helpers.js";

export function sha(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export interface Blob2 {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export function attachmentOf(name: string, bytes: Uint8Array): EncodeAttachment {
  return { sha256: sha(bytes), name, bytes };
}

/** Three small distinct valid files. */
export function sampleFiles(): EncodeAttachment[] {
  return [attachmentOf("photo.png", pngBytes()), attachmentOf("notes.txt", textBytes()), attachmentOf("data.json", jsonBytes())];
}

export function replicaWithEntries(entries: Record<string, string> = { k: "v" }, doc = DOC): Replica {
  const r = createKit().createReplica(doc);
  for (const [k, v] of Object.entries(entries)) r.set(k, v);
  return r;
}

export async function v2Capsule(files: ReadonlyArray<EncodeAttachment> = sampleFiles(), replica: Replica = replicaWithEntries(), app = APP): Promise<Uint8Array> {
  return encodeCapsule({ app, documentId: replica.documentId, update: replica.exportState(), attachments: files });
}

interface Parts {
  readonly metaText: string;
  readonly update: Uint8Array;
  readonly payload: Uint8Array;
}

function split(bytes: Uint8Array): Parts {
  const metaLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(7, false);
  const metaText = new TextDecoder().decode(bytes.subarray(11, 11 + metaLength));
  const meta = JSON.parse(metaText) as { updateByteLength: number };
  const updateEnd = 11 + metaLength + meta.updateByteLength;
  return { metaText, update: bytes.slice(11 + metaLength, updateEnd), payload: bytes.slice(updateEnd) };
}

export function sealRaw(version: number, metaText: string, update: Uint8Array, payload: Uint8Array): Uint8Array {
  const build = (text: string): Uint8Array => {
    const meta = new TextEncoder().encode(text);
    const out = new Uint8Array(11 + meta.length + update.length + payload.length);
    out.set([0x47, 0x53, 0x43, 0x41, 0x50, 0x00, version], 0);
    new DataView(out.buffer).setUint32(7, meta.length, false);
    out.set(meta, 11);
    out.set(update, 11 + meta.length);
    out.set(payload, 11 + meta.length + update.length);
    return out;
  };
  const zeroed = build(metaText.replace(/"sha256":"[0-9a-f]{64}"(?=,"createdAt")/, `"sha256":"${"0".repeat(64)}"`));
  const digest = sha(zeroed.subarray(7));
  return build(metaText.replace(/"sha256":"[0-9a-f]{64}"(?=,"createdAt")/, `"sha256":"${digest}"`));
}

/** Re-seal a version 2 capsule after editing its metadata object and/or payload (outer checksum recomputed). */
export function resealV2(
  bytes: Uint8Array,
  editMeta: (meta: Record<string, unknown>) => void,
  editPayload?: (payload: Uint8Array) => Uint8Array,
  version = 2,
): Uint8Array {
  const parts = split(bytes);
  const meta = JSON.parse(parts.metaText) as Record<string, unknown>;
  editMeta(meta);
  return sealRaw(version, JSON.stringify(meta), parts.update, editPayload === undefined ? parts.payload : editPayload(parts.payload));
}

/** Re-seal after editing the metadata JSON TEXT (to create repeated keys and other text-level defects). */
export function resealV2Text(bytes: Uint8Array, editText: (text: string) => string): Uint8Array {
  const parts = split(bytes);
  return sealRaw(2, editText(parts.metaText), parts.update, parts.payload);
}

export function manifestOf(bytes: Uint8Array): Array<{ sha256: string; size: number; offset: number; name: string; mime: string }> {
  const meta = JSON.parse(split(bytes).metaText) as { attachments: Array<{ sha256: string; size: number; offset: number; name: string; mime: string }> };
  return meta.attachments;
}

export function payloadOf(bytes: Uint8Array): Uint8Array {
  return split(bytes).payload;
}

export function sizedPng(size: number, seed = 1): Uint8Array {
  return padTo(pngBytes(), size, seed);
}

export { bytesOfSize, padTo, pdfBytes, pngBytes, textBytes, jsonBytes };

/** In-memory attachment sink with call spies; `exclusive` runs the callback and records its use. */
export class FakeSink {
  readonly store = new Map<string, Uint8Array>();
  readonly log: string[] = [];
  stageCalls = 0;
  rollbackCalls: string[][] = [];
  exclusiveCalls = 0;
  failStage: Error | undefined;
  failRollback = false;
  async exclusive<T>(run: () => Promise<T>): Promise<T> {
    this.exclusiveCalls++;
    this.log.push("exclusive:start");
    try {
      return await run();
    } finally {
      this.log.push("exclusive:end");
    }
  }
  async stage(items: ReadonlyArray<{ readonly sha256: string; readonly bytes: Uint8Array }>): Promise<{ added: string[]; reused: string[] }> {
    this.stageCalls++;
    this.log.push("stage");
    if (this.failStage !== undefined) throw this.failStage;
    const added: string[] = [];
    const reused: string[] = [];
    for (const item of items) {
      if (this.store.has(item.sha256)) reused.push(item.sha256);
      else {
        this.store.set(item.sha256, item.bytes.slice());
        added.push(item.sha256);
      }
    }
    return { added, reused };
  }
  async rollback(hashes: ReadonlyArray<string>): Promise<void> {
    this.log.push("rollback");
    this.rollbackCalls.push([...hashes]);
    if (this.failRollback) throw new Error("rollback failed");
    for (const h of hashes) this.store.delete(h);
  }
}

export interface Persisted {
  readonly target: PersistTarget;
  readonly calls: { apply: number; flush: number };
}

export function persistedTarget(
  replica: Replica,
  o: { readonly app?: string; readonly documentId?: string; readonly flushError?: Error; readonly applyThrows?: Error; readonly applyRejects?: boolean } = {},
): Persisted {
  const calls = { apply: 0, flush: 0 };
  const target: PersistTarget = {
    identity: { app: o.app ?? APP, documentId: o.documentId ?? replica.documentId },
    applyUpdate(carrier: unknown): ApplyOutcome {
      calls.apply++;
      if (o.applyThrows !== undefined) throw o.applyThrows;
      if (o.applyRejects === true) return { ok: false, reason: "malformedUpdate" };
      return replica.applyUpdate(carrier);
    },
    async flush(): Promise<void> {
      calls.flush++;
      if (o.flushError !== undefined) throw o.flushError;
    },
    getState(): State {
      return replica.getState();
    },
  };
  return { target, calls };
}
