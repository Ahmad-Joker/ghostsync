/** Text rules for txt, md, markdown, csv and json (bounded: callers cap size at 5 MiB first). */
export type TextCheck = { readonly ok: true } | { readonly ok: false; readonly reason: "TextInvalid" | "JsonInvalid" };

export function checkText(bytes: Uint8Array, json: boolean): TextCheck {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) return { ok: false, reason: "TextInvalid" };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return { ok: false, reason: "TextInvalid" };
  }
  if (json) {
    try {
      JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    } catch {
      return { ok: false, reason: "JsonInvalid" };
    }
  }
  return { ok: true };
}
