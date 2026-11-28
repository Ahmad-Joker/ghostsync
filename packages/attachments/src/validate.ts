import {
  macroMessage,
  officeStructureMessage,
  textInvalidMessage,
  typeMismatchMessage,
  unsupportedTypeMessage,
} from "./format.js";
import { MAX_ATTACHMENT_BYTES } from "./limits.js";
import { inspectOoxml, type OoxmlFamily } from "./ooxml.js";
import { kindMatchesFamily, sniffKind } from "./sniff.js";
import { checkText } from "./text.js";
import { DENIED_DECLARED_MIMES, familyOfMime, typeInfoForName, type AttachmentFamily } from "./types.js";

export type RejectionCode = "DisallowedType" | "TypeMismatch" | "MacroContent";

export type ValidationReason =
  | "Extension"
  | "DeclaredType"
  | "Magic"
  | "TextInvalid"
  | "JsonInvalid"
  | "MacroPart"
  | "MacroContentType"
  | "OoxmlStructure"
  | "OoxmlContentTypesMissing"
  | "OoxmlContentTypesMalformed"
  | "OoxmlContentTypesUnreadable"
  | "OoxmlContentTypesTooLarge"
  | "Size";

export type ValidationResult =
  | { readonly ok: true; readonly mime: string; readonly family: AttachmentFamily }
  | {
      readonly ok: false;
      readonly code: RejectionCode;
      readonly reason: ValidationReason;
      readonly message: string;
    };

function reject(code: RejectionCode, reason: ValidationReason, message: string): ValidationResult {
  return { ok: false, code, reason, message };
}

/**
 * Validate a file by name, declared type and content. `name` is the sanitized display
 * name. The declared type is advisory: an empty or `application/octet-stream` value is
 * accepted. Order: extension, declared type, size, magic bytes, family specific checks.
 */
export async function validateAttachmentBytes(
  name: string,
  declaredMime: string | undefined,
  bytes: Uint8Array,
): Promise<ValidationResult> {
  const info = typeInfoForName(name);
  if (info === undefined) return reject("DisallowedType", "Extension", unsupportedTypeMessage(name));
  if (declaredMime !== undefined) {
    const declared = declaredMime.split(";")[0]?.trim().toLowerCase() ?? "";
    if (declared !== "" && declared !== "application/octet-stream") {
      if (DENIED_DECLARED_MIMES.has(declared)) return reject("TypeMismatch", "DeclaredType", typeMismatchMessage(name));
      const declaredFamily = familyOfMime(declared);
      if (declaredFamily !== undefined && declaredFamily !== info.family) {
        return reject("TypeMismatch", "DeclaredType", typeMismatchMessage(name));
      }
    }
  }
  if (bytes.length > MAX_ATTACHMENT_BYTES) return reject("TypeMismatch", "Size", typeMismatchMessage(name));
  if (!kindMatchesFamily(sniffKind(bytes), info.family)) {
    return reject("TypeMismatch", "Magic", typeMismatchMessage(name));
  }
  if (info.family === "docx" || info.family === "xlsx" || info.family === "pptx") {
    const result = await inspectOoxml(bytes, info.family as OoxmlFamily);
    if (!result.ok) {
      if (result.code === "MacroContent") return reject("MacroContent", result.reason, macroMessage(name));
      return reject("TypeMismatch", result.reason, officeStructureMessage(name));
    }
  } else if (info.family === "text" || info.family === "json") {
    const text = checkText(bytes, info.family === "json");
    if (!text.ok) return reject("TypeMismatch", text.reason, textInvalidMessage(name));
  }
  return { ok: true, mime: info.mime, family: info.family };
}
