import { describe, expect, it } from "vitest";
import { sanitizeFilename } from "../src/index.js";

describe("sanitizeFilename (AC-ATT-003-1)", () => {
  it.each([
    ["../../etc/passwd", "passwd"],
    ["..\\..\\windows\\system32\\evil.png", "evil.png"],
    ["a/b\\c.txt", "c.txt"],
    ["C:\\Users\\me\\photo.png", "photo.png"],
    ["report.pdf", "report.pdf"],
    ["  spaced   out  name .txt", "spaced out name .txt"],
    [".hidden.txt", "hidden.txt"],
    ["...dots.txt", "dots.txt"],
    ["name.txt...", "name.txt"],
    ["name.txt  ", "name.txt"],
    ["we<ir>d:|?*\"name.png", "name.png"],
    ["a\u0000b\u0007c.txt", "abc.txt"],
    ["a\u202Eb\u2066c\u200Fd.txt", "abcd.txt"],
    ["a\u200Bb\uFEFFc.txt", "abc.txt"],
    ["tab\tin\nname.txt", "tabinname.txt"],
    ["..", "attachment"],
    [".", "attachment"],
    ["", "attachment"],
    ["////", "attachment"],
    ["a/", "attachment"],
  ])("sanitizes %j to %j", (raw, expected) => {
    expect(sanitizeFilename(raw)).toBe(expected);
  });

  it.each(["CON", "con.txt", "PRN.pdf", "Aux.md", "NUL", "COM1.txt", "lpt9.csv", "nul .txt"])("prefixes the reserved Windows name %j", (raw) => {
    const out = sanitizeFilename(raw);
    expect(out.startsWith("file-")).toBe(true);
    expect(sanitizeFilename(out)).toBe(out);
  });

  it("does not touch names that merely contain a reserved word", () => {
    expect(sanitizeFilename("console.txt")).toBe("console.txt");
    expect(sanitizeFilename("com10.txt")).toBe("com10.txt");
    expect(sanitizeFilename("aux-notes.md")).toBe("aux-notes.md");
  });

  it("truncates to 120 UTF-16 code units and keeps the extension", () => {
    const out = sanitizeFilename(`${"x".repeat(300)}.pdf`);
    expect(out.length).toBe(120);
    expect(out.endsWith(".pdf")).toBe(true);
    expect(sanitizeFilename("y".repeat(300)).length).toBe(120);
  });

  it("does not split a surrogate pair when truncating", () => {
    const emoji = "\u{1F47B}";
    const out = sanitizeFilename(`${emoji.repeat(100)}.png`);
    expect(out.length).toBeLessThanOrEqual(120);
    expect(out.endsWith(".png")).toBe(true);
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(out)).toBe(false);
    expect(/(?<![\ud800-\udbff])[\udc00-\udfff]/.test(out)).toBe(false);
  });

  it("removes lone surrogates", () => {
    expect(sanitizeFilename("a\ud800b.txt")).toBe("ab.txt");
  });

  it("normalises to NFC", () => {
    expect(sanitizeFilename("cafe\u0301.txt")).toBe("caf\u00e9.txt");
  });

  it("keeps ordinary international names", () => {
    expect(sanitizeFilename("отчёт 報告.pdf")).toBe("отчёт 報告.pdf");
  });

  it("is idempotent", () => {
    for (const raw of ["../../x", "CON", `${"é".repeat(200)}.md`, "a\u202Eb.txt", "  .. weird .. "]) {
      const once = sanitizeFilename(raw);
      expect(sanitizeFilename(once)).toBe(once);
    }
  });

  it("never returns a path", () => {
    for (const raw of ["../../file", "a/../b", "..\\..\\x", "/etc/hosts", "C:/x/y.txt"]) {
      const out = sanitizeFilename(raw);
      expect(out).not.toMatch(/[\\/]/);
      expect(out).not.toContain("..\u0000");
      expect(out.startsWith(".")).toBe(false);
    }
  });
});
