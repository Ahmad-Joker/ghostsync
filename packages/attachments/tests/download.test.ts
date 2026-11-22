import { describe, expect, it, vi } from "vitest";
import type { AttachmentRef } from "../src/index.js";
import { downloadAttachment, downloadTypeFor, type DownloadDeps } from "../src/browser.js";
import { docxBytes, jpegBytes, pdfBytes, pngBytes, textBytes, webpBytes } from "../src/testing/index.js";
import { device, prep } from "./support.js";

function fakeDeps() {
  const log: string[] = [];
  const anchor = {
    href: "",
    download: "",
    hidden: false,
    click: vi.fn(() => log.push("click")),
    remove: vi.fn(() => log.push("remove")),
  };
  const scheduled: Array<() => void> = [];
  const blobs: Blob[] = [];
  const deps: DownloadDeps = {
    urlApi: {
      createObjectURL: (blob: Blob | MediaSource) => {
        blobs.push(blob as Blob);
        log.push("create");
        return "blob:fake-1";
      },
      revokeObjectURL: vi.fn((url: string) => log.push(`revoke:${url}`)),
    },
    doc: {
      createElement: (() => anchor) as never,
      body: { append: () => log.push("append") } as never,
    },
    schedule: (fn) => scheduled.push(fn),
  };
  return { deps, anchor, log, scheduled, blobs };
}

describe("download (U-ATT-13, AC-ATT-013-2)", () => {
  it("creates a Blob URL, clicks an anchor with the sanitized name, and revokes the URL once after the schedule runs", () => {
    const { deps, anchor, log, scheduled } = fakeDeps();
    downloadAttachment(pngBytes(), "../../evil/photo.png", deps);
    expect(anchor.download).toBe("photo.png");
    expect(anchor.href).toBe("blob:fake-1");
    expect(log).toEqual(["create", "append", "click", "remove"]);
    expect(scheduled).toHaveLength(1);
    scheduled[0]!();
    expect(log.at(-1)).toBe("revoke:blob:fake-1");
    expect(deps.urlApi.revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it("never navigates: the anchor is hidden and removed", () => {
    const { deps, anchor } = fakeDeps();
    downloadAttachment(pdfBytes(), "a.pdf", deps);
    expect(anchor.hidden).toBe(true);
    expect(anchor.remove).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a.png", pngBytes(), "image/png"],
    ["a.jpg", jpegBytes(), "image/jpeg"],
    ["a.webp", webpBytes(), "image/webp"],
    ["a.pdf", pdfBytes(), "application/pdf"],
    ["a.txt", textBytes(), "text/plain"],
    ["a.md", textBytes(), "text/plain"],
    ["a.csv", textBytes(), "text/plain"],
    ["a.json", textBytes('{"a":1}'), "text/plain"],
    ["a.docx", docxBytes(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ])("re-derives the type of %s as %s from the bytes", (name, bytes, expected) => {
    expect(downloadTypeFor(name, bytes)).toBe(expected);
  });

  it("falls back to application/octet-stream when the bytes do not fit the name or the name is unknown", () => {
    expect(downloadTypeFor("a.png", pdfBytes())).toBe("application/octet-stream");
    expect(downloadTypeFor("a.pdf", pngBytes())).toBe("application/octet-stream");
    expect(downloadTypeFor("a.txt", pngBytes())).toBe("application/octet-stream");
    expect(downloadTypeFor("a.docx", textBytes())).toBe("application/octet-stream");
    expect(downloadTypeFor("a.html", textBytes("<html>"))).toBe("application/octet-stream");
    expect(downloadTypeFor("noext", textBytes())).toBe("application/octet-stream");
  });

  it("the Blob type is never HTML-capable, even for markup stored as text", () => {
    const { deps, blobs } = fakeDeps();
    downloadAttachment(textBytes("<html><script>alert(1)</script></html>"), "page.txt", deps);
    expect(blobs[0]!.type).toBe("text/plain");
    expect(blobs[0]!.type).not.toMatch(/html|svg|javascript|xml/);
  });
});

describe("stored bytes are verified before use (AC-ATT-013-2)", () => {
  it("same size, different content: readBytes is undefined", async () => {
    const d = device("r1");
    d.addCard("card-1");
    const file = prep("a.txt", textBytes("0123456789"));
    await d.service.add("card-1", file);
    d.store.map.set(file.sha256, textBytes("9876543210"));
    expect(await d.service.readBytes(d.service.list("card-1")[0]!.ref)).toBeUndefined();
  });

  it("wrong size: readBytes is undefined", async () => {
    const d = device("r1");
    d.addCard("card-1");
    const file = prep("a.txt", textBytes("0123456789"));
    await d.service.add("card-1", file);
    d.store.map.set(file.sha256, textBytes("012345678"));
    expect(await d.service.readBytes(d.service.list("card-1")[0]!.ref)).toBeUndefined();
  });

  it("stored PNG bytes under a reference renamed a.pdf (family mismatch): readBytes is undefined", async () => {
    const d = device("r1");
    d.addCard("card-1");
    const png = prep("a.png", pngBytes());
    await d.service.add("card-1", png);
    const renamed: AttachmentRef = { ...d.service.list("card-1")[0]!.ref, name: "a.pdf", mime: "application/pdf" };
    expect(await d.service.readBytes(renamed)).toBeUndefined();
    expect(await d.service.readBytes(d.service.list("card-1")[0]!.ref)).toEqual(png.bytes);
  });

  it("a valid stored record is returned as is", async () => {
    const d = device("r1");
    d.addCard("card-1");
    const file = prep("a.txt", textBytes());
    await d.service.add("card-1", file);
    expect(await d.service.readBytes(d.service.list("card-1")[0]!.ref)).toEqual(file.bytes);
  });
});
