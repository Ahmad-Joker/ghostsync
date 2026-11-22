import type { CapsuleErrorCode } from "@ghostsync/capsule";
import type { PersistenceErrorCode } from "@ghostsync/persist";

const trunc = (s: string): string => (s.length > 80 ? `${s.slice(0, 80)}…` : s);

export interface CapsuleMetaHint {
  readonly app?: string;
  readonly documentId?: string;
  /** Present for AttachmentRejected: why the attachments were refused. */
  readonly reason?: string;
}

export const NOTHING_CHANGED = "Nothing was changed.";

/** Plain-language copy per CapsuleError code. "Nothing was changed." is appended on every reject. */
export function mapCapsuleError(
  code: CapsuleErrorCode | "TypeError" | "ReadFailed",
  current: { documentId: string },
  meta?: CapsuleMetaHint,
): string {
  let msg: string;
  switch (code) {
    case "DocumentIdentityMismatch":
      msg =
        meta?.documentId !== undefined
          ? `This capsule is for a different incident (${trunc(meta.documentId)}). You have ${current.documentId} open.`
          : `This capsule is for a different incident. You have ${current.documentId} open.`;
      break;
    case "AppIdentityMismatch":
      msg =
        meta?.app !== undefined
          ? `This capsule was made by a different app (${trunc(meta.app)}), not FieldLedger.`
          : "This capsule was made by a different app, not FieldLedger.";
      break;
    case "ChecksumMismatch":
      msg = "This file looks damaged (its checksum does not match). Ask the sender to export it again.";
      break;
    case "Malformed":
      msg = "This is not a valid FieldLedger capsule file, or it is truncated. Ask the sender to export it again.";
      break;
    case "UnsupportedVersion":
      msg =
        "This capsule uses a newer or unknown capsule format version. Update FieldLedger or ask the sender to export with a compatible version.";
      break;
    case "OversizedRaw":
      msg = "This file is larger than the 16 MiB limit.";
      break;
    case "OversizedDecoded":
      msg = "The incident data inside is larger than the 8 MiB limit.";
      break;
    case "SdkRejection":
      msg = "The sync engine rejected the data in this capsule. Ask the sender to export it again.";
      break;
    case "TargetUnavailable":
      msg = "This incident is not open for editing right now. Reload the page.";
      break;
    case "CryptoUnavailable":
      msg = "This browser cannot verify capsules (secure crypto is unavailable). Use HTTPS or localhost.";
      break;
    case "AttachmentRejected":
      msg = attachmentRejectedCopy(meta?.reason);
      break;
    case "ReadFailed":
      msg = "Could not read that file.";
      break;
    case "TypeError":
      msg = "Unexpected error.";
      break;
  }
  return `${msg} ${NOTHING_CHANGED}`;
}

/** Copy for a capsule whose attachments were refused. Fixed text; never includes imported content. */
export function attachmentRejectedCopy(reason: string | undefined): string {
  switch (reason) {
    case "TooMany":
      return "This capsule carries more than 20 attachments.";
    case "TooLarge":
      return "This capsule carries a file larger than 5 MB.";
    case "TotalTooLarge":
      return "The files in this capsule add up to more than 20 MB.";
    case "DisallowedType":
      return "This capsule carries a file type that is not supported.";
    case "TypeMismatch":
      return "This capsule carries a file whose content does not match its type.";
    case "MacroContent":
      return "This capsule carries an Office file with macros, which are not supported.";
    default:
      return "The files in this capsule do not match its contents, so it looks damaged or altered. Ask the sender to export it again.";
  }
}

export interface MappedPersistError {
  readonly message: string;
  /** Suggested actions (button labels). */
  readonly actions: ReadonlyArray<"Try again" | "Retry save" | "Download backup capsule">;
}

/** Errors from opening a session. */
export function mapPersistError(code: PersistenceErrorCode | "Unknown"): MappedPersistError {
  switch (code) {
    case "StorageInUseError":
      return {
        message:
          "This incident is already open in another tab or window on this device. Close the other one, then try again.",
        actions: ["Try again"],
      };
    case "UnsupportedEnvironmentError":
      return {
        message:
          "This browser cannot store data safely (Web Locks or IndexedDB are unavailable). Use a current Chrome, Edge, Firefox or Safari.",
        actions: [],
      };
    case "StorageUnavailableError":
    case "DatabaseOpenError":
      return {
        message:
          "Browser storage is not available (private mode, blocked storage, or disk full). Check browser settings, then try again.",
        actions: ["Try again"],
      };
    case "BlockedError":
      return {
        message: "Another tab is blocking the database. Close other FieldLedger tabs, then try again.",
        actions: ["Try again"],
      };
    case "InvalidRecordError":
      return {
        message:
          "The saved data for this incident on this device is damaged or does not match. Nothing was changed, and the damaged data was kept. FieldLedger cannot open or export it. Other incidents are not affected: use \"Open a different incident\". To start this incident again on this device, ask your colleague for a capsule, then clear this site's data in your browser settings (this removes ALL FieldLedger data on this device, so export capsules of your other incidents first).",
        actions: [],
      };
    case "VersionMismatchError":
      return {
        message: "This device holds data saved by a newer version of the app. Reload the page to get the newest version.",
        actions: [],
      };
    case "ClosedError":
      return { message: "This incident was closed. Reload the page.", actions: [] };
    case "CloseFailedError":
      return {
        message:
          "Could not save on close. Download a backup capsule, or discard unsaved changes and switch.",
        actions: ["Download backup capsule"],
      };
    case "QuotaExceededError":
    case "TransactionAbortError":
    case "Unknown":
      return mapSaveError(code === "Unknown" ? undefined : code);
  }
}

/** Copy for a failed SAVE by error code (AC-FL-009-5/6). */
export function mapSaveError(code: string | undefined): MappedPersistError {
  const actions = ["Retry save", "Download backup capsule"] as const;
  if (code === "QuotaExceededError") {
    return {
      message:
        "Not enough space, or the incident is over the 8 MiB local limit. Download a backup capsule first. Then free browser storage or start a new incident. Retrying will keep failing until space or size changes.",
      actions,
    };
  }
  if (code === "TransactionAbortError") {
    return { message: "The browser aborted the write. Retry save usually works.", actions };
  }
  return {
    message: "The save failed. Try Retry save. If it keeps failing, download a backup capsule first.",
    actions,
  };
}

export const UNEXPECTED_ERROR = "Unexpected error. Reload the page. If it keeps happening, download a backup capsule first.";
export const SCHEMA_MISMATCH_MESSAGE =
  "This incident was created by an incompatible FieldLedger version. Nothing was changed.";

export type EditErrorKind = "schema-mismatch" | "unexpected";

export interface EditErrorInfo {
  readonly kind: EditErrorKind;
  readonly title: string;
  readonly message: string;
}

/** Copy for a failed EDIT in the ready workspace (not a save failure, not an import result). */
export function mapEditError(kind: EditErrorKind): EditErrorInfo {
  if (kind === "schema-mismatch") {
    return {
      kind,
      title: "Your edit was NOT applied",
      message: `This device's FieldLedger version cannot edit data written with a newer schema. ${SCHEMA_MISMATCH_MESSAGE} Reload the app to get the latest version. You can download a backup capsule first.`,
    };
  }
  return {
    kind,
    title: "Your edit was NOT applied",
    message:
      "Something went wrong while applying your last edit, so it was not made. You can try the edit again, or reload the page. If it keeps happening, download a backup capsule first.",
  };
}

export function isSchemaMismatch(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith("GhostSync Kit: schema mismatch");
}

export const LOSS_WARNING =
  "If you close or reload this page before the save succeeds, the imported changes and your newest edits are lost from this device. Download a backup capsule first.";
