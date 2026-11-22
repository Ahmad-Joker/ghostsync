/**
 * Structural views of platform APIs, resolved from `globalThis` at call time, so
 * consumers that compile without the DOM lib (the capsule package) keep working.
 */
export interface SubtleLike {
  digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
}

export function getSubtle(): SubtleLike | undefined {
  const subtle = (globalThis as unknown as { crypto?: { subtle?: SubtleLike } }).crypto?.subtle;
  return subtle !== undefined && typeof subtle.digest === "function" ? subtle : undefined;
}

interface ReaderLike {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(): Promise<void>;
}
interface WriterLike {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}
interface DecompressionStreamLike {
  readonly readable: { getReader(): ReaderLike };
  readonly writable: { getWriter(): WriterLike };
}
type DecompressionStreamCtor = new (format: string) => DecompressionStreamLike;

export type InflateResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: "unavailable" | "corrupt" | "toolarge" };

/** Inflate a raw deflate stream with a hard output cap. Never throws. */
export async function inflateRaw(data: Uint8Array, maxOutput: number): Promise<InflateResult> {
  const Ctor = (globalThis as unknown as { DecompressionStream?: DecompressionStreamCtor }).DecompressionStream;
  if (typeof Ctor !== "function") return { ok: false, reason: "unavailable" };
  let stream: DecompressionStreamLike;
  try {
    stream = new Ctor("deflate-raw");
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  // Errors of the write side surface through the reader; swallow the duplicate rejection.
  const writing = writer
    .write(data)
    .then(() => writer.close())
    .catch(() => undefined);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value !== undefined) {
        total += value.length;
        if (total > maxOutput) {
          await reader.cancel().catch(() => undefined);
          await writer.abort().catch(() => undefined);
          await writing;
          return { ok: false, reason: "toolarge" };
        }
        chunks.push(value);
      }
    }
  } catch {
    await writing;
    return { ok: false, reason: "corrupt" };
  }
  await writing;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return { ok: true, bytes: out };
}
