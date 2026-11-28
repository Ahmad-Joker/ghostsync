import { getSubtle } from "./platform.js";

export class HashUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("SHA-256 is unavailable on this platform", cause === undefined ? undefined : { cause });
    this.name = "HashUnavailableError";
  }
}

const HEX: ReadonlyArray<string> = [..."0123456789abcdef"];

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += (HEX[b >> 4] as string) + (HEX[b & 15] as string);
  return out;
}

/** SHA-256 as 64 lowercase hex characters. Throws `HashUnavailableError`; never silently skips. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = getSubtle();
  if (subtle === undefined) throw new HashUnavailableError();
  try {
    return bytesToHex(new Uint8Array(await subtle.digest("SHA-256", bytes)));
  } catch (cause) {
    throw new HashUnavailableError(cause);
  }
}

const HEX64 = /^[0-9a-f]{64}$/;

/** True for exactly 64 lowercase hex characters. */
export function isSha256Hex(value: unknown): value is string {
  return typeof value === "string" && HEX64.test(value);
}
