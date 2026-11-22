import { describe, expect, it } from "vitest";
import {
  ALLOWED_EXTENSIONS,
  canonicalMimeOf,
  extensionOf,
  familyOfMime,
  familyOfName,
  sameFamilyMime,
  typeLabelOfName,
  validateAttachmentBytes,
} from "../src/index.js";
import { validFixtures } from "../src/testing/index.js";

describe("allow-list (AC-ATT-001-1)", () => {
  it("accepts exactly the 13 documented extensions", () => {
    expect([...ALLOWED_EXTENSIONS].sort()).toEqual(
      ["csv", "docx", "jpeg", "jpg", "json", "markdown", "md", "pdf", "png", "pptx", "txt", "webp", "xlsx"].sort(),
    );
  });

  it.each(validFixtures().map((f) => [f.name, f] as const))("accepts a valid minimal %s", async (_name, fixture) => {
    const result = await validateAttachmentBytes(fixture.name, undefined, fixture.bytes);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.mime).toBe(canonicalMimeOf(fixture.name));
  });

  it("is case-insensitive on the extension", async () => {
    const png = validFixtures().find((f) => f.name === "photo.png")!;
    expect((await validateAttachmentBytes("PHOTO.PNG", undefined, png.bytes)).ok).toBe(true);
    expect(extensionOf("Report.PDF")).toBe("pdf");
  });

  it("maps every extension to its canonical MIME type", () => {
    expect(canonicalMimeOf("a.png")).toBe("image/png");
    expect(canonicalMimeOf("a.jpg")).toBe("image/jpeg");
    expect(canonicalMimeOf("a.jpeg")).toBe("image/jpeg");
    expect(canonicalMimeOf("a.webp")).toBe("image/webp");
    expect(canonicalMimeOf("a.pdf")).toBe("application/pdf");
    expect(canonicalMimeOf("a.txt")).toBe("text/plain");
    expect(canonicalMimeOf("a.md")).toBe("text/markdown");
    expect(canonicalMimeOf("a.markdown")).toBe("text/markdown");
    expect(canonicalMimeOf("a.csv")).toBe("text/csv");
    expect(canonicalMimeOf("a.json")).toBe("application/json");
    expect(canonicalMimeOf("a.docx")).toContain("wordprocessingml");
    expect(canonicalMimeOf("a.xlsx")).toContain("spreadsheetml");
    expect(canonicalMimeOf("a.pptx")).toContain("presentationml");
  });

  it("derives the extension from the last dot; a leading dot or a trailing dot is no extension", () => {
    expect(extensionOf("a.tar.png")).toBe("png");
    expect(extensionOf(".png")).toBe("");
    expect(extensionOf("png")).toBe("");
    expect(extensionOf("file.")).toBe("");
  });

  it("same-family MIME rule: a.txt may carry text/markdown, never image/png", () => {
    expect(sameFamilyMime("a.txt", "text/markdown")).toBe(true);
    expect(sameFamilyMime("a.txt", "text/csv")).toBe(true);
    expect(sameFamilyMime("a.txt", "image/png")).toBe(false);
    expect(sameFamilyMime("a.json", "text/plain")).toBe(false);
    expect(sameFamilyMime("a.exe", "text/plain")).toBe(false);
    expect(familyOfMime("text/html")).toBeUndefined();
    expect(familyOfName("a.docx")).toBe("docx");
  });

  it("labels types from the name, never from a stored MIME", () => {
    expect(typeLabelOfName("a.pdf")).toBe("PDF document");
    expect(typeLabelOfName("a.xyz")).toBe("Unknown type");
  });
});
