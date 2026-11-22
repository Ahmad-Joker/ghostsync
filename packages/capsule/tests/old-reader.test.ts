import { describe, expect, it } from "vitest";
import { createKit } from "@ghostsync/kit";
import { decodeCapsule, importCapsuleInto, importCapsuleIntoPersisted, isCapsuleError } from "../src/index.js";
import { APP, DOC, rejection } from "./helpers.js";
import { persistedTarget, replicaWithEntries, v2Capsule } from "./attachments-helpers.js";

describe("AC-ATT-006-3 old readers treat a version 2 capsule as unsupported", () => {
  it("decodeCapsule: UnsupportedVersion, never misparsed", async () => {
    const bytes = await v2Capsule();
    const error = await rejection(decodeCapsule(bytes));
    expect(isCapsuleError(error, "UnsupportedVersion")).toBe(true);
    expect(isCapsuleError(error, "Malformed")).toBe(false);
  });

  it("importCapsuleInto: UnsupportedVersion and nothing applied", async () => {
    const target = createKit().createReplica(DOC);
    const before = target.getState();
    const error = await rejection(importCapsuleInto(target, await v2Capsule(), { app: APP }));
    expect(isCapsuleError(error, "UnsupportedVersion")).toBe(true);
    expect(target.getState()).toEqual(before);
  });

  it("importCapsuleIntoPersisted: UnsupportedVersion, zero apply and zero flush", async () => {
    const replica = replicaWithEntries();
    const { target, calls } = persistedTarget(replica);
    const error = await rejection(importCapsuleIntoPersisted(target, await v2Capsule()));
    expect(isCapsuleError(error, "UnsupportedVersion")).toBe(true);
    expect(calls).toEqual({ apply: 0, flush: 0 });
  });
});
