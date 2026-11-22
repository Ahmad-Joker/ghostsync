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
import type { AttachmentStore, GuardedCollection, PersistSession, SaveState, SaveStateInfo } from "@ghostsync/persist";
import { APP_ID, DB_NAME, LAST_DOCUMENT_KEY, MAX_BYTES } from "../config.js";
import { formatRoute, parseRoute, validateDocumentId } from "../identity/document-id.js";
import { getOrCreateReplicaId } from "../identity/replica-id.js";
import { checklistItemAdapter, incidentAdapter, type ChecklistItem, type IncidentDetails } from "../model/adapters.js";
import {
  EVIDENCE_OWNER_ID,
  NEEDS_DETAILS_TEXT,
  attachmentAdapter,
  exportOmittedLine,
  importMessage,
  unavailableSentence,
  type AttachmentRef,
  type AttachmentView,
  type ReviewSummary,
} from "../model/attachments.js";
import { diffModels, type ModelDiff } from "../model/diff.js";
import { newItemId } from "../model/ids.js";
import { readModel, type Model } from "../model/read-model.js";
import {
  addItem,
  commitIncidentField,
  commitItemField,
  createIncident,
  discardItem,
  moveItem,
  restoreIncident,
  restoreItem,
} from "../model/write.js";
import {
  isSchemaMismatch,
  mapCapsuleError,
  mapEditError,
  type EditErrorInfo,
  mapPersistError,
  SCHEMA_MISMATCH_MESSAGE,
  UNEXPECTED_ERROR,
} from "../state/errors.js";
import { capsuleFilename } from "../transfer/filename.js";

export type Phase = "join" | "in-use" | "error" | "ready" | "recovery";

export interface ImportView {
  /** `review`: an attachment-bearing capsule was checked and is held; nothing is applied until it is confirmed. */
  readonly state: "importing" | "review" | "applied-saved" | "applied-unsaved" | "rejected";
  readonly code?: string;
  readonly message: string;
  readonly diff?: ModelDiff;
  /** Metadata of the applied capsule (AC-FL-013-7). Absent while importing and for rejected results. */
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
}

export interface SaveView {
  readonly state: SaveState;
  readonly info: SaveStateInfo;
}

/** What the view should focus after the next render. Consumed once. */
export type FocusRequest = { readonly kind: "review-heading" } | { readonly kind: "import-file" };

/** Optional seams for tests. The defaults are the real store, the real download and the real clock. */
export interface SessionDeps {
  readonly openReplica?: typeof openReplica;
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

interface ImportRun {
  readonly s: PersistSession;
  readonly stale: () => boolean;
  readonly reject: (code: CapsuleErrorCode | "TypeError" | "ReadFailed", meta?: { app?: string; documentId?: string; reason?: string }) => void;
}

function storeFailureMessage(err: unknown): string {
  const code = isPersistenceError(err) ? err.code : undefined;
  if (code === "QuotaExceededError") {
    return "There is not enough storage space on this device to keep these files. Nothing was added. Free browser storage, then try again.";
  }
  return "These files could not be stored on this device. Nothing was added. Try again, or reload the page.";
}

/** Session ownership, save state and import/export flow. The ONLY module that holds the session. */
export class SessionController {
  phase: Phase = "join";
  documentId: string | undefined;
  replicaId: string | undefined;
  restored = false;
  model: Model | undefined;
  save: SaveView = { state: "saved", info: { sequence: 0 } };
  importView: ImportView | undefined;
  errorMessage = "";
  errorAllowsRetry = false;
  /** Last failed edit in the ready workspace (REQ-FL-009 edit-error visibility). Separate from save and import state. */
  editError: EditErrorInfo | undefined;
  joinMessage = "";
  recoveryMessage = "";
  busy = false;
  focusRequest: FocusRequest | undefined;
  /** Live evidence files of the incident (valid references whose incident record exists). Updated on every refresh. */
  attachmentViews: ReadonlyArray<AttachmentView> = [];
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
  /** True while a version 2 review check or confirmed import runs. Only the new path reads or sets it. */
  private attachmentRunning = false;
  /** Bumped whenever the session is replaced or dropped. An import captures it at start and is discarded if it changed. */
  private generation = 0;
  private session: PersistSession | undefined;
  private incidents: GuardedCollection<IncidentDetails> | undefined;
  private items: GuardedCollection<ChecklistItem> | undefined;
  private unsubscribe: (() => void) | undefined;

  constructor(
    private readonly storage: Storage,
    private readonly notify: () => void,
    private readonly announce: (text: string) => void,
    private readonly deps: SessionDeps = {},
  ) {}

  /** Resolve the document from the route, then the remembered one; otherwise show the join form. */
  async start(hash: string): Promise<void> {
    let id = parseRoute(hash);
    if (id === undefined) {
      try {
        const remembered = this.storage.getItem(LAST_DOCUMENT_KEY);
        if (remembered !== null) {
          const v = validateDocumentId(remembered);
          if (v.ok) id = v.documentId;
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
    const v = validateDocumentId(raw);
    if (!v.ok) {
      this.joinMessage = v.message;
      this.phase = "join";
      this.notify();
      return false;
    }
    this.busy = true;
    try {
      this.joinMessage = "";
      this.documentId = v.documentId;
      let replicaId: string;
      try {
        replicaId = getOrCreateReplicaId(this.storage, v.documentId, () => crypto.randomUUID());
      } catch {
        return this.fail(
          "This browser blocks local storage, so FieldLedger cannot keep a stable device identity. Allow site storage, then reload.",
          false,
        );
      }
      this.replicaId = replicaId;
      let session: PersistSession;
      try {
        session = await (this.deps.openReplica ?? openReplica)({
          app: APP_ID,
          documentId: v.documentId,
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
        this.incidents = session.collection(incidentAdapter);
        this.items = session.collection(checklistItemAdapter);
        this.model = readModel(this.incidents, this.items);
      } catch (err) {
        await session.dispose().catch(() => undefined);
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
        this.storage.setItem(LAST_DOCUMENT_KEY, v.documentId);
      } catch {
        /* remembering the document is optional */
      }
      history.replaceState(null, "", formatRoute(v.documentId));
      this.importView = undefined;
      this.editError = undefined;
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
      if (state === "saved" && info.sequence > 0) this.announce("Saved locally");
      else if (state === "error") this.announce("Changes are NOT saved to this device");
    }
    this.notify();
  }

  /**
   * Re-read the model from listResults(). If the read throws (for example a schema mismatch brought in by a remote
   * change, which makes every collection operation throw), the LAST SUCCESSFULLY READ model is kept: no phase change,
   * no thrown exception. Returns whether the read succeeded. Schema problems at OPEN are handled in open().
   */
  refresh(): boolean {
    if (this.incidents === undefined || this.items === undefined) return false;
    let ok = true;
    try {
      this.model = readModel(this.incidents, this.items);
    } catch {
      ok = false;
    }
    this.syncAttachments();
    this.notify();
    return ok;
  }

  // ---- edits (each reads CURRENT state and writes only the changed field) ----
  private guard(fn: () => void): void {
    if (this.phase !== "ready") return;
    try {
      fn();
    } catch (err) {
      // A failed edit stays in the ready workspace: phase, save state and the last good model are untouched.
      // No re-read: a rejected put validates before it mutates, and on a schema mismatch every collection
      // operation (including listResults) would throw the same error.
      this.editError = mapEditError(isSchemaMismatch(err) ? "schema-mismatch" : "unexpected");
      this.notify();
      return;
    }
    this.editError = undefined;
    this.refresh();
  }

  /** Clear the edit error (explicit Dismiss). */
  dismissEditError(): void {
    if (this.editError === undefined) return;
    this.editError = undefined;
    this.notify();
  }

  createIncidentDetails(title: string): void {
    this.guard(() => {
      if (this.incidents !== undefined) createIncident(this.incidents, title);
    });
  }
  setIncidentField<K extends keyof IncidentDetails>(field: K, value: IncidentDetails[K]): void {
    this.guard(() => {
      if (this.incidents !== undefined) commitIncidentField(this.incidents, field, value);
    });
  }
  addChecklistItem(text: string): void {
    this.guard(() => {
      if (this.items !== undefined && this.replicaId !== undefined) {
        addItem(this.items, newItemId(() => crypto.randomUUID()), text, this.replicaId, Date.now());
      }
    });
  }
  setItemField<K extends keyof ChecklistItem>(id: string, field: K, value: ChecklistItem[K]): void {
    this.guard(() => {
      if (this.items !== undefined) commitItemField(this.items, id, field, value);
    });
  }
  move(id: string, delta: -1 | 1): void {
    this.guard(() => {
      if (this.items !== undefined) moveItem(this.items, id, delta);
    });
  }
  deleteItem(id: string): void {
    this.guard(() => {
      if (this.items !== undefined) discardItem(this.items, id);
    });
  }
  restoreInvalidItem(id: string): void {
    const row = this.model?.invalid.find((r) => r.id === id);
    this.guard(() => {
      if (this.items !== undefined && row !== undefined && this.replicaId !== undefined) {
        restoreItem(this.items, id, row.fields, this.replicaId, Date.now());
      }
    });
  }
  restoreInvalidIncident(): void {
    const inc = this.model?.incident;
    this.guard(() => {
      if (this.incidents !== undefined && inc?.kind === "invalid") restoreIncident(this.incidents, inc.fields);
    });
  }
  discardInvalidIncident(): void {
    this.guard(() => {
      if (this.incidents === undefined) return;
      // The evidence references of the discarded details go with them; the stored files stay.
      for (const e of this.entryList) this.refs?.delete(e.id);
      this.incidents.delete("incident");
    });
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
   * Build the capsule bytes. With live evidence references the stored files travel inside it (capsule version 2);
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

  /** True while a capsule import is running (UI only). The new-path refusals use `attachmentRunning`, never this. */
  get importPending(): boolean {
    return this.importView?.state === "importing";
  }

  /**
   * File import. The version 1 path keeps every line, state sequence and its lack of any refusal or generation check
   * from before the feature (AC-ATT-010-10). Two dispatch statements hand a recognized version 2 file to the new path:
   * one in the large-file branch and one right after the single read.
   */
  async importFile(file: File): Promise<void> {
    const s = this.session;
    if (s === undefined || this.documentId === undefined) return;
    const documentId = this.documentId;
    this.importView = { state: "importing", message: "Importing capsule..." };
    this.notify();
    const reject = (code: CapsuleErrorCode | "TypeError" | "ReadFailed", meta?: { app?: string; documentId?: string }): void => {
      this.importView = { state: "rejected", code, message: mapCapsuleError(code, { documentId }, meta) };
      this.notify();
    };
    if (file.size > DEFAULT_MAX_CAPSULE_BYTES) {
      if (file.size <= ATTACHMENT_CAPSULE_MAX_BYTES && typeof file.slice === "function") {
        let head: Uint8Array | undefined;
        try {
          head = new Uint8Array(await file.slice(0, 7).arrayBuffer());
        } catch {
          head = undefined;
        }
        if (head !== undefined && inspectCapsuleHeader(head).version === 2) {
          let big: Uint8Array | undefined;
          try {
            big = new Uint8Array(await file.arrayBuffer());
          } catch {
            reject("ReadFailed");
            return;
          }
          await this.prepareAttachmentImport(big);
          return;
        }
      }
      reject("OversizedRaw");
      return;
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      reject("ReadFailed");
      return;
    }
    if (bytes[6] === 2) {
      await this.prepareAttachmentImport(bytes);
      return;
    }
    const before = this.model;
    const beforeRefIds = new Set(this.entryList.map((e) => e.id));
    try {
      const r = await importCapsuleIntoPersisted(s, bytes);
      // A capsule without attachment files can still carry references (a reference-only version 1 capsule).
      this.discoverRefs();
      const readable = this.refresh();
      const newRefs = this.entryList.filter((e) => !beforeRefIds.has(e.id));
      const note = newRefs.length > 0 ? await this.unavailableNote(newRefs) : undefined;
      const noteField = note !== undefined ? { attachmentNote: note } : {};
      const after = this.model;
      // A failed re-read keeps the last good model, so a diff would be empty and misleading: suppress it.
      const diff = readable && before !== undefined && after !== undefined ? diffModels(before, after) : undefined;
      const stale = readable ? {} : { workspaceStale: true as const };
      if (r.persisted) {
        this.importView = {
          state: "applied-saved",
          message: "Capsule applied and saved locally.",
          metadata: r.metadata,
          ...(diff !== undefined ? { diff } : {}),
          ...stale,
          ...noteField,
        };
      } else {
        this.importView = {
          state: "applied-unsaved",
          code: r.saveError?.code ?? "Unknown",
          message: "Capsule applied, but NOT saved to this device",
          metadata: r.metadata,
          ...(diff !== undefined ? { diff } : {}),
          ...stale,
          ...noteField,
        };
      }
      this.notify();
    } catch (err) {
      if (isCapsuleError(err)) {
        let meta: { app?: string; documentId?: string } | undefined;
        if (err.code === "DocumentIdentityMismatch" || err.code === "AppIdentityMismatch") {
          try {
            const d = await decodeCapsule(bytes);
            meta = { app: d.metadata.app, documentId: d.metadata.documentId };
          } catch {
            meta = undefined;
          }
        }
        reject(err.code, meta);
      } else {
        reject("TypeError");
      }
    }
  }

  /** Start a new-path run (version 2 review or confirm). Undefined when another new-path run is in progress. */
  private startAttachmentRun(): ImportRun | undefined {
    const s = this.session;
    if (s === undefined || this.documentId === undefined || this.attachmentRunning) return undefined;
    this.attachmentRunning = true;
    this.pendingReview = undefined;
    const documentId = this.documentId;
    const gen = this.generation;
    const stale = (): boolean => this.generation !== gen || this.session !== s;
    const reject = (
      code: CapsuleErrorCode | "TypeError" | "ReadFailed",
      meta?: { app?: string; documentId?: string; reason?: string },
    ): void => {
      if (stale()) return;
      this.importView = { state: "rejected", code, message: mapCapsuleError(code, { documentId }, meta) };
      this.notify();
    };
    return { s, stale, reject };
  }
  // ---- attachments (incident evidence) ----
  /** Live evidence references whose incident record exists (references are never counted by their bytes). */
  get attachmentCount(): number {
    return this.entryList.length;
  }

  private kit(): Kit {
    this.kitInstance ??= createKit();
    return this.kitInstance;
  }

  private ownerExistsOn(replica: Replica, ownerId: string): boolean {
    return replica.collection(incidentAdapter).getResult(ownerId).ok;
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
      ownerExists: (id) => this.incidents?.getResult(id).ok === true,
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
   * (found with a scratch replica that writes nothing) or before the first attach. An attachment-free incident never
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
      /* reading references is best effort: the incident itself is unaffected */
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

  /** Re-read the references (one listResults call), build the evidence list and start the availability check. */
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
    const list: AttachmentView[] = [];
    let total = 0;
    for (const { id, ref } of this.entryList) {
      total += ref.size;
      list.push({
        id,
        ownerId: ref.ownerId,
        name: ref.name,
        size: ref.size,
        sha256: ref.sha256,
        typeLabel: typeLabelOfName(ref.name),
        available: !this.missing.has(ref.sha256),
      });
    }
    this.attachmentViews = list;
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

  /** Whether evidence can be attached now: the incident record must exist (it owns the references). */
  get canAttach(): boolean {
    return this.phase === "ready" && this.model?.incident.kind === "ok";
  }

  /** Add evidence files to the incident. The files are stored first: when storing fails nothing is added. */
  async attachEvidence(prepared: ReadonlyArray<PreparedAttachmentLike>): Promise<AttachOutcome> {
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
      return { ok: false, message: "The incident changed while the files were being stored. Nothing was added." };
    }
    return this.addRefs(prepared, gen);
  }

  private attachRefusal(adding: number): string | undefined {
    if (this.phase !== "ready") return "Attachments cannot be changed right now. Nothing was added.";
    if (this.model?.incident.kind !== "ok") return NEEDS_DETAILS_TEXT;
    if (this.attachmentCount + adding > MAX_ATTACHMENTS_PER_DOCUMENT) return tooManyMessage();
    return undefined;
  }

  private async addRefs(prepared: ReadonlyArray<PreparedAttachmentLike>, gen: number): Promise<AttachOutcome> {
    const notes: string[] = [];
    let added = 0;
    try {
      for (const p of prepared) {
        const r = await this.service().add(EVIDENCE_OWNER_ID, p);
        if (this.generation !== gen) return { ok: false, message: "The incident changed while the files were being added." };
        if (r.status === "added") added += 1;
        else if (r.status === "alreadyAttached") notes.push(`${p.name} is already attached to this incident.`);
        else notes.push(r.message);
      }
    } catch {
      this.refresh();
      return { ok: false, message: "The attachments could not be added." };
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
  private async prepareAttachmentImport(bytes: Uint8Array): Promise<void> {
    const run = this.startAttachmentRun();
    if (run === undefined) return;
    try {
      await this.runPrepare(run, bytes);
    } finally {
      this.attachmentRunning = false;
    }
  }

  private async runPrepare(run: ImportRun, bytes: Uint8Array): Promise<void> {
    const { s, stale, reject } = run;
    const documentId = this.documentId;
    if (documentId === undefined) return;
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
    if (decoded.metadata.documentId !== documentId) {
      reject("DocumentIdentityMismatch", { app: decoded.metadata.app, documentId: decoded.metadata.documentId });
      return;
    }
    let summary: ReviewSummary;
    try {
      summary = await this.reviewSummary(s, decoded, documentId);
    } catch (err) {
      if (stale()) return;
      if (err instanceof ImportVerificationError) reject("AttachmentRejected", { reason: err.reason });
      else if (isCapsuleError(err)) reject(err.code, err.reason !== undefined ? { reason: err.reason } : undefined);
      else reject("TypeError");
      return;
    }
    if (stale()) return;
    this.pendingReview = { bytes, generation: this.generation, session: s };
    this.importView = { state: "review", message: "Review attachments before importing.", review: summary };
    this.focusRequest = { kind: "review-heading" };
    this.notify();
  }

  private verifyInput(s: PersistSession, decoded: DecodedAnyCapsule, documentId: string, localBlobs: ReadonlySet<string>): VerifyInput {
    return {
      kit: this.kit(),
      appId: APP_ID,
      documentId,
      state: s.exportState().bytes,
      ownerExists: (replica, ownerId) => this.ownerExistsOn(replica, ownerId),
      update: decoded.update,
      blobs: new Map(decoded.attachments.map((a) => [a.sha256, a.bytes])),
      localRefIds: new Set(this.entryList.map((e) => e.id)),
      localBlobs,
    };
  }

  private async reviewSummary(s: PersistSession, decoded: DecodedAnyCapsule, documentId: string): Promise<ReviewSummary> {
    let v = await verifyImportReferences(this.verifyInput(s, decoded, documentId, new Set()));
    if (v.contentNotIncludedCount > 0) {
      const hashes = v.rows.filter((r) => !r.delivered).map((r) => r.sha256);
      let present: ReadonlySet<string> = new Set();
      try {
        present = await (await this.ensureStore()).hasMany(hashes);
      } catch {
        /* nothing can be confirmed present */
      }
      v = await verifyImportReferences(this.verifyInput(s, decoded, documentId, present));
    }
    return {
      destination: documentId,
      rows: v.rows,
      newReferenceCount: v.newReferenceCount,
      alreadyHereCount: v.alreadyHereCount,
      uniqueBlobCount: v.uniqueBlobCount,
      totalBytes: v.totalBytes,
      contentNotIncludedCount: v.contentNotIncludedCount,
    };
  }

  /** Apply the held attachment capsule. Single flight: the held bytes are consumed before the first await. */
  async confirmPendingImport(): Promise<void> {
    const p = this.pendingReview;
    if (p === undefined || this.attachmentRunning) return;
    if (p.generation !== this.generation || p.session !== this.session) {
      this.pendingReview = undefined;
      if (this.importView?.state === "review") this.importView = undefined;
      this.notify();
      return;
    }
    const run = this.startAttachmentRun();
    if (run === undefined) return;
    try {
      this.importView = { state: "importing", message: "Importing capsule..." };
      this.notify();
      await this.applyAttachmentImport(run, p.bytes);
    } finally {
      this.attachmentRunning = false;
    }
  }

  /** Drop the held capsule. Nothing was applied or stored. */
  discardPendingImport(): void {
    if (this.attachmentRunning) return;
    if (this.pendingReview === undefined && this.importView?.state !== "review") return;
    this.pendingReview = undefined;
    if (this.importView?.state === "review") this.importView = undefined;
    this.focusRequest = { kind: "import-file" };
    this.notify();
  }

  private async applyAttachmentImport(run: ImportRun, bytes: Uint8Array): Promise<void> {
    const { s, stale, reject } = run;
    const documentId = this.documentId;
    if (documentId === undefined) return;
    const before = this.model;
    const beforeRefIds = new Set(this.entryList.map((e) => e.id));
    try {
      const store = await this.ensureStore();
      if (stale()) return;
      const r = await importCapsuleWithAttachments(s, store.asSink(), bytes, {
        // Re-verifies the references against the decoded blobs at confirm time, so a held buffer cannot bypass it.
        verifyDecoded: async (decoded) => {
          await verifyImportReferences(this.verifyInput(s, decoded, documentId, new Set()));
        },
      });
      if (stale()) return;
      this.discoverRefs();
      this.invalidateAvailability();
      const readable = this.refresh();
      const after = this.model;
      const diff = readable && before !== undefined && after !== undefined ? diffModels(before, after) : undefined;
      const newRefs = this.entryList.filter((e) => !beforeRefIds.has(e.id));
      const note = newRefs.length > 0 ? await this.unavailableNote(newRefs) : undefined;
      if (stale()) return;
      const added = r.attachments.added.length;
      const reused = r.attachments.reused.length;
      const itemsAdded = diff !== undefined ? diff.addedItems.length : 0;
      const common = {
        metadata: r.metadata,
        ...(diff !== undefined ? { diff } : {}),
        ...(readable ? {} : { workspaceStale: true as const }),
        attachmentsAdded: added,
        attachmentsReused: reused,
        ...(note !== undefined ? { attachmentNote: note } : {}),
      };
      if (r.persisted) {
        this.importView = { state: "applied-saved", message: importMessage(itemsAdded, added, reused, true), ...common };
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
        this.importView = { state: "rejected", code: err.code, message: storeFailureMessage(err) };
        this.notify();
      } else {
        reject("TypeError");
      }
    }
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
    this.documentId = undefined;
    this.phase = "join";
    this.notify();
  }

  // ---- leaving ----
  /** Settle pending edits (close flushes), release the lock. A failed close keeps a recovery-only session. */
  async changeIncident(): Promise<void> {
    const s = this.session;
    if (s === undefined || this.busy) return;
    if (this.attachmentRunning || this.pendingReview !== undefined) return;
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
        try {
          this.model = this.incidents !== undefined && this.items !== undefined ? readModel(this.incidents, this.items) : this.model;
        } catch {
          /* keep last model */
        }
        this.syncAttachments();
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
    if (this.importView?.state === "review" || (this.attachmentRunning && this.importView?.state === "importing")) this.importView = undefined;
    this.pendingReview = undefined;
    this.store?.close();
    this.store = undefined;
    this.storePromise = undefined;
    this.refs = undefined;
    this.attachmentService = undefined;
    this.entryList = [];
    this.attachmentViews = [];
    this.attachmentTotalBytes = 0;
    this.missing = new Set();
    this.availabilityToken = "";
    this.exportMessage = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.session = undefined;
    this.incidents = undefined;
    this.items = undefined;
    this.model = undefined;
  }

  private toJoin(): void {
    try {
      this.storage.removeItem(LAST_DOCUMENT_KEY);
    } catch {
      /* ignore */
    }
    history.replaceState(null, "", location.pathname + location.search);
    this.documentId = undefined;
    this.importView = undefined;
    this.editError = undefined;
    this.save = { state: "saved", info: { sequence: 0 } };
    this.phase = "join";
    this.notify();
  }

  /** Best-effort: commit a focused draft on page hide. Durability is only claimed after Persist confirms. */
  onPageHide(): void {
    const el = document.activeElement;
    if (el instanceof HTMLElement) el.blur();
  }
}
