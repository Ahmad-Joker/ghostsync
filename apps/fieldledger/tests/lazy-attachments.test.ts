import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pdfBytes } from "@ghostsync/attachments/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checklistItemAdapter, incidentAdapter } from "../src/model/adapters.js";
import { attachmentAdapter } from "../src/model/attachments.js";
import { MemStore, openDevice, prepared, settle, writeSyntheticRefs, type Device } from "./attachment-seams.js";

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));
const FIXTURE_INCIDENT = "prefeature-incident";
const FIXED_NOW = "2026-01-01T00:00:00.000Z";
const attachmentOpens = (d: Device): number => d.opened.filter((a) => a === attachmentAdapter).length;

afterEach(() => {
  vi.useRealTimers();
});

describe("U-ATT-54 lazy attachment collection and byte identity of attachment-free incidents (FieldLedger)", () => {
  it("opening a persisted attachment-free incident opens no attachment collection and writes nothing", async () => {
    const seed = fixture("prefeature-incident.state");
    const d = await openDevice(FIXTURE_INCIDENT, null, new MemStore(), { seed });
    expect(attachmentOpens(d)).toBe(0);
    expect(d.opened).toContain(incidentAdapter);
    expect(d.opened).toContain(checklistItemAdapter);
    expect(d.calls).toEqual({ apply: 0, flush: 0 });
    expect(d.store.putCalls + d.store.stageCalls).toBe(0);
    expect(d.c.attachmentCount).toBe(0);
    expect(d.replica.exportState().bytes).toEqual(seed);
  });

  it("the exported capsule is byte-equal to the checked-in pre-feature fixture (HEAD 34165cd)", async () => {
    const seed = fixture("prefeature-incident.state");
    const d = await openDevice(FIXTURE_INCIDENT, null, new MemStore(), { seed });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(FIXED_NOW));
    const built = await d.c.buildCapsule("export");
    const expected = fixture("prefeature-incident.gscap");
    expect(built?.bytes.length).toBe(expected.length);
    expect(Buffer.from(built?.bytes ?? new Uint8Array()).equals(Buffer.from(expected))).toBe(true);
    expect(built?.bytes[6]).toBe(1);
    expect(attachmentOpens(d)).toBe(0);
    expect(d.replica.exportState().bytes).toEqual(seed);
  });

  it("the first evidence opens the attachment collection once; later evidence reuses it", async () => {
    const d = await openDevice();
    expect(attachmentOpens(d)).toBe(0);
    await d.c.attachEvidence([await prepared("a.pdf", pdfBytes())]);
    expect(attachmentOpens(d)).toBe(1);
    await d.c.attachEvidence([await prepared("b.txt", new TextEncoder().encode("b\n"))]);
    expect(attachmentOpens(d)).toBe(1);
  });

  it("an incident whose state already holds evidence lists it at session open (the probe finds it)", async () => {
    const sender = await openDevice("shared-inc");
    await sender.c.attachEvidence([await prepared("a.pdf", pdfBytes())]);
    const d = await openDevice("shared-inc", null, new MemStore(), { seed: sender.replica.exportState().bytes });
    expect(d.c.attachmentCount).toBe(1);
    expect(attachmentOpens(d)).toBe(1);
    expect(d.calls.flush).toBe(0);
    await settle();
    expect(d.c.attachmentViews.map((v) => [v.name, v.available])).toEqual([["a.pdf", false]]);
  });

  it("an incident whose evidence references were all removed does not open the collection", async () => {
    const sender = await openDevice("shared-inc");
    await sender.c.attachEvidence([await prepared("a.pdf", pdfBytes())]);
    expect(sender.c.removeAttachmentRef(sender.c.attachmentViews[0]?.id ?? "")).toBe(true);
    const d = await openDevice("shared-inc", null, new MemStore(), { seed: sender.replica.exportState().bytes });
    expect(d.c.attachmentCount).toBe(0);
    expect(attachmentOpens(d)).toBe(0);
  });

  it("recovery session (not mutable): counts and lists come from the probe, the live collection is never opened, writes are refused", async () => {
    const d = await openDevice();
    d.close.fail = true;
    await d.c.changeIncident();
    expect(d.c.phase).toBe("recovery");
    writeSyntheticRefs(d.replica, 2);
    d.c.refresh();
    expect(d.c.attachmentCount).toBe(2);
    expect(d.c.attachmentViews.map((v) => v.name)).toEqual(["file-0000.txt", "file-0001.txt"]);
    expect(attachmentOpens(d)).toBe(0);
    const refused = await d.c.attachEvidence([await prepared("a.pdf", pdfBytes())]);
    expect(refused.ok).toBe(false);
    expect(d.c.removeAttachmentRef(d.c.attachmentViews[0]?.id ?? "")).toBe(false);
    expect(d.store.putCalls).toBe(0);
    expect(d.c.attachmentCount).toBe(2);
    expect(attachmentOpens(d)).toBe(0);
  });
});
