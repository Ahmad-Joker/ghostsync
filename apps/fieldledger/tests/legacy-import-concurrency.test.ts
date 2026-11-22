import { describe, expect, it } from "vitest";
import { encodeCapsule } from "@ghostsync/capsule";
import { createKit } from "@ghostsync/kit";
import { checklistItemAdapter, incidentAdapter } from "../src/model/adapters.js";
import { readModel } from "../src/model/read-model.js";
import { SessionController } from "../src/session/session-controller.js";

/**
 * Regression for AC-ATT-010-10 / D-ATT-9: the version 1 `importFile` path keeps its behavior from HEAD 34165cd.
 * At HEAD there is no refusal of a second call and no generation check, so concurrent calls both run to the end and a
 * result that arrives after the session was dropped is still recorded. The expected traces below were recorded by running
 * this same test against the HEAD controller.
 */
const DOC = "inc-2026-0042";

interface Seams {
  phase: string;
  session: unknown;
  documentId: string;
  incidents: unknown;
  items: unknown;
  dropSession(): void;
}

async function capsuleBytes(text: string): Promise<Uint8Array> {
  const r = createKit().createReplica(DOC);
  try {
    r.collection(checklistItemAdapter).put("ci-" + text, { text, done: false, sortKey: 1024, createdBy: "peer", createdAt: 1 });
    return await encodeCapsule({ app: "fieldledger", documentId: DOC, update: r.exportState() });
  } finally {
    r.destroy();
  }
}

function rig(trace: string[]): { c: SessionController; drop: () => void } {
  const kitReplica = createKit().createReplica(DOC);
  const incidents = kitReplica.collection(incidentAdapter);
  const items = kitReplica.collection(checklistItemAdapter);
  const c = new SessionController({} as Storage, () => trace.push(`notify:${c.importView?.state ?? "none"}`), () => undefined);
  const s = c as unknown as Seams;
  s.phase = "ready";
  s.documentId = DOC;
  s.incidents = incidents;
  s.items = items;
  c.model = readModel(incidents, items);
  s.session = {
    identity: { app: "fieldledger", documentId: DOC, replicaId: "r1" },
    applyUpdate: (carrier: Parameters<typeof kitReplica.applyUpdate>[0]) => {
      trace.push("applyUpdate");
      return kitReplica.applyUpdate(carrier);
    },
    flush: () => {
      trace.push("flush");
      return Promise.resolve();
    },
  };
  return { c, drop: () => s.dropSession() };
}

/** A hand-made file (only `size` and `arrayBuffer`, like the PatchBoard fake-file tests) whose read is released by hand. */
function delayedFile(name: string, bytes: Uint8Array, trace: string[]): { file: File; release: () => void } {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((res) => {
    release = res;
  });
  const file = {
    size: bytes.length,
    arrayBuffer: async (): Promise<ArrayBuffer> => {
      trace.push(`read:${name}`);
      await gate;
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    },
  } as unknown as File;
  return { file, release: () => release() };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function twoConcurrent(): Promise<string[]> {
  const trace: string[] = [];
  const { c } = rig(trace);
  const a = delayedFile("A", await capsuleBytes("first"), trace);
  const b = delayedFile("B", await capsuleBytes("second"), trace);
  const pa = c.importFile(a.file);
  trace.push(`after-call-A:${c.importView?.state}`);
  const pb = c.importFile(b.file);
  trace.push(`after-call-B:${c.importView?.state}`);
  a.release();
  b.release();
  await Promise.all([pa, pb]);
  await tick();
  trace.push(`final:${c.importView?.state}:${c.model?.items.length ?? "no-model"}`);
  return trace;
}

async function droppedMidImport(): Promise<string[]> {
  const trace: string[] = [];
  const { c, drop } = rig(trace);
  const a = delayedFile("A", await capsuleBytes("first"), trace);
  const pa = c.importFile(a.file);
  drop();
  trace.push(`dropped:${c.importView?.state}`);
  a.release();
  await pa;
  await tick();
  trace.push(`final:${c.importView?.state}`);
  return trace;
}

const EXPECTED_CONCURRENT: string[] = ["notify:importing","read:A","after-call-A:importing","notify:importing","read:B","after-call-B:importing","applyUpdate","flush","notify:importing","notify:applied-saved","applyUpdate","flush","notify:applied-saved","notify:applied-saved","final:applied-saved:2"];
const EXPECTED_DROPPED: string[] = ["notify:importing","read:A","dropped:importing","applyUpdate","flush","notify:applied-saved","final:applied-saved"];

describe("version 1 importFile keeps its HEAD 34165cd behavior (AC-ATT-010-10)", () => {
  it("two concurrent version 1 imports: call/state sequence", async () => {
    const t = await twoConcurrent();
    expect(t).toEqual(EXPECTED_CONCURRENT);
  });
  it("a version 1 import whose session is dropped during the read: call/state sequence", async () => {
    const t = await droppedMidImport();
    expect(t).toEqual(EXPECTED_DROPPED);
  });
});
