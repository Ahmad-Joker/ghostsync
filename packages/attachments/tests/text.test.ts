import { describe, expect, it } from "vitest";
import { checkText, validateAttachmentBytes } from "../src/index.js";

const enc = (s: string) => new TextEncoder().encode(s);

describe("text rules (AC-ATT-001-5)", () => {
  it("accepts UTF-8 with and without a BOM", () => {
    expect(checkText(enc("héllo wörld ✓"), false).ok).toBe(true);
    expect(checkText(Uint8Array.of(0xef, 0xbb, 0xbf, 0x68, 0x69), false).ok).toBe(true);
  });

  it("rejects a NUL byte and invalid UTF-8", () => {
    expect(checkText(Uint8Array.of(0x61, 0x00, 0x62), false)).toEqual({ ok: false, reason: "TextInvalid" });
    expect(checkText(Uint8Array.of(0xff, 0xfe, 0x41), false)).toEqual({ ok: false, reason: "TextInvalid" });
    expect(checkText(Uint8Array.of(0xc3, 0x28), false)).toEqual({ ok: false, reason: "TextInvalid" });
  });

  it("JSON must parse (with or without a BOM)", () => {
    expect(checkText(enc('{"a":[1,2,{"b":null}]}'), true).ok).toBe(true);
    expect(checkText(Uint8Array.of(0xef, 0xbb, 0xbf, ...enc("[1]")), true).ok).toBe(true);
    expect(checkText(enc("{not json"), true)).toEqual({ ok: false, reason: "JsonInvalid" });
    expect(checkText(enc(""), true)).toEqual({ ok: false, reason: "JsonInvalid" });
  });

  it("markup inside text is allowed because it is stored and downloaded as text (D-ATT-4)", async () => {
    const markup = enc("<html><script>alert(1)</script></html>");
    for (const name of ["a.txt", "a.md", "a.csv"]) expect((await validateAttachmentBytes(name, undefined, markup)).ok).toBe(true);
  });

  it("validateAttachmentBytes reports the text reasons with a message naming the file", async () => {
    const nul = await validateAttachmentBytes("a.txt", undefined, Uint8Array.of(0x61, 0, 0x62));
    expect(nul.ok).toBe(false);
    if (!nul.ok) {
      expect(nul.reason).toBe("TextInvalid");
      expect(nul.message).toContain("a.txt");
    }
    const bad = await validateAttachmentBytes("a.json", undefined, enc("{"));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toBe("JsonInvalid");
  });
});
