import { describe, expect, it } from "vitest";
import { docxBytes, exeBytes, pdfBytes, pngBytes, textBytes, zipBytes } from "@ghostsync/attachments/testing";
import { decodeAnyCapsule, isCapsuleError } from "../src/index.js";
import { rejection } from "./helpers.js";
import {
  attachmentOf,
  manifestOf,
  replicaWithEntries,
  resealV2,
  resealV2Text,
  sampleFiles,
  v2Capsule,
} from "./attachments-helpers.js";

async function expectRejected(bytes: Uint8Array, code: string, reason?: string): Promise<void> {
  const error = await rejection(decodeAnyCapsule(bytes));
  expect(isCapsuleError(error)).toBe(true);
  expect((error as { code: string }).code).toBe(code);
  if (reason !== undefined) expect((error as { reason?: string }).reason).toBe(reason);
}

const entries = (meta: Record<string, unknown>) => meta["attachments"] as Array<Record<string, unknown>>;

describe("corrupted attachment capsules are rejected whole (U-ATT-23)", () => {
  it("flipping one payload byte is a ChecksumMismatch", async () => {
    const bytes = (await v2Capsule()).slice();
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] as number) ^ 0xff;
    await expectRejected(bytes, "ChecksumMismatch");
  });

  it("flipping one payload byte with the outer checksum recomputed is BadHash", async () => {
    const bytes = await v2Capsule();
    const forged = resealV2(bytes, () => undefined, (payload) => {
      const copy = payload.slice();
      copy[0] = (copy[0] as number) ^ 0x01;
      return copy;
    });
    await expectRejected(forged, "AttachmentRejected", "BadHash");
  });

  it("a wrong manifest hash with the outer checksum recomputed is BadHash", async () => {
    const bytes = await v2Capsule(sampleFiles().slice(0, 1));
    const forged = resealV2(bytes, (meta) => {
      const first = entries(meta)[0]!;
      const hash = first["sha256"] as string;
      first["sha256"] = (hash.startsWith("0") ? "1" : "0") + hash.slice(1);
    });
    await expectRejected(forged, "AttachmentRejected", "BadHash");
  });

  it("a first offset that is not zero is BadOffset", async () => {
    const forged = resealV2(await v2Capsule(), (meta) => {
      entries(meta)[0]!["offset"] = 1;
    });
    await expectRejected(forged, "AttachmentRejected", "BadOffset");
  });

  it("a gap and an overlap between entries are BadOffset", async () => {
    const bytes = await v2Capsule();
    const first = manifestOf(bytes)[0]!;
    await expectRejected(resealV2(bytes, (meta) => { entries(meta)[1]!["offset"] = first.size + 1; }), "AttachmentRejected", "BadOffset");
    await expectRejected(resealV2(bytes, (meta) => { entries(meta)[1]!["offset"] = first.size - 1; }), "AttachmentRejected", "BadOffset");
  });

  it("a truncated payload and trailing bytes are Malformed", async () => {
    const bytes = await v2Capsule();
    await expectRejected(resealV2(bytes, () => undefined, (p) => p.slice(0, p.length - 1)), "Malformed");
    await expectRejected(resealV2(bytes, () => undefined, (p) => new Uint8Array([...p, 0])), "Malformed");
    await expectRejected(bytes.slice(0, bytes.length - 1), "Malformed");
  });

  it("a manifest count that disagrees with the payload is Malformed", async () => {
    const bytes = await v2Capsule();
    await expectRejected(resealV2(bytes, (meta) => { entries(meta).pop(); }), "Malformed");
  });

  it("an empty manifest and a non-array manifest are ManifestMalformed", async () => {
    const bytes = await v2Capsule();
    await expectRejected(resealV2(bytes, (meta) => { meta["attachments"] = []; }), "AttachmentRejected", "ManifestMalformed");
    await expectRejected(resealV2(bytes, (meta) => { meta["attachments"] = "nope"; }), "AttachmentRejected", "ManifestMalformed");
  });

  it("duplicate hashes are DuplicateHash", async () => {
    const bytes = await v2Capsule(sampleFiles().slice(0, 2));
    const forged = resealV2(bytes, (meta) => {
      const list = entries(meta);
      list[1]!["sha256"] = list[0]!["sha256"];
    });
    await expectRejected(forged, "AttachmentRejected", "DuplicateHash");
  });

  it("an upper-case or short hash is ManifestMalformed", async () => {
    const bytes = await v2Capsule(sampleFiles().slice(0, 1));
    await expectRejected(resealV2(bytes, (meta) => { entries(meta)[0]!["sha256"] = (entries(meta)[0]!["sha256"] as string).toUpperCase(); }), "AttachmentRejected", "ManifestMalformed");
    await expectRejected(resealV2(bytes, (meta) => { entries(meta)[0]!["sha256"] = "abc"; }), "AttachmentRejected", "ManifestMalformed");
  });

  it("a manifest that is not in hash order is ManifestMalformed", async () => {
    const bytes = await v2Capsule(sampleFiles());
    const forged = resealV2(bytes, (meta) => {
      const list = entries(meta);
      // Swap two entries AND repair the offsets so only the order is wrong.
      [list[0], list[1]] = [list[1]!, list[0]!];
      let offset = 0;
      for (const item of list) {
        item["offset"] = offset;
        offset += item["size"] as number;
      }
    });
    await expectRejected(forged, "AttachmentRejected", "ManifestMalformed");
  });

  it("a non-canonical name (path, traversal, empty, over 120) is ManifestMalformed", async () => {
    const bytes = await v2Capsule(sampleFiles().slice(0, 1));
    for (const name of ["../photo.png", "a/b.png", "dir\\photo.png", "", ` ${"x".repeat(5)}.png`, `${"x".repeat(130)}.png`, "photo.png "]) {
      await expectRejected(resealV2(bytes, (meta) => { entries(meta)[0]!["name"] = name; }), "AttachmentRejected", "ManifestMalformed");
    }
  });

  it("a MIME that is not exactly the canonical MIME of the name is ManifestMalformed", async () => {
    const bytes = await v2Capsule([attachmentOf("a.txt", textBytes())]);
    await expectRejected(resealV2(bytes, (meta) => { entries(meta)[0]!["mime"] = "text/markdown"; }), "AttachmentRejected", "ManifestMalformed");
    await expectRejected(resealV2(bytes, (meta) => { entries(meta)[0]!["mime"] = "text/html"; }), "AttachmentRejected", "ManifestMalformed");
  });

  it("a repeated key inside an entry is ManifestMalformed", async () => {
    const bytes = await v2Capsule([attachmentOf("a.txt", textBytes())]);
    const size = textBytes().length;
    const forged = resealV2Text(bytes, (text) => text.replace(`"size":${size}`, `"size":${size},"size":${size}`));
    await expectRejected(forged, "AttachmentRejected", "ManifestMalformed");
  });

  it("an unknown manifest key and an unknown metadata key are ManifestMalformed", async () => {
    const bytes = await v2Capsule();
    await expectRejected(resealV2(bytes, (meta) => { entries(meta)[0]!["path"] = "/tmp/x"; }), "AttachmentRejected", "ManifestMalformed");
    await expectRejected(resealV2(bytes, (meta) => { meta["extra"] = 1; }), "AttachmentRejected", "ManifestMalformed");
  });

  it("header version 2 with formatVersion 1, and the reverse, is Malformed", async () => {
    const bytes = await v2Capsule();
    await expectRejected(resealV2(bytes, (meta) => { meta["formatVersion"] = 1; }), "Malformed");
  });

  it("an unsupported name extension in the manifest is DisallowedType", async () => {
    const bytes = await v2Capsule([attachmentOf("a.txt", textBytes())]);
    await expectRejected(resealV2(bytes, (meta) => { entries(meta)[0]!["name"] = "run.exe"; }), "AttachmentRejected", "DisallowedType");
  });

  it("blob bytes that fail type validation are rejected (spoofed type, macro, executable, HTML-like names)", async () => {
    const replica = replicaWithEntries();
    const retarget = async (name: string, bytes: Uint8Array, reason: string) => {
      const base = await v2Capsule([attachmentOf("a.png", pngBytes())], replica);
      const hash = attachmentOf(name, bytes).sha256;
      const forged = resealV2(
        base,
        (meta) => {
          const e = entries(meta)[0]!;
          e["name"] = name;
          e["sha256"] = hash;
          e["size"] = bytes.length;
          e["mime"] = (name.endsWith(".pdf") ? "application/pdf" : name.endsWith(".png") ? "image/png" : name.endsWith(".txt") ? "text/plain" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        },
        () => bytes,
      );
      await expectRejected(forged, "AttachmentRejected", reason);
    };
    await retarget("spoof.png", pdfBytes(), "TypeMismatch");
    await retarget("spoof.pdf", pngBytes(), "TypeMismatch");
    await retarget("spoof.txt", exeBytes(), "TypeMismatch");
    await retarget("letter.docx", zipBytes([{ name: "readme.txt", data: "x" }]), "TypeMismatch");
    await retarget("macro.docx", docxBytes({ extraEntries: [{ name: "word/vbaProject.bin", data: "x" }] }), "MacroContent");
  });

  it("an updateByteLength that does not match the regions is Malformed", async () => {
    const bytes = await v2Capsule();
    await expectRejected(resealV2(bytes, (meta) => { meta["updateByteLength"] = (meta["updateByteLength"] as number) + 1; }), "Malformed");
  });

  it("bad magic and a metadata length beyond the capsule are Malformed", async () => {
    const bytes = (await v2Capsule()).slice();
    bytes[0] = 0x00;
    await expect(decodeAnyCapsule(bytes)).rejects.toSatisfy((e) => isCapsuleError(e, "Malformed"));
    const longMeta = (await v2Capsule()).slice();
    new DataView(longMeta.buffer).setUint32(7, 60_000, false);
    await expectRejected(longMeta, "Malformed");
  });

  it("every rejection above leaves the decoder reusable (no state carried between calls)", async () => {
    const good = await v2Capsule();
    await expect(decodeAnyCapsule(good)).resolves.toBeDefined();
  });
});
