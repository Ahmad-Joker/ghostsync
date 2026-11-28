/**
 * U-ATT-61 (AC-ATT-017-6): exported update bytes are byte-identical before and
 * after the `listResults` optimization. The sha256 constants below were recorded
 * on the UNMODIFIED Kit (task 13.1/13.2) and must never be edited to match a change.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { CollectionImpl, createKit, type CollectionHost } from "../src/index.js";
import { RECORDS_MAP } from "../src/keys.js";
import { BASELINE_DOCUMENT_ID, baselineFullStateBytes } from "./fixtures/baseline-ab37419.js";
import { incidentAdapter, type Incident } from "./fixtures/adapters.js";

const DOC_UPDATE_SHA256 = "eba90363b2a0251f8fd759e41ca194459b45d3a088b8aed4e39b1d9ba983804d";
const REPLICA_EXPORT_SHA256 = "eba90363b2a0251f8fd759e41ca194459b45d3a088b8aed4e39b1d9ba983804d";
const REPLICA_DIFF_SHA256 = "eba90363b2a0251f8fd759e41ca194459b45d3a088b8aed4e39b1d9ba983804d";
const BASELINE_FIXTURE_SHA256 = "c97fdce8cfee2efd2d21890bcb4058adc237a56226ad1ab3e840eb9c40828695";

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function incident(i: number): Incident {
  const severities = ["low", "medium", "high"] as const;
  return {
    title: `incident ${i}`,
    severity: severities[i % 3] as Incident["severity"],
    reportedAt: 1_000 + i,
    resolved: i % 2 === 0,
    notes: i % 5 === 0 ? null : `note ${i}`,
  };
}

/** Deterministic document: fixed clientID, fixed operation order. */
function fixedDocument(): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = 4_242;
  const host: CollectionHost = {
    recordsMap: () => doc.getMap<unknown>(RECORDS_MAP),
    transactLocal: (fn) => doc.transact(fn, "local"),
  };
  const collection = new CollectionImpl<Incident>(host, incidentAdapter);
  collection.open();
  for (let i = 0; i < 25; i++) collection.put(`inc-${i}`, incident(i));
  collection.put("inc-3", { ...incident(3), title: "edited", resolved: true });
  collection.delete("inc-4");
  return doc;
}

describe("U-ATT-61 exported bytes are unchanged by listResults and by the optimization", () => {
  it("a fixed document exports the recorded update bytes, before and after list calls", () => {
    const doc = fixedDocument();
    const host: CollectionHost = {
      recordsMap: () => doc.getMap<unknown>(RECORDS_MAP),
      transactLocal: (fn) => doc.transact(fn, "local"),
    };
    const collection = new CollectionImpl<Incident>(host, incidentAdapter);
    expect(sha256(Y.encodeStateAsUpdate(doc))).toBe(DOC_UPDATE_SHA256);
    expect(collection.listResults()).toHaveLength(24);
    expect(collection.list()).toHaveLength(24);
    expect(sha256(Y.encodeStateAsUpdate(doc))).toBe(DOC_UPDATE_SHA256);
  });

  it("a replica restored from the fixed bytes exports the recorded state and diff bytes", () => {
    const seed = Y.encodeStateAsUpdate(fixedDocument());
    const replica = createKit().createReplica("doc-list-results-bytes", seed);
    try {
      const collection = replica.collection(incidentAdapter);
      expect(sha256(replica.exportState().bytes)).toBe(REPLICA_EXPORT_SHA256);
      const empty = createKit().createReplica("doc-list-results-bytes");
      try {
        const diff = replica.exportDiff(empty.exportStateVector());
        if (!diff.ok) throw new Error("expected a diff");
        expect(sha256(diff.update.bytes)).toBe(REPLICA_DIFF_SHA256);
      } finally {
        empty.destroy();
      }
      expect(collection.listResults()).toHaveLength(24);
      expect(sha256(replica.exportState().bytes)).toBe(REPLICA_EXPORT_SHA256);
    } finally {
      replica.destroy();
    }
  });

  it("the existing baseline golden fixture bytes are unchanged and still restore", () => {
    const bytes = baselineFullStateBytes();
    expect(sha256(bytes)).toBe(BASELINE_FIXTURE_SHA256);
    const replica = createKit().createReplica(BASELINE_DOCUMENT_ID, bytes);
    try {
      expect(replica.get("alpha")).toBe(1);
    } finally {
      replica.destroy();
    }
  });
});
