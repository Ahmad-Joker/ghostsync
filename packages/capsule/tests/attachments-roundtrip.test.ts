import { describe, expect, it } from "vitest";
import { createKit } from "@ghostsync/kit";
import { decodeAnyCapsule, decodeCapsule, encodeCapsule, isCapsuleError } from "../src/index.js";
import { APP, DOC, capsuleOf, rejection } from "./helpers.js";
import { attachmentOf, manifestOf, payloadOf, replicaWithEntries, sampleFiles, sha, sizedPng, v2Capsule } from "./attachments-helpers.js";

describe("capsule version 2: round trip", () => {
  it("writes version byte 2 with the documented layout and keys", async () => {
    const replica = replicaWithEntries();
    const bytes = await v2Capsule(sampleFiles(), replica);
    expect(Array.from(bytes.subarray(0, 7))).toEqual([0x47, 0x53, 0x43, 0x41, 0x50, 0x00, 0x02]);
    const metaLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(7, false);
    const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(11, 11 + metaLength))) as Record<string, unknown>;
    expect(Object.keys(meta)).toEqual(["formatVersion", "app", "documentId", "updateByteLength", "sha256", "createdAt", "attachments"]);
    expect(meta["formatVersion"]).toBe(2);
    const update = replica.exportState().bytes;
    expect(bytes.length).toBe(11 + metaLength + update.length + payloadOf(bytes).length);
  });

  it("returns the exact bytes, names, MIME types and update that were encoded", async () => {
    const files = sampleFiles();
    const replica = replicaWithEntries({ a: "1", b: "2" });
    const decoded = await decodeAnyCapsule(await v2Capsule(files, replica));
    expect(decoded.metadata.formatVersion).toBe(2);
    expect(decoded.attachments).toHaveLength(3);
    for (const file of files) {
      const got = decoded.attachments.find((a) => a.sha256 === file.sha256);
      expect(got?.name).toBe(file.name);
      expect(got?.bytes).toEqual(file.bytes);
      expect(got?.size).toBe(file.bytes.length);
    }
    expect(decoded.attachments.map((a) => a.mime).sort()).toEqual(["application/json", "image/png", "text/plain"]);
    const target = createKit().createReplica(DOC);
    expect(target.applyUpdate({ documentId: DOC, kind: "full", bytes: decoded.update }).ok).toBe(true);
    expect(target.getState()).toEqual(replica.getState());
  });

  it("sorts the manifest by hash and is deterministic for any input order", async () => {
    const files = sampleFiles();
    const replica = replicaWithEntries();
    const createdAt = "2026-01-01T00:00:00.000Z";
    const encode = (list: typeof files) =>
      encodeCapsule({ app: APP, documentId: DOC, createdAt, update: replica.exportState(), attachments: list });
    const a = await encode(files);
    const b = await encode([...files].reverse());
    expect(a).toEqual(b);
    const hashes = manifestOf(a).map((m) => m.sha256);
    expect(hashes).toEqual([...hashes].sort());
    let offset = 0;
    for (const m of manifestOf(a)) {
      expect(m.offset).toBe(offset);
      offset += m.size;
    }
  });

  it.each([1, 2, 7, 20])("round-trips %i attachments of mixed sizes", async (count) => {
    const files = Array.from({ length: count }, (_, i) => attachmentOf(`file-${i}.png`, sizedPng(60 + i * 97, i + 1)));
    const decoded = await decodeAnyCapsule(await v2Capsule(files));
    expect(decoded.attachments).toHaveLength(count);
    for (const file of files) {
      expect(decoded.attachments.find((a) => a.sha256 === file.sha256)?.bytes).toEqual(file.bytes);
    }
  });

  it("round-trips a one-byte text file", async () => {
    const one = attachmentOf("a.txt", new TextEncoder().encode("x"));
    const decoded = await decodeAnyCapsule(await v2Capsule([one]));
    expect(decoded.attachments[0]?.bytes).toEqual(one.bytes);
  });

  it("round-trips a file of exactly 5 MiB", async () => {
    const big = attachmentOf("big.png", sizedPng(5 * 1024 * 1024));
    const decoded = await decodeAnyCapsule(await v2Capsule([big]));
    expect(decoded.attachments[0]?.size).toBe(5 * 1024 * 1024);
    expect(decoded.attachments[0]?.sha256).toBe(sha(big.bytes));
  });

  it("encoder with attachments absent or empty returns the version 1 bytes", async () => {
    const replica = replicaWithEntries();
    const createdAt = "2026-01-01T00:00:00.000Z";
    const plain = await encodeCapsule({ app: APP, documentId: DOC, createdAt, update: replica.exportState() });
    expect(await encodeCapsule({ app: APP, documentId: DOC, createdAt, update: replica.exportState(), attachments: [] })).toEqual(plain);
    expect(plain[6]).toBe(1);
    expect(await capsuleOf(replica)).toHaveLength(plain.length);
  });

  it("a merged reference named a.txt with MIME text/markdown exports as manifest mime text/plain and decodes", async () => {
    const bytes = new TextEncoder().encode("same bytes under two names");
    const decoded = await decodeAnyCapsule(await v2Capsule([{ sha256: sha(bytes), name: "a.txt", mime: "text/markdown", bytes }]));
    expect(decoded.attachments[0]?.mime).toBe("text/plain");
    expect(manifestOf(await v2Capsule([{ sha256: sha(bytes), name: "a.txt", mime: "text/markdown", bytes }]))[0]?.mime).toBe("text/plain");
  });

  it("a nested sha256 key in the manifest does not confuse the checksum placeholder", async () => {
    const bytes = await v2Capsule(sampleFiles());
    await expect(decodeAnyCapsule(bytes)).resolves.toBeDefined();
  });

  it("encoder rejects mismatched hashes, unsanitized names, unsupported names and duplicates (programmer errors)", async () => {
    const replica = replicaWithEntries();
    const good = attachmentOf("a.txt", new TextEncoder().encode("hello"));
    const encode = (att: unknown[]) =>
      encodeCapsule({ app: APP, documentId: DOC, update: replica.exportState(), attachments: att as never });
    await expect(encode([{ ...good, sha256: "0".repeat(64) }])).rejects.toBeInstanceOf(TypeError);
    await expect(encode([{ ...good, name: "../a.txt" }])).rejects.toBeInstanceOf(TypeError);
    await expect(encode([{ ...good, name: "a.exe" }])).rejects.toBeInstanceOf(TypeError);
    await expect(encode([good, good])).rejects.toBeInstanceOf(TypeError);
    await expect(encode([{ ...good, bytes: new Uint8Array(0), sha256: sha(new Uint8Array(0)) }])).rejects.toBeInstanceOf(TypeError);
    await expect(encode([{ ...good, sha256: "ABC" }])).rejects.toBeInstanceOf(TypeError);
    await expect(encode("not-an-array" as never)).rejects.toBeInstanceOf(TypeError);
  });

  it("the v1 decoder still decodes a version 1 capsule next to version 2 support", async () => {
    const replica = replicaWithEntries();
    const v1 = await capsuleOf(replica);
    const decoded = await decodeCapsule(v1);
    expect(decoded.metadata.formatVersion).toBe(1);
    expect(isCapsuleError(await rejection(decodeCapsule(await v2Capsule())), "UnsupportedVersion")).toBe(true);
  });
});
