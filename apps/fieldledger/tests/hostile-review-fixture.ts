/**
 * The hostile capsule of AC-ATT-010-14 (task 13.5): 3,000 attachment references to ONE owner (the incident), built with the real
 * Kit and the real capsule encoder. Shared by the unit test and the Chromium spec.
 *
 * The references use a small set of four distinct hashes (three delivered files, one whose content is not included), so
 * every expected number below is computed here from the inputs and not read back from the app. Reference ids are not
 * derived from owner and hash (the schema does not require it), which is what lets one owner hold 3,000 references.
 *
 * Building 3,000 records through one `Collection.put` loop is quadratic in the Kit (about 68 s measured, a fixture cost,
 * not a feature cost), so the records are written by 150 small replicas merged pairwise. The merged state is an ordinary valid state.
 */
import { encodeCapsule } from "@ghostsync/capsule";
import { sha256Hex } from "@ghostsync/attachments";
import { textBytes } from "@ghostsync/attachments/testing";
import { createKit, type Replica } from "@ghostsync/kit";
import { incidentAdapter } from "../src/model/adapters.js";
import { EVIDENCE_OWNER_ID, attachmentAdapter } from "../src/model/attachments.js";

export const HOSTILE_COUNT = 3000;
export const HOSTILE_OWNER = EVIDENCE_OWNER_ID;
const SHARDS = 150;
const MISSING_HASH = "9".repeat(64);
const MISSING_SIZE = 10;

export interface HostileCapsule {
  readonly bytes: Uint8Array;
  readonly updateBytes: number;
  readonly boardId: string;
  readonly expected: {
    readonly references: number;
    readonly uniqueBlobs: number;
    readonly totalBytes: number;
    readonly contentNotIncluded: number;
    readonly rendered: number;
    readonly hidden: number;
    readonly overflowLine: string;
    readonly firstName: string;
    readonly lastShownName: string;
  };
}

export async function buildHostileCapsule(boardId: string): Promise<HostileCapsule> {
  const files = await Promise.all(
    ["a", "b", "c"].map(async (ch, i) => {
      const bytes = textBytes(`${ch.repeat(40 + 20 * i)}\n`);
      return { sha256: await sha256Hex(bytes), name: `${ch}.txt`, mime: "text/plain", bytes };
    }),
  );
  const hashes = [...files.map((f) => f.sha256), MISSING_HASH];
  const sizes = [...files.map((f) => f.bytes.length), MISSING_SIZE];
  const kit = createKit();
  let layer: Replica[] = [];
  let missing = 0;
  const per = HOSTILE_COUNT / SHARDS;
  for (let s = 0; s < SHARDS; s += 1) {
    const shard = kit.createReplica(boardId);
    if (s === 0) shard.collection(incidentAdapter).put(HOSTILE_OWNER, { title: "Hostile", location: "", severity: "high", status: "open", notes: "" });
    const refs = shard.collection(attachmentAdapter);
    for (let i = s * per; i < (s + 1) * per; i += 1) {
      const h = i % 4;
      if (h === 3) missing += 1;
      refs.put(`hostile-ref-${String(i).padStart(4, "0")}`, {
        ownerId: HOSTILE_OWNER,
        sha256: hashes[h] ?? "",
        name: `file-${String(i).padStart(4, "0")}.txt`,
        mime: "text/plain",
        size: sizes[h] ?? 1,
        createdAt: 1,
        createdBy: "peer",
      });
    }
    layer.push(shard);
  }
  // Merge pairwise (a tree), which is much cheaper than folding every shard into one growing replica.
  while (layer.length > 1) {
    const next: Replica[] = [];
    for (let k = 0; k < layer.length; k += 2) {
      const a = layer[k] as Replica;
      const b = layer[k + 1];
      if (b !== undefined) {
        if (!a.applyUpdate(b.exportState()).ok) throw new Error("fixture shards did not merge");
        b.destroy();
      }
      next.push(a);
    }
    layer = next;
  }
  const target = layer[0] as Replica;
  const update = target.exportState();
  const bytes = await encodeCapsule({ app: "fieldledger", documentId: boardId, update, attachments: files });
  target.destroy();
  return {
    bytes,
    updateBytes: update.bytes.length,
    boardId,
    expected: {
      references: HOSTILE_COUNT,
      uniqueBlobs: files.length,
      totalBytes: files.reduce((n, f) => n + f.bytes.length, 0),
      contentNotIncluded: missing,
      rendered: 100,
      hidden: HOSTILE_COUNT - 100,
      overflowLine: `and ${HOSTILE_COUNT - 100} more attachments not listed here`,
      firstName: "file-0000.txt",
      lastShownName: "file-0099.txt",
    },
  };
}
