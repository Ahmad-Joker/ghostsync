import { describe, expect, it } from "vitest";
import {
  emptyMessage,
  formatBytes,
  tooLargeMessage,
  tooManyMessage,
  tooManyReferencesMessage,
  totalTooLargeMessage,
  unsupportedTypeMessage,
} from "../src/index.js";

describe("formatBytes and messages (AC-ATT-002-4)", () => {
  it.each([
    [0, "0 bytes"],
    [1, "1 bytes"],
    [1023, "1023 bytes"],
    [1024, "1.0 KB"],
    [1536, "1.5 KB"],
    [1_048_575, "1.0 MB"],
    [1_048_576, "1.0 MB"],
    [7_549_747, "7.2 MB"],
    [5 * 1024 * 1024, "5.0 MB"],
    [20 * 1024 * 1024, "20.0 MB"],
  ])("formatBytes(%i) is %j", (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });

  it("the oversize message for 7,549,747 bytes is exactly the documented sentence", () => {
    expect(tooLargeMessage(7_549_747)).toBe("This file is 7.2 MB; the limit is 5 MB.");
  });

  it("the other messages are fixed sentences", () => {
    expect(tooManyMessage()).toBe("A board or report can hold at most 20 attachments. This file was not added.");
    expect(emptyMessage("a.txt")).toBe("a.txt: this file is empty, so it was not added.");
    expect(unsupportedTypeMessage("a.exe")).toBe(
      "a.exe: this file type is not supported. Supported types: PNG, JPEG, WebP, PDF, text, Markdown, CSV, JSON, DOCX, XLSX, PPTX.",
    );
    expect(totalTooLargeMessage(21 * 1024 * 1024)).toContain("21.0 MB");
    expect(totalTooLargeMessage(21 * 1024 * 1024)).toContain("20 MB");
    expect(tooManyReferencesMessage(25)).toContain("25 attachments");
  });
});
