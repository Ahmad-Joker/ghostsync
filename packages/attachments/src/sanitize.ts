import { MAX_FILENAME_CHARS } from "./limits.js";

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** C0, DEL, C1, bidi controls, zero-width characters, BOM, line/paragraph separators, `< > : " | ? *`, lone surrogates. */
const STRIP =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2028\u2029\u2060\u2066-\u2069\u061c\ufeff<>:"|?*]|[\ud800-\udfff]/gu;
const MAX_EXTENSION_CHARS = 20;

function pass(input: string): string {
  let s = input.normalize("NFC");
  const parts = s.split(/[\\/:]/);
  s = parts[parts.length - 1] ?? "";
  s = s.replace(STRIP, "");
  s = s.normalize("NFC");
  s = s.replace(/\s+/gu, " ");
  s = s.replace(/^[. ]+/u, "").replace(/[. ]+$/u, "");
  const firstDot = s.indexOf(".");
  const base = firstDot === -1 ? s : s.slice(0, firstDot);
  if (WINDOWS_RESERVED.test(base.trim())) s = `file-${s}`;
  if (s.length > MAX_FILENAME_CHARS) {
    const dot = s.lastIndexOf(".");
    const ext = dot > 0 && s.length - dot <= MAX_EXTENSION_CHARS ? s.slice(dot) : "";
    const stem = ext === "" ? s : s.slice(0, dot);
    let cut = stem.slice(0, MAX_FILENAME_CHARS - ext.length);
    const last = cut.charCodeAt(cut.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
    s = `${cut}${ext}`.replace(/[. ]+$/u, "");
  }
  return s === "" ? "attachment" : s;
}

/**
 * Safe display name: a plain file name, never a path. Idempotent. Applied on entry,
 * in the manifest, on remote read and on download.
 */
export function sanitizeFilename(raw: string): string {
  let current = raw;
  for (let i = 0; i < 6; i++) {
    const next = pass(current);
    if (next === current) return next;
    current = next;
  }
  return current;
}
