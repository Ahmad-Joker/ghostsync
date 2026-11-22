import { encodeCapsule } from "@ghostsync/capsule";
import { createKit } from "@ghostsync/kit";
import { QR_MAX_CAPSULE_BYTES } from "@ghostsync/qr-transfer";
import { describe, expect, it } from "vitest";
import { openDevice, writeSyntheticRefs } from "./attachment-seams.js";

describe("AC-ATT-009-7 the smallest reference-bearing version 1 capsule", () => {
  it("one reference, no file bytes: above the QR bound, refused as OversizedRaw by the QR source with nothing applied or stored", async () => {
    const sender = createKit().createReplica("test-board");
    writeSyntheticRefs(sender, "card-1", 1);
    const bytes = await encodeCapsule({ app: "patchboard", documentId: "test-board", update: sender.exportState() });
    expect(bytes[6]).toBe(1);
    expect(bytes.length).toBeGreaterThan(QR_MAX_CAPSULE_BYTES);
    const d = await openDevice();
    await d.c.importBytes(bytes, "qr");
    expect(d.c.importView?.state).toBe("rejected");
    expect(d.c.importView?.code).toBe("OversizedRaw");
    expect(d.calls.apply).toBe(0);
    expect(d.store.putCalls + d.store.stageCalls).toBe(0);
  });
});
