import {
  ATTACHMENT_CAPSULE_MAX_BYTES,
  decodeAnyCapsule,
  decodeCapsule,
  DEFAULT_MAX_CAPSULE_BYTES,
  encodeCapsule,
  importCapsuleIntoPersisted,
  importCapsuleWithAttachments,
  inspectCapsuleHeader,
  isCapsuleError,
} from "@ghostsync/capsule";
import type { CapsuleErrorCode, CapsuleMetadata, CapsuleMetadataV2, DecodedAnyCapsule, EncodeAttachment } from "@ghostsync/capsule";
import {
  AttachmentService,
  ImportVerificationError,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  probeReferences,
  tooManyMessage,
  typeLabelOfName,
  verifyImportReferences,
} from "@ghostsync/attachments";
import type { AttachmentEntry, PreparedAttachmentLike, VerifyInput } from "@ghostsync/attachments";
import { downloadAttachment } from "@ghostsync/attachments/browser";
import { createKit } from "@ghostsync/kit";
import type { Kit, Replica } from "@ghostsync/kit";
import { isPersistenceError, openAttachmentStore, openReplica } from "@ghostsync/persist";
import { QR_MAX_CAPSULE_BYTES } from "@ghostsync/qr-transfer";
import type { AttachmentStore, GuardedCollection, PersistSession, SaveState, SaveStateInfo } from "@ghostsync/persist";
import { APP_ID, DB_NAME, LAST_BOARD_KEY, MAX_BYTES } from "../config.js";
import { formatRoute, parseRoute, validateBoardId } from "../identity/board-id.js";
import { getOrCreateReplicaId } from "../identity/replica-id.js";
import { cardAdapter, type Card } from "../model/adapters.js";
import { diffBoards } from "../model/diff.js";
import { newCardId } from "../model/ids.js";
import type { ColumnId } from "../model/placement.js";
import {
  attachmentAdapter,
  exportOmittedLine,
  importMessage,
  unavailableSentence,
  type AttachmentRef,
  type AttachmentView,
  type ReviewSummary,
} from "../model/attachments.js";
import { nextPosition } from "../model/position.js";
import { readBoard, type Model } from "../model/read-model.js";
import {
  addCard,
  commitCardFields,
  deleteCard,
  moveCard,
  reorderCard,
  restoreCard,
  type WriteOutcome,
} from "../model/write.js";
import {
  isSchemaMismatch,
  mapCapsuleError,
  mapEditError,
  mapPersistError,
  SCHEMA_MISMATCH_MESSAGE,
  UNEXPECTED_ERROR,
  type EditErrorInfo,
} from "../state/errors.js";
import { capsuleFilename } from "../transfer/filename.js";
import { announceAdd, announceDelete, announceMove, announceReorder } from "../ui/announce.js";
import { countDiffLines } from "../ui/status-text.js";

export type Phase = "join" | "in-use" | "error" | "ready" | "recovery";

export interface ImportView {
  /** `review`: an attachment-bearing capsule was checked and is held; nothing is applied until it is confirmed. */
  readonly state: "importing" | "review" | "applied-saved" | "applied-unsaved" | "rejected";
  readonly code?: string;
  readonly message: string;
  /** Change lines from the before and after boards. Absent while importing, on rejection and when the re-read failed. */
  readonly diff?: ReadonlyArray<string>;
  readonly metadata?: CapsuleMetadata | CapsuleMetadataV2;
  /** Present in the `review` state: what the held capsule would add. */
  readonly review?: ReviewSummary;
  /** Present after an import that carried attachment bytes: files stored now and files already on this device. */
  readonly attachmentsAdded?: number;
  readonly attachmentsReused?: number;
  /** Extra sentence: attachment references that arrived without their files. */
  readonly attachmentNote?: string;
  /** True when the post-import re-read failed: the workspace shows its LAST READABLE data and no diff is given. */
  readonly workspaceStale?: true;
  /** Which transfer delivered the bytes. Rendered as data-import-source. */
  readonly source?: ImportSource;
}

export type ImportSource = "file" | "qr";

interface ImportRun {
  readonly s: PersistSession;
  readonly source: ImportSource;
  readonly stale: () => boolean;
  readonly reject: (code: CapsuleErrorCode | "TypeError" | "ReadFailed", meta?: { app?: string; documentId?: string; reason?: string }) => void;
}

export interface SaveView {
  readonly state: SaveState;
  readonly info: SaveStateInfo;
}

/** What the view should focus after the next render. Consumed once. */
export type FocusRequest =
  | { readonly kind: "card"; readonly cardId: string; readonly action?: string }
  | { readonly kind: "column"; readonly column: ColumnId }
  | { readonly kind: "invalid-heading" }
  | { readonly kind: "review-heading" }
  | { readonly kind: "import-file" };

export interface SessionDeps {
  readonly openReplica: typeof openReplica;
  /** Optional seams for tests. The defaults are the real store, the real download and the real clock. */
  readonly openAttachmentStore?: typeof openAttachmentStore;
  readonly download?: (bytes: Uint8Array, name: string) => void;
  readonly now?: () => number;
}

/** Result of adding files: `ok` is false when nothing was added; the message is shown beside the Attach control. */
export type AttachOutcome =
  | { readonly ok: true; readonly notes: ReadonlyArray<string> }
  | { readonly ok: false; readonly message: string };

/** A checked, held attachment capsule. Nothing from it is applied or stored until it is confirmed. */
interface PendingReview {
  readonly bytes: Uint8Array;
  readonly generation: number;
  readonly session: PersistSession;
}

function storeFailureMessage(err: unknown): string {
  const code = isPersistenceError(err) ? err.code : undefined;
  if (code === "QuotaExceededError") {
    return "There is not enough storage space on this device to keep these files. Nothing was added. Free browser storage, then try again.";
  }
  return "These files could not be stored on this device. Nothing was added. Try again, or reload the page.";
}

export const NOT_APPLIED_NOTICE = "That card was changed or removed elsewhere and cannot be edited now. Nothing was written.";

/** Session ownership, save state and import/export flow. The ONLY module that holds the session. */
export class SessionController {
  phase: Phase = "join";
  boardId: string | undefined;
  replicaId: string | undefined;
  restored = false;
  model: Model | undefined;
  /** +1 after every successful read of the board. Rendered as data-board-revision. */
  revision = 0;
  save: SaveView = { state: "saved", info: { sequence: 0 } };
  importView: ImportView | undefined;
  errorMessage = "";
  errorAllowsRetry = false;
  editError: EditErrorInfo | undefined;
  /** Shown when an action found its card absent or incomplete and wrote nothing. */
  notice: string | undefined;
  joinMessage = "";
  recoveryMessage = "";
  busy = false;
  focusRequest: FocusRequest | undefined;
  /** Live attachments by card id (valid references whose card exists). Updated on every refresh. */
  attachmentViews: ReadonlyMap<string, ReadonlyArray<AttachmentView>> = new Map();
  /** Sum of the stored sizes of every live attachment reference (for the export-size line). */
  attachmentTotalBytes = 0;
  /** Why the last export left files out or was refused. Undefined when there is nothing to say. */
  exportMessage: string | undefined;

  private entryList: ReadonlyArray<AttachmentEntry> = [];
  /** Hashes known to have no usable bytes on this device. Everything else is shown as available. */
  private missing: ReadonlySet<string> = new Set();
  private availabilityToken = "";
  private refs: GuardedCollection<AttachmentRef> | undefined;
  private store: AttachmentStore | undefined;
  private storePromise: Promise<AttachmentStore> | undefined;
  private attachmentService: AttachmentService | undefined;
  private kitInstance: Kit | undefined;
  private pendingReview: PendingReview | undefined;
  /** Bumped whenever the session is replaced or dropped. An import captures it at start and is discarded if it changed. */
  private generation = 0;
  private session: PersistSession | undefined;
  private cards: GuardedCollection<Card> | undefined;
  private unsubscribe: (() => void) | undefined;
  /** Checksums of capsules applied by QR in the current open session (saved or not). Cleared when the session ends. */
  private readonly appliedQr = new Set<string>();
  /** Checksums of QR imports that are running now. */
  private readonly inFlightQr = new Set<string>();
  private readonly sessionEndListeners = new Set<() => void>();
  private readonly importStartListeners = new Set<(source: ImportSource) => void>();

  constructor(
    private readonly storage: Storage,
    private readonly notify: () => void,
    private readonly announce: (text: string, channel?: "save") => void,
    private readonly deps: SessionDeps = { openReplica },
  ) {}

  /** Resolve the board from the route, then the remembered one; otherwise show the join form. */
  async start(hash: string): Promise<void> {
    let id = parseRoute(hash);
    if (id === undefined) {
      try {
        const remembered = this.storage.getItem(LAST_BOARD_KEY);
        if (remembered !== null) {
          const v = validateBoardId(remembered);
          if (v.ok) id = v.boardId;
        }
      } catch {
        /* storage failure is reported when opening */
      }
    }
    if (id === undefined) {
      this.phase = "join";
      this.notify();
      return;
    }
    await this.open(id);
  }

  async open(raw: string): Promise<boolean> {
    if (this.busy) return false;
    const v = validateBoardId(raw);
    if (!v.ok) {
      this.joinMessage = v.message;
      this.phase = "join";
      this.notify();
      return false;
    }
    this.busy = true;
    try {
      this.joinMessage = "";
      this.boardId = v.boardId;
      let replicaId: string;
      try {
        replicaId = getOrCreateReplicaId(this.storage, v.boardId, () => crypto.randomUUID());
      } catch {
        return this.fail(
          "This browser blocks local storage, so PatchBoard cannot keep a stable device identity. Allow site storage, then reload.",
          false,
        );
      }
      this.replicaId = replicaId;
      let session: PersistSession;
      try {
        session = await this.deps.openReplica({
          app: APP_ID,
          documentId: v.boardId,
          replicaId,
          dbName: DB_NAME,
          maxBytes: MAX_BYTES,
          onStateChange: (state, info) => this.onSaveState(state, info),
        });
      } catch (err) {
        const code = isPersistenceError(err) ? err.code : "Unknown";
        const mapped = mapPersistError(code);
        this.phase = code === "StorageInUseError" ? "in-use" : "error";
        this.errorMessage = mapped.message;
        this.errorAllowsRetry = mapped.actions.includes("Try again");
        this.notify();
        return false;
      }
      try {
        this.cards = session.collection(cardAdapter);
        this.model = readBoard(this.cards);
        this.revision += 1;
      } catch (err) {
        await session.dispose().catch(() => undefined);
        this.cards = undefined;
        return this.fail(isSchemaMismatch(err) ? SCHEMA_MISMATCH_MESSAGE : UNEXPECTED_ERROR, false);
      }
      this.generation += 1;
      this.session = session;
      this.restored = session.restored;
      this.save = { state: session.state, info: this.save.info };
      this.unsubscribe = session.subscribe(() => this.refresh());
      this.discoverRefs();
      this.syncAttachments();
      try {
        this.storage.setItem(LAST_BOARD_KEY, v.boardId);
      } catch {
        /* remembering the board is optional */
      }
      history.replaceState(null, "", formatRoute(v.boardId));
      this.importView = undefined;
      this.editError = undefined;
      this.notice = undefined;
      this.phase = "ready";
      this.notify();
      return true;
    } finally {
      this.busy = false;
    }
  }

  private fail(message: string, retry: boolean): false {
    this.phase = "error";
    this.errorMessage = message;
    this.errorAllowsRetry = retry;
    this.notify();
    return false;
  }

  private onSaveState(state: SaveState, info: SaveStateInfo): void {
    const prev = this.save.state;
    this.save = { state, info };
    if (state === "saved" && this.importView?.state === "applied-unsaved") {
      this.importView = {
        ...this.importView,
        state: "applied-saved",
        message: "Saved locally. The imported changes are now stored on this device.",
      };
    }
    if (state !== prev) {
      if (state === "saved" && info.sequence > 0) this.announce("Saved locally", "save");
      else if (state === "error") this.announce("Changes are NOT saved to this device", "save");
    }
    this.notify();
  }

  /**
   * Re-read the board with listResults(). If the read throws, the LAST SUCCESSFULLY READ model is kept and
   * `revision` does not change. Returns whether the read succeeded.
   */
  refresh(): boolean {
    if (this.cards === undefined) return false;
    let ok = true;
    try {
      this.model = readBoard(this.cards);
      this.revision += 1;
    } catch {
      ok = false;
    }
    this.syncAttachments();
    this.notify();
    return ok;
  }

  // ---- edits: each takes a card ID, reads the CURRENT stored card and writes only what changed ----
  private guard(fn: () => WriteOutcome | void): boolean {
    if (this.phase !== "ready") return false;
    let outcome: WriteOutcome | void;
    try {
      outcome = fn();
    } catch (err) {
      // No re-read: a rejected put validates before it mutates, and on a schema mismatch every collection
      // operation (including listResults) would throw the same error, so the last good model is kept.
      this.editError = mapEditError(isSchemaMismatch(err) ? "schema-mismatch" : "unexpected");
      this.notify();
      return false;
    }
    this.editError = undefined;
    if (outcome === "absent" || outcome === "invalid") {
      this.notice = NOT_APPLIED_NOTICE;
      this.refresh();
      return false;
    }
    this.notice = undefined;
    this.refresh();
    return outcome !== "noop";
  }

  dismissEditError(): void {
    if (this.editError === undefined) return;
    this.editError = undefined;
    this.notify();
  }

  dismissNotice(): void {
    if (this.notice === undefined) return;
    this.notice = undefined;
    this.notify();
  }

  private locate(id: string): { column: ColumnId; index: number; total: number; title: string } | undefined {
    const m = this.model;
    if (m === undefined) return undefined;
    for (const column of ["todo", "doing", "done"] as const) {
      const list = m.columns[column];
      const index = list.findIndex((p) => p.id === id);
      const p = list[index];
      if (p !== undefined) return { column, index, total: list.length, title: p.card.title };
    }
    return undefined;
  }

  addCard(title: string, notes: string): void {
    this.createCard(newCardId(() => crypto.randomUUID()), title, notes);
  }

  private createCard(id: string, title: string, notes: string): boolean {
    const ok = this.guard(() => {
      if (this.cards === undefined) return;
      return addCard(this.cards, id, title, notes);
    });
    if (!ok) return false;
    const at = this.locate(id);
    if (at !== undefined) {
      this.focusRequest = { kind: "card", cardId: id };
      this.announce(announceAdd(at.title, at.column, at.index + 1, at.total));
      this.notify();
    }
    return true;
  }

  saveCard(id: string, changes: { title?: string; notes?: string }): void {
    this.guard(() => {
      if (this.cards === undefined) return;
      return commitCardFields(this.cards, id, changes);
    });
  }

  move(id: string, column: ColumnId): void {
    const ok = this.guard(() => {
      if (this.cards === undefined) return;
      return moveCard(this.cards, id, column);
    });
    if (!ok) return;
    const at = this.locate(id);
    if (at === undefined) return;
    this.focusRequest = { kind: "card", cardId: id, action: `move-${column}` };
    this.announce(announceMove(at.title, at.column, at.index + 1, at.total));
    this.notify();
  }

  reorder(id: string, delta: -1 | 1): void {
    const ok = this.guard(() => {
      if (this.cards === undefined) return;
      return reorderCard(this.cards, id, delta);
    });
    if (!ok) return;
    const at = this.locate(id);
    if (at === undefined) return;
    this.focusRequest = { kind: "card", cardId: id, action: delta === -1 ? "up" : "down" };
    this.announce(announceReorder(at.title, delta === -1 ? "up" : "down", at.column, at.index + 1, at.total));
    this.notify();
  }

  deleteCard(id: string): void {
    const before = this.locate(id);
    const ok = this.guard(() => {
      if (this.cards === undefined) return;
      // The references of a deleted card go with it; the stored files stay (other references may use them).
      for (const e of this.entryList) if (e.ref.ownerId === id) this.refs?.delete(e.id);
      deleteCard(this.cards, id);
      return "ok";
    });
    if (!ok || before === undefined) return;
    this.focusRequest = { kind: "column", column: before.column };
    this.announce(announceDelete(before.title));
    this.notify();
  }

  restoreInvalid(id: string): void {
    const ok = this.guard(() => {
      const cards = this.cards;
      if (cards === undefined) return;
      return restoreCard(cards, id, () => nextPosition(readBoard(cards).columns.todo.map((p) => p.position)));
    });
    if (!ok) return;
    this.focusRequest = { kind: "card", cardId: id };
    this.notify();
  }

  discardInvalid(id: string): void {
    const ok = this.guard(() => {
      if (this.cards === undefined) return;
      deleteCard(this.cards, id);
      return "ok";
    });
    if (!ok) return;
    this.focusRequest = { kind: "invalid-heading" };
    this.notify();
  }

  takeFocusRequest(): FocusRequest | undefined {
    const r = this.focusRequest;
    this.focusRequest = undefined;
    return r;
  }

  // ---- save control ----
  async retrySave(): Promise<void> {
    const s = this.session;
    if (s === undefined) return;
    try {
      await s.flush();
    } catch {
      /* state stays `error`; the alert remains */
    }
  }

  // ---- transfer ----
  /**
   * Build the capsule bytes. With live attachment references the stored files travel inside it (capsule version 2);
   * without any, the bytes are exactly the pre-feature version 1 capsule. An export that would break the attachment
   * limits fails closed (undefined, with `exportMessage`). A backup falls back to a capsule that keeps the references
   * and leaves the files out, so a failed save never leaves the user without a backup.
   */
  async buildCapsule(kind: "export" | "backup"): Promise<{ bytes: Uint8Array; filename: string; omittedCount?: number } | undefined> {
    const s = this.session;
    if (s === undefined) return undefined;
    let attachments: ReadonlyArray<EncodeAttachment> = [];
    let omitted = 0;
    let message: string | undefined;
    if (this.entryList.length > 0) {
      const payloads = await this.service().exportPayloads();
      if (payloads.ok) {
        attachments = payloads.items;
        omitted = payloads.omittedCount;
        if (omitted > 0) message = exportOmittedLine(omitted);
      } else if (kind === "export") {
        this.exportMessage = payloads.message;
        this.notify();
        return undefined;
      } else {
        omitted = this.entryList.length;
        message = `${payloads.message} This backup keeps the attachment references but not the files.`;
      }
    }
    const bytes = await encodeCapsule({
      app: s.identity.app,
      documentId: s.identity.documentId,
      update: s.exportState(),
      ...(attachments.length > 0 ? { attachments } : {}),
    });
    if (message !== this.exportMessage) {
      this.exportMessage = message;
      this.notify();
    }
    const filename = capsuleFilename(s.identity.documentId, s.identity.replicaId, new Date(), kind);
    return omitted > 0 ? { bytes, filename, omittedCount: omitted } : { bytes, filename };
  }

  /** File import: size check and read, then the shared import body. Refused while any import (file or QR) is pending. */
  async importFile(file: File): Promise<void> {
    const run = this.beginImport("file");
    if (run === undefined) return;
    // Three size branches (design 10.2). A: up to 16 MiB, the existing path, one read, no slice. B: above 16 MiB and
    // up to the attachment capsule bound, only a recognized version 2 header continues. C: above that, refused unread.
    if (file.size > ATTACHMENT_CAPSULE_MAX_BYTES) {
      run.reject("OversizedRaw");
      return;
    }
    if (file.size > DEFAULT_MAX_CAPSULE_BYTES) {
      if (typeof file.slice !== "function") {
        run.reject("OversizedRaw");
        return;
      }
      let head: Uint8Array;
      try {
        head = new Uint8Array(await file.slice(0, 7).arrayBuffer());
      } catch {
        run.reject("ReadFailed");
        return;
      }
      if (run.stale()) return;
      if (inspectCapsuleHeader(head).version !== 2) {
        run.reject("OversizedRaw");
        return;
      }
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      run.reject("ReadFailed");
      return;
    }
    if (run.stale()) return;
    if (inspectCapsuleHeader(bytes.subarray(0, 7)).version === 2) {
      await this.prepareAttachmentImport(run, bytes);
      return;
    }
    await this.applyImport(run, bytes);
  }

  /**
   * Import bytes that are already in memory (the QR path). Same pipeline, view and stale-result guard as a file import.
   * Refused while any import is pending. Returns false when nothing ran (no open session, or an import is pending).
   * With `opts.sha256`, the checksum counts as "in flight" synchronously, before the first await, and as "applied" for
   * the rest of the open session once the capsule applied (saved or not).
   */
  async importBytes(bytes: Uint8Array, source: ImportSource, opts?: { sha256?: string }): Promise<boolean> {
    const run = this.beginImport(source);
    if (run === undefined) return false;
    const sha = opts?.sha256;
    if (sha !== undefined) this.inFlightQr.add(sha);
    try {
      await this.applyImport(run, bytes, sha);
    } finally {
      if (sha !== undefined && !run.stale()) this.inFlightQr.delete(sha);
    }
    return true;
  }

  private beginImport(source: ImportSource): ImportRun | undefined {
    const s = this.session;
    if (s === undefined || this.boardId === undefined) return undefined;
    if (this.importView?.state === "importing") return undefined;
    this.pendingReview = undefined;
    const boardId = this.boardId;
    const gen = this.generation;
    const stale = (): boolean => this.generation !== gen || this.session !== s;
    this.importView = { state: "importing", message: "Importing capsule...", source };
    for (const fn of [...this.importStartListeners]) fn(source);
    this.notify();
    const reject = (
      code: CapsuleErrorCode | "TypeError" | "ReadFailed",
      meta?: { app?: string; documentId?: string; reason?: string },
    ): void => {
      if (stale()) return;
      this.importView = { state: "rejected", code, message: mapCapsuleError(code, { documentId: boardId }, meta), source };
      this.notify();
    };
    return { s, source, stale, reject };
  }

  private async applyImport(run: ImportRun, bytes: Uint8Array, qrSha?: string): Promise<void> {
    const { s, source, stale, reject } = run;
    const before = this.model;
    const beforeRefIds = new Set(this.entryList.map((e) => e.id));
    try {
      const r = await (source === "qr"
        ? importCapsuleIntoPersisted(s, bytes, { maxCapsuleBytes: QR_MAX_CAPSULE_BYTES })
        : importCapsuleIntoPersisted(s, bytes));
      if (stale()) return;
      if (qrSha !== undefined) this.appliedQr.add(qrSha);
      // A capsule without attachment files can still carry references (a reference-only version 1 capsule).
      this.discoverRefs();
      const readable = this.refresh();
      const newRefs = this.entryList.filter((e) => !beforeRefIds.has(e.id));
      const note = newRefs.length > 0 ? await this.unavailableNote(newRefs) : undefined;
      if (newRefs.length > 0 && stale()) return;
      const noteField = note !== undefined ? { attachmentNote: note } : {};
      const after = this.model;
      // A failed re-read keeps the last good model, so a diff would be empty and misleading: suppress it.
      const diff = readable && before !== undefined && after !== undefined ? diffBoards(before, after) : undefined;
      const staleFlag = readable ? {} : { workspaceStale: true as const };
      if (r.persisted) {
        this.importView = {
          state: "applied-saved",
          message: "Capsule applied and saved locally.",
          metadata: r.metadata,
          ...(diff !== undefined ? { diff } : {}),
          ...staleFlag,
          ...noteField,
          source,
        };
      } else {
        this.importView = {
          state: "applied-unsaved",
          code: r.saveError?.code ?? "Unknown",
          message: "Capsule applied, but NOT saved to this device",
          metadata: r.metadata,
          ...(diff !== undefined ? { diff } : {}),
          ...staleFlag,
          ...noteField,
          source,
        };
      }
      this.notify();
    } catch (err) {
      if (stale()) return;
      if (isCapsuleError(err)) {
        let meta: { app?: string; documentId?: string } | undefined;
        if (err.code === "DocumentIdentityMismatch" || err.code === "AppIdentityMismatch") {
          try {
            const d = await decodeCapsule(bytes);
            meta = { app: d.metadata.app, documentId: d.metadata.documentId };
          } catch {
            meta = undefined;
          }
          if (stale()) return;
        }
        reject(err.code, meta);
      } else {
        reject("TypeError");
      }
    }
  }

  // ---- attachments ----
  /** Live attachment references whose card exists (references are never counted by their bytes). */
  get attachmentCount(): number {
    return this.entryList.length;
  }

  private kit(): Kit {
    this.kitInstance ??= createKit();
    return this.kitInstance;
  }

  private ownerExistsOn(replica: Replica, ownerId: string): boolean {
    return replica.collection(cardAdapter).getResult(ownerId).ok;
  }

  private service(): AttachmentService {
    this.attachmentService ??= new AttachmentService({
      current: () => this.refs,
      open: () => this.openRefs(),
      store: {
        hasMany: async (hashes) => (await this.ensureStore()).hasMany(hashes),
        get: async (hash) => (await this.ensureStore()).get(hash),
        putMany: async (items) => (await this.ensureStore()).putMany(items),
      },
      now: this.deps.now ?? (() => Date.now()),
      replicaId: this.replicaId ?? "unknown",
      ownerExists: (id) => this.cards?.getResult(id).ok === true,
    });
    return this.attachmentService;
  }

  /** Open the live attachment collection. Only called before the first write, or when references already exist. */
  private openRefs(): GuardedCollection<AttachmentRef> {
    if (this.refs !== undefined) return this.refs;
    const s = this.session;
    if (s === undefined) throw new TypeError("no open session");
    this.refs = s.collection(attachmentAdapter);
    return this.refs;
  }

  private ensureStore(): Promise<AttachmentStore> {
    if (this.store !== undefined) return Promise.resolve(this.store);
    if (this.storePromise !== undefined) return this.storePromise;
    const gen = this.generation;
    const open = this.deps.openAttachmentStore ?? openAttachmentStore;
    const p = open({ dbName: DB_NAME }).then((store) => {
      if (this.generation !== gen) {
        store.close();
        throw new Error("the session ended while the file store was opening");
      }
      this.store = store;
      return store;
    });
    this.storePromise = p;
    p.catch(() => {
      if (this.storePromise === p) this.storePromise = undefined;
    });
    return p;
  }

  /**
   * Lazy open rule: the live attachment collection is opened only when the live state already holds references
   * (found with a scratch replica that writes nothing) or before the first attach. An attachment-free board never
   * opens it, so its state, saves and capsules stay exactly as before the feature.
   */
  private discoverRefs(): void {
    const s = this.session;
    if (s === undefined) return;
    try {
      const kept = probeReferences({
        kit: this.kit(),
        appId: APP_ID,
        documentId: s.identity.documentId,
        state: s.exportState().bytes,
        ownerExists: (replica, ownerId) => this.ownerExistsOn(replica, ownerId),
      });
      if (kept.length > 0 && this.refs === undefined && this.phase !== "recovery") this.openRefs();
    } catch {
      /* reading references is best effort: the board itself is unaffected */
    }
  }

  private readEntries(): ReadonlyArray<AttachmentEntry> {
    if (this.refs !== undefined) return this.service().list();
    const s = this.session;
    if (this.phase !== "recovery" || s === undefined) return [];
    // Non-mutable recovery session: read through a scratch replica, never open the live collection.
    return probeReferences({
      kit: this.kit(),
      appId: APP_ID,
      documentId: s.identity.documentId,
      state: s.exportState().bytes,
      ownerExists: (replica, ownerId) => this.ownerExistsOn(replica, ownerId),
    });
  }

  /** Re-read the references (one listResults call), group them by card and start the availability check. */
  private syncAttachments(): void {
    let entries: ReadonlyArray<AttachmentEntry>;
    try {
      entries = this.readEntries();
    } catch {
      return;
    }
    this.entryList = entries;
    this.rebuildViews();
    const hashes = [...new Set(entries.map((e) => e.ref.sha256))].sort();
    const token = hashes.join(",");
    if (token === this.availabilityToken) return;
    this.availabilityToken = token;
    if (hashes.length === 0) {
      this.missing = new Set();
      return;
    }
    void this.loadAvailability(hashes, token);
  }

  private rebuildViews(): void {
    const by = new Map<string, AttachmentView[]>();
    let total = 0;
    for (const { id, ref } of this.entryList) {
      total += ref.size;
      const list = by.get(ref.ownerId) ?? [];
      list.push({
        id,
        ownerId: ref.ownerId,
        name: ref.name,
        size: ref.size,
        sha256: ref.sha256,
        typeLabel: typeLabelOfName(ref.name),
        available: !this.missing.has(ref.sha256),
      });
      by.set(ref.ownerId, list);
    }
    this.attachmentViews = by;
    this.attachmentTotalBytes = total;
  }

  private async loadAvailability(hashes: ReadonlyArray<string>, token: string): Promise<void> {
    const gen = this.generation;
    let missing: Set<string>;
    try {
      const present = await (await this.ensureStore()).hasMany(hashes);
      missing = new Set(hashes.filter((h) => !present.has(h)));
    } catch {
      // No usable store: nothing can be confirmed present.
      missing = new Set(hashes);
    }
    if (this.generation !== gen || this.availabilityToken !== token) return;
    const same = missing.size === this.missing.size && [...missing].every((h) => this.missing.has(h));
    if (same) return;
    this.missing = missing;
    this.rebuildViews();
    this.notify();
  }

  /** Forget what is known about stored content and look again (after an import or a failed download). */
  private invalidateAvailability(): void {
    this.availabilityToken = "";
    this.missing = new Set();
  }

  private async unavailableNote(newRefs: ReadonlyArray<AttachmentEntry>): Promise<string | undefined> {
    const hashes = [...new Set(newRefs.map((e) => e.ref.sha256))];
    let present: ReadonlySet<string>;
    try {
      present = await (await this.ensureStore()).hasMany(hashes);
    } catch {
      present = new Set();
    }
    const n = newRefs.filter((e) => !present.has(e.ref.sha256)).length;
    return n > 0 ? unavailableSentence(n) : undefined;
  }

  /** Add files to a new card. The files are stored first: when storing fails nothing is created and the draft stays. */
  async addCardWithAttachments(title: string, notes: string, prepared: ReadonlyArray<PreparedAttachmentLike>): Promise<AttachOutcome> {
    if (prepared.length === 0) {
      this.addCard(title, notes);
      return this.editError === undefined ? { ok: true, notes: [] } : { ok: false, message: this.editError.message };
    }
    const refused = this.attachRefusal(prepared.length);
    if (refused !== undefined) return { ok: false, message: refused };
    const gen = this.generation;
    const s = this.session;
    try {
      await (await this.ensureStore()).putMany(prepared.map((p) => ({ sha256: p.sha256, bytes: p.bytes })));
    } catch (err) {
      return { ok: false, message: storeFailureMessage(err) };
    }
    if (this.generation !== gen || this.session !== s || this.phase !== "ready") {
      return { ok: false, message: "The board changed while the files were being stored. Nothing was added." };
    }
    const id = newCardId(() => crypto.randomUUID());
    if (!this.createCard(id, title, notes)) {
      return { ok: false, message: this.editError?.message ?? "The card could not be added. Nothing was added." };
    }
    return this.addRefs(id, prepared, gen);
  }

  /** Add files to an existing card. */
  async attachToCard(cardId: string, prepared: ReadonlyArray<PreparedAttachmentLike>): Promise<AttachOutcome> {
    if (prepared.length === 0) return { ok: true, notes: [] };
    const refused = this.attachRefusal(prepared.length);
    if (refused !== undefined) return { ok: false, message: refused };
    const gen = this.generation;
    const s = this.session;
    try {
      await (await this.ensureStore()).putMany(prepared.map((p) => ({ sha256: p.sha256, bytes: p.bytes })));
    } catch (err) {
      return { ok: false, message: storeFailureMessage(err) };
    }
    if (this.generation !== gen || this.session !== s || this.phase !== "ready") {
      return { ok: false, message: "The board changed while the files were being stored. Nothing was added." };
    }
    return this.addRefs(cardId, prepared, gen);
  }

  private attachRefusal(adding: number): string | undefined {
    if (this.phase !== "ready") return "Attachments cannot be changed right now. Nothing was added.";
    if (this.attachmentCount + adding > MAX_ATTACHMENTS_PER_DOCUMENT) return tooManyMessage();
    return undefined;
  }

  private async addRefs(ownerId: string, prepared: ReadonlyArray<PreparedAttachmentLike>, gen: number): Promise<AttachOutcome> {
    const notes: string[] = [];
    let added = 0;
    try {
      for (const p of prepared) {
        const r = await this.service().add(ownerId, p);
        if (this.generation !== gen) return { ok: false, message: "The board changed while the files were being added." };
        if (r.status === "added") added += 1;
        else if (r.status === "alreadyAttached") notes.push(`${p.name} is already attached to this card.`);
        else notes.push(r.message);
      }
    } catch {
      this.refresh();
      return { ok: false, message: "The attachments could not be added. Your card was kept." };
    }
    this.refresh();
    if (added > 0) this.announce(added === 1 ? "1 attachment added." : `${added} attachments added.`);
    return { ok: true, notes };
  }

  /** Remove the reference only. The stored file stays on this device. */
  removeAttachmentRef(refId: string): boolean {
    if (this.phase !== "ready") return false;
    const entry = this.entryList.find((e) => e.id === refId);
    if (entry === undefined) return false;
    try {
      this.service().remove(refId);
    } catch {
      this.editError = mapEditError("unexpected");
      this.notify();
      return false;
    }
    this.refresh();
    this.announce(`Removed attachment ${entry.ref.name}. The file stays on this device.`);
    return true;
  }

  /** Download one attachment. Bytes that fail verification are treated exactly like missing bytes. */
  async downloadAttachment(refId: string): Promise<"downloaded" | "unavailable"> {
    const entry = this.entryList.find((e) => e.id === refId);
    if (entry === undefined) return "unavailable";
    const gen = this.generation;
    let bytes: Uint8Array | undefined;
    try {
      bytes = await this.service().readBytes(entry.ref);
    } catch {
      bytes = undefined;
    }
    if (this.generation !== gen) return "unavailable";
    if (bytes === undefined) {
      this.missing = new Set([...this.missing, entry.ref.sha256]);
      this.rebuildViews();
      this.notify();
      return "unavailable";
    }
    (this.deps.download ?? downloadAttachment)(bytes, entry.ref.name);
    return "downloaded";
  }

  /** Decode, identity-check and verify an attachment capsule without applying anything, then hold it for review. */
  private async prepareAttachmentImport(run: ImportRun, bytes: Uint8Array): Promise<void> {
    const { s, stale, reject } = run;
    const boardId = this.boardId;
    if (boardId === undefined) return;
    let decoded: DecodedAnyCapsule;
    try {
      decoded = await decodeAnyCapsule(bytes);
    } catch (err) {
      if (stale()) return;
      if (isCapsuleError(err, "AttachmentRejected") && err.reason === "ManifestMalformed") {
        // The header says version 2 but the metadata is not a version 2 manifest this build can read: an unknown
        // format, reported exactly as the pre-attachment reader reported these bytes.
        reject("UnsupportedVersion");
      } else if (isCapsuleError(err)) {
        reject(err.code, err.reason !== undefined ? { reason: err.reason } : undefined);
      } else {
        reject("TypeError");
      }
      return;
    }
    if (stale()) return;
    if (decoded.metadata.app !== APP_ID) {
      reject("AppIdentityMismatch", { app: decoded.metadata.app, documentId: decoded.metadata.documentId });
      return;
    }
    if (decoded.metadata.documentId !== boardId) {
      reject("DocumentIdentityMismatch", { app: decoded.metadata.app, documentId: decoded.metadata.documentId });
      return;
    }
    let summary: ReviewSummary;
    try {
      summary = await this.reviewSummary(s, decoded, boardId);
    } catch (err) {
      if (stale()) return;
      if (err instanceof ImportVerificationError) reject("AttachmentRejected", { reason: err.reason });
      else if (isCapsuleError(err)) reject(err.code, err.reason !== undefined ? { reason: err.reason } : undefined);
      else reject("TypeError");
      return;
    }
    if (stale()) return;
    this.pendingReview = { bytes, generation: this.generation, session: s };
    this.importView = { state: "review", message: "Review attachments before importing.", review: summary, source: "file" };
    this.focusRequest = { kind: "review-heading" };
    this.notify();
  }

  private verifyInput(s: PersistSession, decoded: DecodedAnyCapsule, boardId: string, localBlobs: ReadonlySet<string>): VerifyInput {
    return {
      kit: this.kit(),
      appId: APP_ID,
      documentId: boardId,
      state: s.exportState().bytes,
      ownerExists: (replica, ownerId) => this.ownerExistsOn(replica, ownerId),
      update: decoded.update,
      blobs: new Map(decoded.attachments.map((a) => [a.sha256, a.bytes])),
      localRefIds: new Set(this.entryList.map((e) => e.id)),
      localBlobs,
    };
  }

  private async reviewSummary(s: PersistSession, decoded: DecodedAnyCapsule, boardId: string): Promise<ReviewSummary> {
    let v = await verifyImportReferences(this.verifyInput(s, decoded, boardId, new Set()));
    if (v.contentNotIncludedCount > 0) {
      const hashes = v.rows.filter((r) => !r.delivered).map((r) => r.sha256);
      let present: ReadonlySet<string> = new Set();
      try {
        present = await (await this.ensureStore()).hasMany(hashes);
      } catch {
        /* nothing can be confirmed present */
      }
      v = await verifyImportReferences(this.verifyInput(s, decoded, boardId, present));
    }
    return {
      destination: boardId,
      rows: v.rows.map((r) => ({ ...r, ownerLabel: this.cardTitle(r.ownerId) ?? "a card in this capsule" })),
      newReferenceCount: v.newReferenceCount,
      alreadyHereCount: v.alreadyHereCount,
      uniqueBlobCount: v.uniqueBlobCount,
      totalBytes: v.totalBytes,
      contentNotIncludedCount: v.contentNotIncludedCount,
    };
  }

  private cardTitle(id: string): string | undefined {
    const m = this.model;
    if (m === undefined) return undefined;
    for (const col of ["todo", "doing", "done"] as const) {
      const p = m.columns[col].find((x) => x.id === id);
      if (p !== undefined) return p.card.title;
    }
    return undefined;
  }

  /** Apply the held attachment capsule. Single flight: the held bytes are consumed before the first await. */
  async confirmPendingImport(): Promise<void> {
    const p = this.pendingReview;
    if (p === undefined || this.importPending) return;
    if (p.generation !== this.generation || p.session !== this.session) {
      this.pendingReview = undefined;
      if (this.importView?.state === "review") this.importView = undefined;
      this.notify();
      return;
    }
    const run = this.beginImport("file");
    if (run === undefined) return;
    await this.applyAttachmentImport(run, p.bytes);
  }

  /** Drop the held capsule. Nothing was applied or stored. */
  discardPendingImport(): void {
    if (this.pendingReview === undefined && this.importView?.state !== "review") return;
    this.pendingReview = undefined;
    if (this.importView?.state === "review") this.importView = undefined;
    this.focusRequest = { kind: "import-file" };
    this.notify();
  }

  private async applyAttachmentImport(run: ImportRun, bytes: Uint8Array): Promise<void> {
    const { s, stale, reject } = run;
    const boardId = this.boardId;
    if (boardId === undefined) return;
    const before = this.model;
    const beforeRefIds = new Set(this.entryList.map((e) => e.id));
    try {
      const store = await this.ensureStore();
      if (stale()) return;
      const r = await importCapsuleWithAttachments(s, store.asSink(), bytes, {
        // Re-verifies the references against the decoded blobs at confirm time, so a held buffer cannot bypass it.
        verifyDecoded: async (decoded) => {
          await verifyImportReferences(this.verifyInput(s, decoded, boardId, new Set()));
        },
      });
      if (stale()) return;
      this.discoverRefs();
      this.invalidateAvailability();
      const readable = this.refresh();
      const after = this.model;
      const diff = readable && before !== undefined && after !== undefined ? diffBoards(before, after) : undefined;
      const newRefs = this.entryList.filter((e) => !beforeRefIds.has(e.id));
      const note = newRefs.length > 0 ? await this.unavailableNote(newRefs) : undefined;
      if (stale()) return;
      const added = r.attachments.added.length;
      const reused = r.attachments.reused.length;
      const cardsAdded = diff !== undefined ? countDiffLines(diff).added : 0;
      const common = {
        metadata: r.metadata,
        ...(diff !== undefined ? { diff } : {}),
        ...(readable ? {} : { workspaceStale: true as const }),
        attachmentsAdded: added,
        attachmentsReused: reused,
        ...(note !== undefined ? { attachmentNote: note } : {}),
        source: "file" as const,
      };
      if (r.persisted) {
        this.importView = { state: "applied-saved", message: importMessage(cardsAdded, added, reused, true), ...common };
      } else {
        this.importView = {
          state: "applied-unsaved",
          code: r.saveError?.code ?? "Unknown",
          message: "Capsule applied, but NOT saved to this device",
          ...common,
        };
      }
      this.notify();
    } catch (err) {
      if (stale()) return;
      if (err instanceof ImportVerificationError) {
        reject("AttachmentRejected", { reason: err.reason });
      } else if (isCapsuleError(err)) {
        let meta: { app?: string; documentId?: string; reason?: string } = err.reason !== undefined ? { reason: err.reason } : {};
        if (err.code === "DocumentIdentityMismatch" || err.code === "AppIdentityMismatch") {
          try {
            const d = await decodeAnyCapsule(bytes);
            meta = { app: d.metadata.app, documentId: d.metadata.documentId };
          } catch {
            /* the message falls back to the generic text */
          }
          if (stale()) return;
        }
        reject(err.code, meta);
      } else if (isPersistenceError(err)) {
        this.importView = { state: "rejected", code: err.code, message: `${storeFailureMessage(err)}`, source: "file" };
        this.notify();
      } else {
        reject("TypeError");
      }
    }
  }
  /** True while a capsule import (file or QR) is running. Change board, Update now, file import and QR scan refuse to run meanwhile. */
  get importPending(): boolean {
    return this.importView?.state === "importing";
  }

  /** Read-only view of the session generation: changes whenever the session is replaced or dropped. */
  get sessionGeneration(): number {
    return this.generation;
  }

  /** Called from dropSession(). Returns an unsubscribe. */
  onSessionEnd(listener: () => void): () => void {
    this.sessionEndListeners.add(listener);
    return () => this.sessionEndListeners.delete(listener);
  }

  /** Called synchronously when an import (file or QR) starts, before its first await. Returns an unsubscribe. */
  onImportStart(listener: (source: ImportSource) => void): () => void {
    this.importStartListeners.add(listener);
    return () => this.importStartListeners.delete(listener);
  }

  /**
   * True when a QR import of this capsule checksum applied in the current open session or is in flight. Only QR imports
   * are recorded: a capsule imported by file and later scanned is not detected here (the merge is idempotent).
   */
  hasAppliedQr(sha256: string): boolean {
    return this.appliedQr.has(sha256) || this.inFlightQr.has(sha256);
  }

  /** Update now: settle pending edits, then run `apply` only if the flush succeeded. Refused while an import is pending. */
  async requestUpdate(apply: () => void): Promise<boolean> {
    if (this.importPending) return false;
    const ok = await this.settle();
    if (ok && !this.importPending) apply();
    return ok;
  }

  /** Settle pending edits: flush. Returns false (and keeps the error alert) if saving fails. */
  async settle(): Promise<boolean> {
    const s = this.session;
    if (s === undefined) return true;
    try {
      await s.flush();
      return true;
    } catch {
      return false;
    }
  }

  /** Leave an error screen for the join form, releasing any session still held. */
  openJoin(): void {
    const s = this.session;
    this.dropSession();
    if (s !== undefined) void s.dispose().catch(() => undefined);
    this.boardId = undefined;
    this.phase = "join";
    this.notify();
  }

  // ---- leaving ----
  /** Settle pending edits (close flushes), release the lock. A failed close keeps a recovery-only session. */
  async changeBoard(): Promise<void> {
    const s = this.session;
    if (s === undefined || this.busy || this.importPending) return;
    this.busy = true;
    try {
      await s.close();
      this.dropSession();
      this.toJoin();
    } catch (err) {
      if (isPersistenceError(err, "CloseFailedError")) {
        this.phase = "recovery";
        this.recoveryMessage =
          "Could not save before closing. Your changes are still shown below but are NOT saved to this device. Download a backup capsule, or discard the unsaved changes and switch.";
        this.notify();
      } else {
        this.dropSession();
        this.fail(UNEXPECTED_ERROR, false);
      }
    } finally {
      this.busy = false;
    }
  }

  async discardAndSwitch(): Promise<void> {
    const s = this.session;
    if (s === undefined) return;
    try {
      await s.dispose();
    } catch {
      /* the session is dropped either way */
    }
    this.dropSession();
    this.toJoin();
  }

  private dropSession(): void {
    this.generation += 1;
    this.appliedQr.clear();
    this.inFlightQr.clear();
    if (this.importView?.state === "importing" || this.importView?.state === "review") this.importView = undefined;
    this.pendingReview = undefined;
    this.store?.close();
    this.store = undefined;
    this.storePromise = undefined;
    this.refs = undefined;
    this.attachmentService = undefined;
    this.entryList = [];
    this.attachmentViews = new Map();
    this.attachmentTotalBytes = 0;
    this.missing = new Set();
    this.availabilityToken = "";
    this.exportMessage = undefined;
    for (const fn of [...this.sessionEndListeners]) fn();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.session = undefined;
    this.cards = undefined;
    this.model = undefined;
  }

  private toJoin(): void {
    try {
      this.storage.removeItem(LAST_BOARD_KEY);
    } catch {
      /* ignore */
    }
    history.replaceState(null, "", location.pathname + location.search);
    this.boardId = undefined;
    this.importView = undefined;
    this.editError = undefined;
    this.notice = undefined;
    this.save = { state: "saved", info: { sequence: 0 } };
    this.phase = "join";
    this.notify();
  }
}
