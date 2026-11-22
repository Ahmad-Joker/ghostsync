# File Attachments in GhostSync Capsules: Design
Status: PLANNED. Nothing here is implemented, no test named here has run, and EV-PHYS is NOT RUN. Baseline: branch
`feat/qr-transfer`, HEAD `34165cd`. Revision 4 (spec round 4, correction only) answers the round 3 findings (section 18); revision 3 answered round 2 (section 17). Requirement IDs refer to `requirements.md`; task numbers refer to `tasks.md`.

## 1. Overview
Attachments are three separate things that meet only at a SHA-256 hash. (1) A small immutable reference record in the
CRDT document (Kit collection `attachment`, scalar fields). (2) The bytes, in a new IndexedDB object store `attachments`
keyed by the hash. (3) A new capsule version, byte 2, that carries a manifest and the bytes after the Kit update. A new
package `@ghostsync/attachments` owns type validation, filename sanitization, limits, the reference adapter and a small
service; `packages/capsule` gains the version 2 codec and an atomic import function; `packages/persist` gains the store
and the database migration; the two apps gain UI and a prepare-then-confirm import path used only for version 2
capsules. The Kit and `packages/qr-transfer` are not modified. Attachment-free capsules keep the exact bytes they have
today.
Amended 2026-11 closeout: Kit performance exception. The sentence above is superseded for `packages/kit` only: one performance-only, behavior-identical internal
optimization of `listResults` is permitted (section 6.1, D-ATT-23, AC-ATT-017-3, AC-ATT-017-6, AC-ATT-017-7, AC-ATT-017-8). `packages/qr-transfer` stays unmodified. There is no Kit API, type, schema, serialization, validation, recovery, error or ordering change.
Non-goals (amended 2026-11 closeout): no Kit API change, no Kit schema or serialization change, no caching, no change to any other Kit function, no relaxation of AC-ATT-010-14 (the 3,000-reference case stays in scope).

## 2. Repository facts the design relies on (verified in code at 34165cd)
- Capsule v1 (`packages/capsule/src/format.ts`, `encode.ts`, `decode.ts`, `metadata.ts`): `GSCAP\0` (6) | version (1) |
  `metaLength` u32 BE (4) | UTF-8 JSON metadata | Kit full-state update. `HEADER_LENGTH` 11, `COVERED_OFFSET` 7. Metadata has
  exactly six keys (`formatVersion`, `app`, `documentId`, `updateByteLength`, `sha256`, `createdAt`). The checksum is SHA-256
  of bytes `[7..end)` with the 64 hex characters of `sha256` treated as ASCII `0`. `DEFAULT_MAX_CAPSULE_BYTES` 16 MiB,
  `DEFAULT_MAX_UPDATE_BYTES` 8 MiB. `readHeader` accepts version 1 only; 2 to 255 is `UnsupportedVersion`. The existing
  `version.test.ts` asserts `[2, 3, 128, 255]` stay `UnsupportedVersion` through `decodeCapsule`.
- `token-scan.ts` finds top-level keys structurally and skips nested values, so a nested array of objects containing a
  `sha256` key does not confuse placeholder location (test U-ATT-23 asserts this).
- Import: `importCapsuleIntoPersisted(target, bytes, opts)` decodes, checks identity before apply, `applyUpdate`, then
  `flush`; a flush failure is `persisted: false`.
- Persist: one IndexedDB database per app (`dbName` `patchboard` or `fieldledger`), `DB_VERSION = 1`, one store `replicas`
  (`keyPath: storageKey`). `onupgradeneeded` creates only missing stores. `PersistSession` does not expose its connection,
  so an attachment store opens its own connection to the same database.
- Kit: values are scalars; an entity is one Y.Map key per field; LWW per field key; `delete(id)` removes all field keys in
  one transaction; a concurrent re-put re-creates every key it wrote (add-wins); collections are independent per
  `(app, entityType)`.
- PatchBoard `SessionController`: file import applies immediately (`importFile` -> `applyImport`), `importPending` is
  `importView.state === "importing"`, a generation counter guards stale results, `dropSession()` clears QR sets. FieldLedger
  `SessionController.importFile` also applies immediately and has no generation counter, no `importPending` and no double-import guard. QR: `showQr()` builds the capsule
  with `buildCapsule("export")` and refuses more than `QR_MAX_CAPSULE_BYTES` (1232).
- CSP in both apps: `default-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; img-src 'self' data:`.
- Both `ghostsync-theme.css` files are byte-identical (SHA-256 `2A867AEB72FB094384F3C03C9D3D2C0A31333DA1D64E49DA36161DDAB5D58A5B`),
  guarded by `theme-parity.test.ts`.
- `PatchBoard` and `FieldLedger` can delete cards and checklist items (`deleteCard`, `deleteItem`).
- There is no `AGENTS.md`. Steering: product, architecture, coding, testing, security, ui.

## 3. Architecture and rejected alternatives
Chosen: reference in CRDT, bytes in a hash-addressed IndexedDB store, bytes carried by capsule version 2, shared logic in a
new `@ghostsync/attachments` package.

Rejected alternatives:
| Alternative | Why rejected |
| --- | --- |
| Blob as Base64 or bytes inside the Yjs document | Violates the requirement; every replica and every capsule carries every file forever; the 8 MiB update bound makes 5 MiB files impossible; merges of large values are slow |
| Trailing section after a version 1 capsule | A v1 reader sees `updateByteLength != remainder` and reports `Malformed`, not `UnsupportedVersion`; the six-key rule fails; QR and golden bytes would be at risk |
| Optional fields in version 1 metadata | Changes attachment-free bytes when present only, but still breaks the exact six-key rule for old readers that would report `Malformed`; also couples manifest limits to v1 |
| A second container format (zip, tar) or a second file extension | A second capsule system; forbidden |
| Attachment fields on `card` and `incident` records | Changes existing schemas (version bump, invalid-record paths, existing tests); a record holds one value per field so a list needs a delimiter hack |
| One CRDT record holding a JSON list of attachments | LWW per field loses concurrent additions; violates the "concurrent additions are both preserved" rule |
| Reference id from filename | Same-name files would collide; renaming would change identity |
| Deleting blobs when a reference is removed | Cannot see other documents in the same origin database; an in-flight import or another card may still need the bytes |
| Storing blobs inside the existing `replicas` record | Re-saving a board would rewrite all file bytes on every edit; the record has an 8 MiB cap |
| Placing validation inside `packages/capsule` or each app | Capsule would bloat; apps would duplicate security logic, which the architecture steering forbids |
| Placing the store in the apps | Storage belongs to `packages/persist` by steering |
| Image previews through Blob URLs | Decode bombs, CSP `blob:` addition, larger attack surface; deferred (D-ATT-6) |
| Compression of payloads | Complexity and bomb risk; the payload is mostly already compressed (images, Office files); deferred |

## 4. Capsule format version 2
### 4.1 Byte layout (all integers unsigned, big-endian)
```
offset  size  field
0       6     magic "GSCAP\0"                          unchanged
6       1     version = 0x02                           v1 files keep 0x01
7       4     metaLength (u32)                         unchanged framing; v2 maximum 65,536
11      N     metadata JSON, UTF-8                     same structural scanner as v1
11+N    M     Kit full-state update                    M = metadata.updateByteLength
11+N+M  P     attachment payload region                blobs concatenated in manifest order, raw, no padding
```
`P = sum(manifest[i].size)`. Total length `= 11 + N + M + P`. The metadata JSON of a v2 capsule has exactly these keys, in this
written order: `formatVersion` (the number `2`), `app`, `documentId`, `updateByteLength`, `sha256`, `createdAt`,
`attachments`. Key order is fixed by the encoder so output is deterministic; the decoder accepts any order the scanner
accepts but requires the exact key set (unknown key: `ManifestMalformed`).

### 4.2 Manifest
`attachments` is an array of 1 to 20 objects with exactly these keys:
| Key | Rule |
| --- | --- |
| `sha256` | 64 lowercase hex characters, unique within the capsule |
| `size` | integer 1 to 5,242,880 |
| `offset` | integer; offset of the first byte relative to the start of the payload region |
| `name` | string, canonical sanitized form (`sanitizeFilename(name) === name`), 1 to 120 code units |
| `mime` | exactly the canonical MIME of the extension of `name` (allow-list table, section 5). The encoder ALWAYS writes that canonical value and never `ref.mime`; the decoder requires exact equality, otherwise `ManifestMalformed` |

Duplicate keys: the manifest is read with a duplicate-key-rejecting reader. `JSON.parse` keeps the last of two equal keys and the top-level scanner skips nested values, so the decoder scans every entry object (nested entries too) for a repeated key before it trusts the parsed value; a repeated key is `ManifestMalformed`.

Order: the encoder sorts manifest entries by `sha256` ascending (byte-wise on the lowercase hex string) and writes the blobs in that order, so
the same set of files always produces the same bytes. The decoder requires that order (`ManifestMalformed` otherwise). Offsets are
contiguous and ascending: `offset[0] = 0`, `offset[i] = offset[i-1] + size[i-1]`; there are no gaps, no overlap and no trailing
bytes. `sum(size) <= 20 MiB`. Names are display metadata only; they are never used as paths. One blob is carried once even when
several references use it; the manifest name is the name of one of those references (the first by reference id order). It is
used for the type check inside `decodeAnyCapsule` (step 11) only. Its `mime` is the canonical MIME of that name even when a merged reference carries another same-family MIME: a merged reference `a.txt` with `mime: "text/markdown"` exports as manifest `name: "a.txt"`, `mime: "text/plain"`, so a device can always import its own export. The review and the final per-reference validation use the
references that will actually be applied (section 4.7), not the manifest names. Each reference keeps its own name in the CRDT.

### 4.3 Versioning, compatibility and old readers
- The encoder writes version 1 whenever `attachments` is absent or empty, through the unchanged v1 code path. The golden
  tests prove byte identity against HEAD `34165cd` output.
- `decodeCapsule` stays version 1 only. A v2 capsule fails with the existing `UnsupportedVersion` in every reader that has not been taught
  version 2 (older builds and the QR path), and cannot be misparsed because the version byte is checked before the metadata.
- `decodeAnyCapsule` accepts 1 and 2 and returns `{ metadata, update, attachments }`, with `attachments` empty for version 1.
- Both paths verify the same outer checksum; v2 covers manifest and payload because they sit inside `[7..end)`.
- `formatVersion` in the metadata must equal the header version byte; disagreement is `Malformed`.
- Reference-only capsules (decision D-ATT-19). A document that has references but whose blobs are all missing locally (or omitted by the
  sender) exports as a version 1 capsule, because the manifest would be empty. It still counts as "has attachments" for QR gating on the
  sending side (section 10.1). The receiving side keeps the unchanged immediate import (the path is chosen by the version byte only, section 10.2): no review
  is added, because the capsule carries no bytes and every name is re-sanitized by `fromFields`. The imported references show as
  `Unavailable on this device.` and the announcement counts them (section 10.2). A later version 2 capsule that carries the bytes restores them
  (section 8). A scanned QR frame follows the existing import path unchanged; a frame that carries attachment bytes is version 2 and is rejected.
- Constants: `CAPSULE_FORMAT_VERSION_ATTACHMENTS = 2`; `MAX_V2_META_BYTES = 65_536`;
  `ATTACHMENT_CAPSULE_MAX_BYTES = 11 + 65_536 + DEFAULT_MAX_UPDATE_BYTES + 20 MiB = 29,425,675`. The v1 default of 16 MiB is unchanged
  for v1 capsules, so attachment-free import keeps its bound.

### 4.4 Parse order (decision before allocation)
`decodeAnyCapsule(bytes, opts)` performs these steps in order; each failure throws a `CapsuleError` and nothing is allocated for
payloads, hashed or staged before the step that needs it:
1. Argument is a `Uint8Array`.
2. `bytes.length` against the maximum after reading only the first 7 bytes: `OversizedRaw`. For EVERY version byte other than 2 (0, 1 and 3 to 255) the maximum is
   the version 1 maximum: `opts.maxCapsuleBytes` if given, else `DEFAULT_MAX_CAPSULE_BYTES` (exactly today's behavior, where `decodeCapsule` checks the raw size first for any
   version byte). Versions 0 and 3 to 255 above that limit therefore return `OversizedRaw` WITHOUT a full read or copy; within the legacy size boundary they continue to
   fail through the existing behavior (`readHeader`: `UnsupportedVersion` for 3 to 255, `Malformed` for 0). Maximum for version 2 only: `min(opts.maxCapsuleBytes ?? Infinity,
   ATTACHMENT_CAPSULE_MAX_BYTES)` (29,425,675), so a caller that passes a small cap (the QR import path passes 1,232) also caps version 2 input.
   Length below 11 bytes: `Malformed`. The file-level reading that precedes this call in the apps is specified in section 10.2 (three size branches).
3. Owned snapshot of the bytes (one copy, bounded by step 2).
4. Magic, version. Version 1: continue through the existing v1 steps unchanged. Version 0: `Malformed`. Above 2: `UnsupportedVersion`.
5. `metaLength` is at most `MAX_V2_META_BYTES` and at most `length - 11`: `Malformed`. This precedes any UTF-8 or JSON work.
6. Structural metadata scan, exact key set, `formatVersion === 2`, canonical `createdAt`, then the manifest array, read with the duplicate-key-rejecting reader of section 4.2.
7. Manifest shape: count 1 to 20; per entry key set, hex shape, `size` bounds, running total at most 20 MiB, `name` canonical,
   `mime` exactly equal to the canonical MIME of the extension of `name`, no repeated key in any entry, hash uniqueness, ascending `sha256` order, offset contiguity.
8. `updateByteLength` bounds (at most 8 MiB) and `11 + N + updateByteLength + sum(size) === bytes.length`: `Malformed`.
9. Outer checksum over `[7..end)` with the placeholder: `ChecksumMismatch`.
10. Per blob: slice (a view, not a copy), SHA-256 equals the manifest value: `AttachmentRejected` reason `BadHash`.
11. Per blob: `validateAttachmentBytes(name, mime, bytes)` (section 5): `AttachmentRejected` reasons `DisallowedType`, `TypeMismatch`,
    `MacroContent`.
12. Return the decoded result. Nothing has been applied or stored.
Identity checks (app, document) happen in the import function after step 12, but before any staging call (section 4.6). The
review controller path performs steps 1 to 12 plus identity before showing the review, so a wrong-board capsule is refused
before the review appears.

### 4.5 Public API additions (`@ghostsync/capsule`, additive)
- `encodeCapsule(input)` with optional `attachments?: ReadonlyArray<{ sha256, name, mime, bytes }>` (the encoder verifies
  each `sha256` equals the SHA-256 of `bytes`, applies the same bounds and returns v1 bytes when the list is empty).
- `decodeAnyCapsule(bytes, opts?)`, `inspectCapsuleHeader(first7)`, `capsuleHasAttachments(bytes)`.
- `importCapsuleWithAttachments(target, sink, bytes, opts)` with the structural `AttachmentSink`
  `{ stage(items): Promise<{ added: string[]; reused: string[] }>; rollback(hashes: string[]): Promise<void>; exclusive<T>(run: () => Promise<T>): Promise<T> }`
  and `opts.verifyDecoded?(decoded): void | Promise<void>`, a hook that may be asynchronous (the Office check inflates through `DecompressionStream`) and that throws or rejects with `CapsuleError` (code `AttachmentRejected`); `importCapsuleWithAttachments` AWAITS it, after the identity check and BEFORE `sink.exclusive`; it runs after
  the identity check and before any staging (section 4.7 supplies it). `sink.exclusive` is the only function that takes the store lock; `stage` and `rollback` are called from inside it and never take it again (section 4.6).
- New error code `AttachmentRejected` with a `reason` property; existing codes are unchanged. All new code throws only `CapsuleError`.
`@ghostsync/capsule` imports `@ghostsync/attachments` (allow-list, limits, validator, sanitizer) and nothing from persist.

### 4.6 Atomic import
`importCapsuleWithAttachments`: (1) `decodeAnyCapsule` (pure); (2) identity check against `target`; (2b) `await opts.verifyDecoded(decoded)` (awaited before `sink.exclusive`; reference
checks, section 4.7); (3) inside `sink.exclusive(...)`: `sink.stage(items)` writes every verified blob in one `readwrite` transaction (phase (c) of section 7),
reporting `added` and `reused`; (4) still inside the exclusive section, `target.applyUpdate(update)`; on failure `sink.rollback(added)`
removes only the keys this call added and the error is rethrown as `SdkRejection`; (5) after the exclusive section ends, `target.flush()`
whose failure gives `persisted: false` (applied but not saved, blobs kept). Version 1 bytes route to the unchanged
`importCapsuleIntoPersisted`. Staging before applying means a reference never points to a blob that was never received.
Why exclusive (spec review 1, finding 3): a second tab of the same origin, or a second import, could run `putMany` for a hash that this
import staged, see it as `reused`, add a reference, and then lose the bytes to this import's rollback. Stage, apply and rollback
therefore run inside one critical section named `ghostsync-attachments:<dbName>`, and every other write to the store takes the same section.
Lock mechanics (spec review 2, finding 1). The section is a Web Lock (`navigator.locks.request(name, { mode: "exclusive" }, fn)`) when the API
exists, so it spans tabs. A Web Lock cannot be acquired a second time by its own holder: a nested `request` for the same name queues behind the
holder, which would never finish, so the import would wait for itself. The store therefore has two layers and the rule is structural:
- Internal layer, never exported: `putManyLocked(items)` and `deleteLocked(hashes)` ASSUME the section is held. They contain the IndexedDB
  transactions and never call `navigator.locks.request` or the mutex.
- Public layer: `putMany(items)` is `exclusive(() => putManyLocked(items))` and `delete(hashes)` is `exclusive(() => deleteLocked(hashes))`.
  Each acquires the section exactly once.
- Import sink: `store.asSink()` returns `{ exclusive, stage, rollback }` where `exclusive` is the store's single acquisition function, `stage` is
  `putManyLocked` and `rollback` is `deleteLocked` (a no-op without Web Locks). `importCapsuleWithAttachments` calls `sink.exclusive` once and calls
  `stage`, `applyUpdate` and `rollback` inside the callback. It never calls the public `putMany` or `delete`, and no code path calls a public store
  method while holding the section (a test-side guard fails the test if it happens).
So one import issues exactly one `locks.request` call. Without Web Locks an in-process mutex of the same two-layer shape is used and `sink.rollback`
becomes a no-op (it deletes nothing), because cross-tab exclusion cannot be shown; bytes staged by the failed import then stay unreferenced (L-4).
The section is held for one staging transaction plus one synchronous `applyUpdate` (and one rollback transaction on failure) and released before
`flush`. A concurrent public `putMany` waits for the section and resolves after the import ends. A crash between steps 3 and 4 leaves unreferenced
blobs, which is harmless and documented (L-4, L-6). The section spans staging, apply and rollback only; a local delete of an owner that
happens between `verifyDecoded` and `applyUpdate` can leave at worst unreferenced bytes (L-4). Tests: U-ATT-32
(lock count, queued public call, rollback, no-lock fallback), U-ATT-24 (capsule side calls `sink.exclusive` once), U-ATT-30.
### 4.7 App-side reference verification (prepare and confirm)
The capsule package cannot read Kit records, so the check that connects the manifest to the references that will be applied lives in
`@ghostsync/attachments` as `verifyImportReferences(input)` and is called by the app controller. `attachments` already depends on the Kit
types and may call `createKit()` (runtime dependency on `@ghostsync/kit`, which it already lists); it never imports `@ghostsync/capsule`.
Input: `{ kit, appId, documentId, localState, update, blobs (hash -> bytes from decodeAnyCapsule), ownerExists(replica, ownerId), localRefIds, localBlobs (the set of hashes present on this device, from `hasMany`) }`.
`verifyImportReferences` is asynchronous and returns a Promise: step 4 inflates `[Content_Types].xml` through `DecompressionStream`, which has no synchronous form (`decodeCapsule`, `encodeCapsule` and `sha256Hex` are asynchronous for the same reason). The caller reads `exportState()` (`localState`) and `hasMany` (`localBlobs`) immediately before the call and passes them in; the function reads no live state itself. Steps (asynchronous only in step 4):
1. Create a scratch in-memory replica `kit.createReplica(documentId, localState)` (the local state as seed), apply the decoded Kit update, open the attachment
   collection on the scratch replica with `createAttachmentRefAdapter(appId)`, and read `listResults()`. This scratch replica is the MERGED state (local
   state plus incoming update). It is destroyed before return. Nothing is written to IndexedDB or to the live replica, and the live attachment collection is not opened.
2. Keep only references whose adapter result is valid and whose owner exists in the MERGED state (`ownerExists`: a card for PatchBoard, the record `incident` for
   FieldLedger). Owner existence is therefore never judged on the incoming document alone (an owner that exists only locally counts). Decision D-ATT-20: a valid
   reference whose owner exists in neither the local nor the incoming state is KEPT in the document (import does not reject or delete it, because a later
   import may bring the owner), HIDDEN from the review, lists, counts, the QR gate and export, and does not justify a blob. Invalid references are ignored exactly as the live lists ignore them.
3. Every manifest hash must be used by at least one kept reference; otherwise throw `CapsuleError` code `AttachmentRejected` reason
   `UnreferencedBlob`. A kept reference may be a local one (this is how a later capsule restores the bytes of references that arrived without their files).
4. For every kept reference whose hash is in the manifest, run `validateAttachmentBytes(ref.name, undefined, bytes)` and require
   `ref.mime` to be allow-listed and of the same family as the name's extension. Any failure rejects the whole capsule with
   `DisallowedType`, `TypeMismatch` or `MacroContent`. Two references sharing one hash are therefore each validated under their own name.
5. Output (for the review): rows grouped by hash, one row per kept reference that is new (id not in `localRefIds`) or whose hash is delivered by this capsule
   (sanitized `ref.name`, type label, `ref.size`, owner label: card title or `Incident`), `newReferenceCount` (kept references whose id is not in `localRefIds`),
   `alreadyHereCount`, `uniqueBlobCount`, `totalBytes` (sum of manifest sizes), and `contentNotIncludedCount` (kept new references whose hash is not in the manifest and
   for which `localBlobs` has no entry; shown as `N files whose content is not included`, and they appear as unavailable after import).
Called twice (each call awaited): at prepare time (to build the review) and, as `opts.verifyDecoded`, inside `importCapsuleWithAttachments` at confirm time
(so a held buffer cannot bypass it). `ref.size` must equal the manifest size for that hash, otherwise `ManifestMalformed`.
`probeReferences({ kit, appId, documentId, state, ownerExists })` is the same scratch-replica read without an update: it returns the kept references of a
state. The controller calls it at session open, after every import (to find out whether the live collection must now be opened, section 6) and after a version 1
import to compute the unavailable-references sentence (section 10.2).
## 5. Type validation (`@ghostsync/attachments`)
`validateAttachmentBytes(name, declaredMime | undefined, bytes)` returns `{ ok: true, mime, family } | { ok: false, code, message }`.
Order: (1) extension from the last dot of the sanitized name; not on the allow-list: `DisallowedType`; (2) declared MIME denied list or
family conflict: `TypeMismatch`; (3) by family: image and PDF magic bytes (PDF rule below); OOXML bounded ZIP check with the OIL; text UTF-8 and JSON check.
Messages are fixed sentences naming the file, such as `report.exe: this file type is not supported. Supported types: PNG, JPEG,
WebP, PDF, text, Markdown, CSV, JSON, DOCX, XLSX, PPTX.`
- Allow-list table: `png` -> `image/png`; `jpg`, `jpeg` -> `image/jpeg`; `webp` -> `image/webp`; `pdf` -> `application/pdf`; `txt` ->
  `text/plain`; `md`, `markdown` -> `text/markdown`; `csv` -> `text/csv`; `json` -> `application/json`; `docx` ->
  `application/vnd.openxmlformats-officedocument.wordprocessingml.document`; `xlsx` -> `...spreadsheetml.sheet`; `pptx` ->
  `...presentationml.presentation`.
- PDF: the five bytes `%PDF-` must begin at an offset of at most 1,019 (so the whole marker lies in the first 1,024 bytes); offset 1,019 is accepted and 1,020
  rejected. The same number is used in requirements, tasks and U-ATT-03.
- OOXML reader and Office inspection limits (OIL). The numbers are defined once, here and in AC-ATT-001-4, and no other number is used anywhere:
  end-of-central-directory search window 65,557 bytes; at most 2,000 central entries; central directory at most 262,144 bytes; entry name at most 260 bytes;
  `[Content_Types].xml` compressed size at most 65,536 bytes and inflated size at most 262,144 bytes; XML depth at most 32. At the limit: accepted. One over: rejected.
  The reader rejects ZIP64 and encrypted flags and unsafe entry names, reads no entry other than `[Content_Types].xml`, never extracts anything and inspects entry names as strings only.
  Methods: stored (0) is read as is; deflate (8) is inflated through `DecompressionStream("deflate-raw")` with a hard output cap of 262,144 bytes (the stream is
  cancelled at the cap); every other method is unreadable.
  Fail closed (spec review 2, finding 3). The check never passes by default. Outcomes, all `ok: false`, code `TypeMismatch` and the message
  `<name>: this Office file's structure could not be verified, so it is not accepted.` unless stated:
  | Condition | Reason |
  | --- | --- |
  | `[Content_Types].xml` absent from the central directory | `OoxmlContentTypesMissing` |
  | not valid UTF-8, root element not `Types`, DOCTYPE or ENTITY, unbalanced tags, depth above 32 (the bounded parser is a hand-written tag scanner with no external dependency) | `OoxmlContentTypesMalformed` |
  | compression method not 0 or 8, encrypted flag, corrupt deflate stream, inflated size different from the declared size, `DecompressionStream` unavailable for a deflated entry | `OoxmlContentTypesUnreadable` |
  | compressed size above 65,536 or inflated size above 262,144 | `OoxmlContentTypesTooLarge` |
  | any other structural defect (central directory bounds, ZIP64, entry names, family directory) | `OoxmlStructure` |
  | entry named `vbaProject.bin`, entry under `xl/macrosheets/`, content types containing `macroEnabled` or `application/vnd.ms-office.vbaProject` | code `MacroContent`, reason `MacroPart` or `MacroContentType`, message `<name>: this Office file contains macros, which are not supported.` |
  The entry-name macro check runs on the central directory before the content types are read, so macro parts are rejected even when the XML cannot be read.
- Text: `TextDecoder("utf-8", { fatal: true })`, NUL scan, optional BOM, `JSON.parse` for `json` (size is already at most 5 MiB).
  Markup inside text is allowed (D-ATT-4): the safety property is that nothing is rendered or navigated to.
- `prepareAttachment(file)` (browser entry): checks `file.size` before `arrayBuffer()`, then sniffs and hashes. `prepareAttachments(files,
  existingCount)` returns per-file results in input order, enforcing the 20-reference limit before reading.
- `sha256Hex(bytes)` uses `crypto.subtle.digest`; failure to reach WebCrypto surfaces as a rejected result with code `HashUnavailable` (never
  a silent skip).

## 6. CRDT reference schema and Kit use
No change to `packages/kit` (amended 2026-11 closeout: Kit performance exception; the only exception is the internal `listResults` optimization of section 6.1). Each app opens `session.collection(createAttachmentRefAdapter(APP_ID))` beside its existing collections.
- Schema: `{ app, entityType: "attachment", schemaVersion: 1 }`.
- Fields (scalars): `ownerId` string 1 to 200, `sha256` 64 lowercase hex, `name` string at most 120, `mime` allow-listed, `size` integer
  1 to 5,242,880, `createdAt` non-negative integer milliseconds, `createdBy` string 1 to 64 (replica id).
- Id: `att-<ownerId>-<sha256>`. Deterministic from owner and content; never from the name.
- `validate` is strict for local writes (including exact extension and MIME agreement). `fromFields` re-sanitizes `name`, re-checks hash, size and
  that `mime` is allow-listed and of the same family as the name's extension (not the exact MIME: see merge note below), and treats a defective
  record as invalid (visible only in `listResults()`, never in the UI). The CRDT is untrusted input too. The displayed type label is derived from
  the name's extension, never from the stored `mime`.
- Growth bound, measured: seven scalar fields with a UUID owner id, a 120-character name, the longest allowed MIME and a UUID replica id
  add 1,500 bytes to the exported Kit state per reference (measured with a throwaway script against the built kit at `34165cd`: the first
  reference 1,500 bytes including the collection's schema meta key, the second also 1,500). AC-ATT-004-1 keeps 2,048 as the ceiling; task 1.4 re-measures with the real adapter and records the number.
- `service.add(ownerId, prepared)` never edits an existing reference. If `att-<ownerId>-<sha256>` already exists it does not call `put`; it returns
  `{ status: "alreadyAttached", id }` and the UI shows `<name> is already attached to this card.` (FieldLedger: `... to this incident.`) beside the file.
  Otherwise it calls `put` once, which writes all seven fields in one transaction, so a re-put after a concurrent delete resurrects a complete
  record (add-wins).
- Concurrent merge note: Kit LWW is per field key. If two replicas attach the same bytes to the same owner under different names, the merged
  record is one reference whose `name`, `mime`, `createdAt` and `createdBy` may each come from a different replica. Hash and size are identical on
  both sides, so the record stays valid; because `fromFields` accepts any same-family MIME, a mixed `a.txt` / `text/markdown` record still lists
  and downloads (type derived from the name). No field value is ever lost silently in the UI: the surviving name is shown.
- Orphans: references whose `ownerId` is not an existing card (PatchBoard) or is not `incident` (FieldLedger) are ignored by every
  list, count, gate and export. Deleting a card removes its references in the same controller call.
- Reads: the controller calls `listResults()` of the attachment collection once per refresh and groups by owner; it does not read per
  card (the Kit scans the whole map per call). Amended 2026-11 closeout: Kit performance exception. The original `listResults` additionally scanned the whole map once per
  entity id (quadratic; about 8 s for 400 references, minutes for 3,000); section 6.1 removes that repeated traversal.
- Rendering bound (spec review 4, finding 3; D-ATT-13). Constant `MAX_RENDERED_REFERENCES = 100`, exported by `@ghostsync/attachments` beside the other limits.
  Parsing is bounded by the 8 MiB update bound, but one hostile capsule can still carry thousands of valid references to one owner (about 1,500 bytes each, so about 5,000 fit;
  many references may share one hash, so the 20-blob manifest limit does not bound them). A pure helper `boundReferences(refs)` sorts deterministically by sanitized filename
  (code-unit comparison) and then by reference id, and returns `{ shown: first 100, hiddenCount }`. Every list that renders references uses it: the PatchBoard card list, the FieldLedger
  incident evidence list, the import-review table, the recovery (non-mutable session) lists and the unavailable-attachment lists. When `hiddenCount > 0` the view appends one line:
  `and N more attachments not listed here` (`and 1 more attachment not listed here` for one). This is a presentation bound only: `attachmentCount`, headline text, total bytes,
  `verifyImportReferences`, `newReferenceCount`, export gating (`TooMany` above 20), `contentNotIncludedCount` and every import and storage step operate on ALL references,
  including the unrendered ones. The helper never mutates or drops data. Tests: AC-ATT-010-14 in U-ATT-10 (`boundReferences`), U-ATT-40, U-ATT-41, U-ATT-51, E2E-ATT-16.
- Lazy open (spec review 2, finding 2; decision D-ATT-18). Verified: the Kit writes a schema meta key when a collection is opened
  (`packages/kit/src/collection.ts`). Opening the attachment collection on every board would therefore add that key to the state and the exported
  capsule of every attachment-free board, which could push a board near 1,232 bytes out of QR eligibility, make every existing board dirty once, and bump
  `data-save-sequence`. The rule is therefore lazy, and there is no fallback to opening it at session start:
  1. The controller does NOT open the live attachment collection when a session opens, when a board is shown, or when an attachment-free capsule is imported.
  2. It opens the collection (a) on the first `addAttachment` call, immediately before the first `put`, and (b) after an import or at session open only when
     `probeReferences` (section 4.7) finds at least one reference record in the live state. The probe seeds a scratch in-memory replica with `exportState()` and
     opens the collection on the scratch replica only; it writes nothing live. When references exist, the meta key already exists in that state (it travelled
     with them), so the live open writes nothing new.
  3. Until the collection is opened, `attachmentCount` is 0, no save is requested and no bytes change.
  4. `service.list`, `count` and `exportPayloads` take the references from the opened collection, or return the empty result when it is not open.
  5. Non-mutable session (recovery state). `PersistSession.collection()` asserts that the session is mutable (verified in `packages/persist/src/session.ts`), so a live open would throw. When the session is not mutable the controller uses the scratch-replica probe result for counts and lists, does NOT open the live attachment collection, and offers no attachment write (add and remove return a refused result with the existing recovery copy; no store call is made).
  Consequences: the state bytes and exported capsule bytes of an attachment-free board are identical to the pre-feature ones (AC-ATT-017-5, tests U-ATT-45, U-ATT-54
  with a fixture generated from HEAD code), QR eligibility is unchanged, and no existing e2e that reads `data-save-sequence` observes a new save.
  Cost: one scratch replica per session open and per import, bounded by the 8 MiB update bound.
- Old Kit consumers that never open the collection ignore its keys (AC-ATT-004-5 verifies).

### 6.1 Kit change plan: `listResults` single pass (amended 2026-11 closeout: Kit performance exception; D-ATT-23, AC-ATT-017-3, 017-6, 017-7, 017-8; corrected in the correction pass after spec review 6)
- Amended 2026-11 closeout, review round 9 (correction-only pass after spec review 8): checkpoint proof (c) is now an explicit path and hash chain and the allow-list status output is compared as an unordered set of exact lines (Verification (6) and Performance checkpoint below); the no-timeout-override check is `git grep --untracked` over the four allow-listed test files (AC-ATT-017-2, task 8.2). No design, threshold or allow-list change.
- Amended 2026-11 closeout, review round 8 (correction-only pass after spec review 7): the Verification (1) and (6) text, the reference extraction and the Performance checkpoint below were corrected (allow-list command, LF extraction with hash and diff, build ordering, one practicality threshold, 100-id differential cap, schema-meta cases, strict equality); the stale reference to the nonexistent number 10.5 in the test list (section 12 text) now points to task 13.6. History of the earlier passes is kept.
- Cause. `Collection.listResults()` (`packages/kit/src/collection.ts`, about line 331) builds the id set with one scan, then calls `getResult(id)` per id, and `getResult` scans the whole records map again for that id. Cost O(ids x map entries) (quadratic when each reference is one id with seven fields).
- Change (corrected 2026-11 closeout, correction pass after spec review 6). Replace the per-id re-scan inside `listResults` by ONE pass written exactly as `for (const [key, value] of map.entries())`, taking `value` from the entry at that point (no later `map.get`). The pass applies exactly the existing key filter (`key.startsWith(fieldKeyPrefix(collection))`, `parseFieldKey(key)` defined, `parsed.collection === this.#collection`) and groups the field values per entity id in per-call locals: a `Map<string, Record<string, Scalar>>` whose values are null-prototype objects filled with `Object.defineProperty(out, parsed.field, { value, enumerable: true, writable: true, configurable: true })`, as `#storedFields` does today. Record order is the first-seen order of ids in the map (the `Map` insertion order, identical to the `Set` order of `#entityIds()`); field order inside a record is the map key order (the order of definition). No caching or memoization exists beyond these per-call locals. The alternative "keys, then reads" is NOT used.
- Resolution and the shared helper. One private helper (for example `#resolve(id, fields)`) holds exactly the old `getResult` tail: the `Object.keys(fields).length === 0` check that returns `{ ok: false, reason: "absent" }` (unreachable from `listResults`, kept for `getResult`), then `try { fromFields; validate; return { ok: true, entity } } catch (cause) { return { ok: false, reason: "invalidRecord", id, fields, cause } }`. `getResult(id)` keeps `#assertSchemaCompatible()`, then `#storedFields(id)`, then the helper; it is otherwise unchanged. `listResults` calls `#assertSchemaCompatible()` once first, then runs the single pass, then for each id in first-seen order calls `#assertSchemaCompatible()` and the helper. The old code called `#assertSchemaCompatible()` once at the start of `listResults` and once more inside every `getResult(id)` before that id was read (N + 1 calls); the new code makes the same N + 1 calls, kept per id and placed before the per-id adapter calls, so the placement is preserved.
- Constraints. Per-call locals only: no module-level, instance-level or document-level cache, memo or version counter; every call reads the current map; `#assertSchemaCompatible()` is called first, exactly as today, so an incompatible handle throws the same error before any enumeration. No new export, no changed signature, no change to `index.ts`, `types.ts`, `keys.ts`, `replica.ts` or `adapter.ts` exports, no new dependency, no change to the written keys.
- Validation assumption (stated 2026-11 closeout, correction pass). The old code interleaved, per id: schema check, field read, `fromFields`, `validate`. The new code reads all fields first and then does, per id, schema check, `fromFields`, `validate`. The two orders are equivalent only if `adapter.fromFields` and `adapter.validate` do not mutate the document (they receive a plain fields object and an entity, and the Kit adapters are pure). The assumption is tested, not just stated: the differential corpus includes an adapter whose `fromFields` throws, an adapter whose `validate` throws, and a call-order recorder; the optimized and reference implementations must return or throw equivalently (same result variants, same `invalidRecord` id, fields and cause, the same ordering of later ids, the same adapter call counts and order per id), and the sha256 of the exported update bytes before and after each call is identical.
- Files allowed to change (closed allow-list, AC-ATT-017-3): `packages/kit/src/collection.ts` (only the `listResults` optimization and one private helper shared with `getResult`) and the new test files `packages/kit/tests/list-results-differential.test.ts`, `packages/kit/tests/list-results-bytes.test.ts`, `packages/kit/tests/list-results-fresh.test.ts` and `packages/kit/tests/support/reference-collection.ts`. Any other `packages/kit` path change fails the criterion. `packages/qr-transfer` and every existing Kit test and fixture stay unchanged. App-side evidence tests (3,000 references, AC-ATT-009-7) are new files under `apps/*/tests`.
- Reference implementation. `packages/kit/tests/support/reference-collection.ts` is a VERBATIM copy of the pre-change `Collection` class (with its `CollectionHost`, `GetResult` and `IncompleteRecordError` declarations) from `git show 34165cd:packages/kit/src/collection.ts`, git blob `100c596c1b8ba0b6f83af0c57c4554566c879a67`, recorded in the file header. Only the import specifiers (`./adapter.js` to `../../src/adapter.js`, and likewise for `keys`, `scalars`, `types`) and a header comment differ from the original; this is checked and recorded as evidence (review round 8). The file is written with LF endings only (explicit LF-only writer; `core.autocrlf` therefore does not change the committed content, and no `.gitattributes` exists or is added). The SHA-256 of the NORMALIZED extracted text (CRLF to LF; the blob already has no CR) is `73b5628718e857406697c667493dc1fee45fed90ac3defcb3993caa42d4bdac9` (14,561 bytes). The command is `git diff --no-index --ignore-cr-at-eol <normalized-extracted-copy> packages/kit/tests/support/reference-collection.ts`, which may show ONLY the explanatory header comment and the four changed import lines (`} from "./adapter.js";`, `} from "./keys.js";`, `import { assertScalar } from "./scalars.js";` and `import type { Scalar } from "./types.js";`, each with `./` replaced by `../../src/`; `import type * as Y from "yjs";` is unchanged). Any algorithmic difference fails AC-ATT-017-6. The check is a documented command in task 13.2(a), not a unit test (no git subprocess at test time). The copied class is `CollectionImpl<T>`. Allowed imports: `src/adapter.ts`, `src/keys.ts`, `src/scalars.ts`, `src/types.ts` (leaf modules not changed by this amendment) and `yjs` types; nothing from `src/collection.ts`. Its `#` members live inside the copied class, so no test access problem exists. The differential test constructs it with the same `CollectionHost` and the same adapter instance as the optimized class. It shares no traversal, grouping or validation code with the optimized class. Gate before 13.3: with the Kit UNMODIFIED, the full differential corpus runs reference versus current `Collection` and the results are identical; only then is `collection.ts` edited.
- Verification. (1) Differential tests (U-ATT-60): the verbatim test-local reference class above versus the optimized class, on the same `CollectionHost` and adapter, over normal, malformed, incomplete, recovered, large, remote-merged states, a throwing `fromFields` adapter, a throwing `validate` adapter and six schema-meta cases (meta absent, non-string, unparseable, `null`, wrong `schemaVersion`, and an empty collection with incompatible meta; the schema check throws plain `Error` with the messages `... (corrupt meta)`, `... (unparseable meta)` and `... stored <json> != adapter <json>` from `#assertSchemaCompatible`; for each throwing case the test requires the same constructor and message, and the same `cause` name and message where present; the absent case returns identical results without throwing). Bounds: every case uses at most 100 entity ids (the verbatim reference is quadratic, about 0.5 s at 100 ids), every differential test passes under the default 5 s vitest timeout with NO timeout override of any kind, and N = 3,000 appears only in the Kit checkpoint and in the application-level test. Strict equality: complete result tuples are compared with `toStrictEqual`; every `fields` object on both sides has `Object.getPrototypeOf(fields) === null`; `Object.keys(fields)` arrays are equal in order; record order, incomplete and invalid results (same variant, same `invalidRecord` id, fields and cause, by identity for a fixed thrown object, otherwise by constructor name and message) and error behavior are identical; equal adapter call order, and equal sha256 of exported update bytes before and after each call. (2) Byte identity (U-ATT-61): sha256 of `exportState()` and of exported update bytes for fixed documents equals constants recorded from the pre-change build; existing goldens and fixtures unchanged. (3) Kit `dist/*.d.ts` files byte-identical (sha256 before and after `pnpm.cmd --filter @ghostsync/kit build`). (4) Freshness (U-ATT-62): no stale results after mutations between calls. (5) All 112 existing Kit tests pass unchanged; capsule, persist, attachments and qr-transfer suites and both apps still pass. (6) the output of `git status --short --untracked-files=all -- packages/kit` is compared (review round 9) as an UNORDERED SET of exact lines, independent of the order in which this document lists them: exactly ONE tracked line ` M packages/kit/src/collection.ts`, exactly FOUR untracked lines (`?? packages/kit/tests/list-results-differential.test.ts`, `?? packages/kit/tests/list-results-bytes.test.ts`, `?? packages/kit/tests/list-results-fresh.test.ts`, `?? packages/kit/tests/support/reference-collection.ts`) and no other `packages/kit` path (an empty output fails); the PowerShell one-liner with `Compare-Object` and count guards is in task 13.4; ignored files such as `packages/kit/dist` do not appear in this command. Without `--untracked-files=all` the new `tests/support/` directory would collapse to one `?? packages/kit/tests/support/` line, which is not on the allow-list. `git diff --name-only -- packages/kit` lists only `packages/kit/src/collection.ts` and `git diff --name-only -- packages/qr-transfer` is empty.
- Performance checkpoint (AC-ATT-017-8, task 13.3b, review check R-ATT-09). After the optimization and BEFORE the application-level 3,000-reference test, Kit-level `listResults` is measured on a document of N = 100, 400, 800 and 3,000 attachment-shaped records built through the real Kit `Collection` API (`put` with the attachments adapter or an equivalent seven-field adapter). Median of three runs after one discarded warm-up, using a diagnostic script that lives outside `packages/kit` and imports the built Kit. Order (review round 8): the checkpoint FIRST runs `pnpm.cmd --filter @ghostsync/kit build`, then proves (a) the sha256 of `packages/kit/dist/collection.js` differs from the value recorded in task 13.1, (b) the sha256 of EVERY emitted `packages/kit/dist/**/*.d.ts` equals its 13.1 value, and (c) the script imports the freshly built optimized output, proved by a path and hash chain (review round 9): it resolves `@ghostsync/kit` to its built `dist/index.js` (not `import.meta.resolve`, which cannot see the workspace link from `.agents/tasks/file-attachments/`, and not plain `createRequire(...).resolve`, which throws `ERR_PACKAGE_PATH_NOT_EXPORTED` for the import-only `exports`; it uses `createRequire(<repo>/packages/attachments/package.json).resolve.paths(...)`, `fs.realpathSync` and `exports["."].import` as detailed in task 13.3b), REPORTS the resolved absolute path, locates `dist/collection.js` beside that entry point and reports its absolute path, sha256-hashes that exact file, requires the hash to DIFFER from the 13.1 value and to EQUAL the hash recorded immediately after the 13.3b build step, and imports the Kit from the resolved URL asserting that `CollectionImpl` from the entry `===` `CollectionImpl` from the hashed `collection.js` URL (a behavioral probe is not required). A hash of the SOURCE file `packages/kit/src/collection.ts` is NOT accepted as proof; measurement starts only after these proofs. Only the `listResults` calls are inside the timers; fixture construction and build times are recorded as DIAGNOSTICS only and are never a criterion (building 3,000 records through `put` is itself quadratic because `put` scans the map, and may take several minutes, so the command runs with an explicit command timeout of 1,800,000 ms). "Impractical" means ONLY (i) Kit `listResults` takes more than 30 seconds at N = 3,000 (median of three after one warm-up), or (ii) the ratio of the N = 3,000 time to the N = 800 time is above 8 when the N = 800 time is at least 50 ms (linear is about 3.75, quadratic about 14), exactly as in AC-ATT-017-8. If impractical, STOP and report; the Kit scope is not widened. No vitest test asserts a time.
- Runtime is recorded as diagnostic evidence only; no test asserts a time bound. Bounded rendering is proven structurally (100 rows, `and 2900 more attachments not listed here`).

## 7. Storage (`packages/persist`)
- `DB_VERSION = 2`. `onupgradeneeded` creates `replicas` if missing (unchanged) and `attachments` if missing (`keyPath: "sha256"`). It never
  deletes or rewrites stores, so version 1 data survives. Both the replica session and the attachment store use the same upgrade
  function, so whichever opens first upgrades. `onblocked` behavior is unchanged. `onversionchange` closes the connection (unchanged for the
  replica session); the attachment store handles it as described below.
- Rollout and downgrade (spec review 1, finding 4). Verified: a version 1 build calling `indexedDB.open(name, 1)` on a version 2 database fails
  with `VersionError`; the data is intact but unreachable until the build is updated. Consequences and handling:
  (a) limitation L-12: after the first run of the new build on a device, an older cached or rolled-back build cannot open any board there;
  both app READMEs say so; (b) `openDatabase` maps `VersionError` to a new `PersistenceErrorCode` `VersionMismatchError` (a distinct code, additive
  to the union) with the app copy `This device holds data saved by a newer version of the app. Reload the page to get the newest version.`,
  instead of the generic `DatabaseOpenError`; (c) the attachment store keeps its own connection and a `closed` flag set by `onversionchange`;
  each operation reopens the connection when `closed` is set, and an operation that throws `InvalidStateError` at transaction creation reopens
  once and retries once (safe because `putMany` is all-or-nothing and nothing had started); a second `InvalidStateError` is surfaced as
  `PersistenceError` `DatabaseOpenError`. Tests: U-ATT-31 (a database already at version 3 opened by version 2 code gives `VersionMismatchError`;
  `indexedDB.open(name, 1)` on a version 2 database rejects `VersionError`, documenting the downgrade), U-ATT-30 (simulated `versionchange`
  then `get` and `putMany` succeed after reopen).
- `openAttachmentStore({ dbName, maxBytes? })` returns `AttachmentStore`: `has(hash)`, `hasMany(hashes)`, `get(hash)`, `putMany(items)`,
  `delete(hashes)`, `count()`, `exclusive(run)`, `asSink()`, `close()`. Value: `{ sha256, size, bytes, storedAt }`. `exclusive` is the critical section of
  section 4.6 (`ghostsync-attachments:<dbName>`). `putMany` and `delete` are the public layer: each acquires the section once and calls the internal
  `putManyLocked` / `deleteLocked`, which assume the section is held and never request it. `asSink()` exposes the sink of section 4.6 (one acquisition in
  `exclusive`, `stage` = `putManyLocked`, `rollback` = `deleteLocked` or a no-op without Web Locks). The internal functions are not exported.
- `putMany` stores a batch in three phases, all inside the exclusive section. The lock, not an IndexedDB transaction, gives exclusivity across the phases against other writers; without Web Locks the in-process mutex gives it inside one tab only, and cross-tab writers can interleave between phases (L-4). Before any transaction each item is verified (SHA-256 equals the key, `size === bytes.length`, size at most 5 MiB). Then:
  (a) one `readonly` transaction reads the existing records for the batch keys and ends;
  (b) OUTSIDE any transaction, each existing record is hashed and its key is classified `absent`, `valid` (size and hash match; reported `reused`, not written) or `corrupt` (size or hash mismatch). The hash must not be computed inside a transaction: an IndexedDB transaction auto-commits when control returns to the event loop with no pending request, so awaiting `crypto.subtle.digest` between a read and a write in one transaction fails with `TransactionInactiveError`;
  (c) one `readwrite` transaction puts every `absent` key and every `corrupt` key (both reported `added`) and nothing else, and settles on `oncomplete` or `onabort`.
  All-or-nothing: an abort in phase (c) stores none of the batch and leaves every existing record, the corrupt ones included, as it was. The existing `mapTxError` maps `QuotaExceededError`.
- `get` returns `undefined` for an absent key or a record whose stored `size` differs from `bytes.length`.
- Ordering: blob first, then reference (`addCardWithAttachments`: `putMany`, then card and reference puts). If `putMany` fails, nothing is
  created and the draft stays.
- Removal and garbage collection: removing a reference deletes the reference only. `delete(hashes)` exists solely for import rollback.
  There is no GC and no "Free up space" action in v1 (D-ATT-7). Manual steps: remove references so nothing points at the file, then
  clear site data in the browser to reclaim space, which also deletes every local board and unexported change; export first.
- Scoping: the store is global per app origin database; references live in each document. A capsule carries only the blobs of live
  references of its document. Importing for board X stores bytes, but no UI of board Y shows them without a reference.
- Quota: errors are surfaced; the app never retries silently and never creates a reference without its bytes.
- Unavailable: after each refresh the controller calls `hasMany` once; a reference without bytes is `available: false`. The check at refresh time is existence only
  (cheap); the hash is recomputed at download and export time (section 9).

## 8. Merge semantics
| Case | Behavior | Test |
| --- | --- | --- |
| Identical bytes, two owners | two references (ids differ by owner), one stored blob | U-ATT-11, U-ATT-30 |
| Same file attached again to one owner on one replica | no write: `service.add` returns `alreadyAttached`; the existing reference keeps its name, `createdAt`, `createdBy` | U-ATT-11 |
| Same file attached concurrently to one owner on two replicas | one reference (same id); each field resolved by Kit LWW, so name, `mime`, `createdAt`, `createdBy` may come from different replicas; hash and size are identical, the record stays valid and listed | U-ATT-12 |
| Same name, different bytes | two references, two blobs, both listed | U-ATT-11 |
| Concurrent adds of different files | both present on both replicas after exchange, either order | U-ATT-12, P-ATT-03 |
| Remove a reference | that reference is deleted; the blob stays; other references still resolve | U-ATT-11 |
| Remove vs concurrent re-add | the re-add survives, record complete | U-ATT-12 |
| Delete the owner (card) | the controller removes its references; blobs stay; concurrent orphan references are ignored | U-ATT-40 |
| Re-import of the same capsule | no new reference, blobs `reused` | U-ATT-24, U-ATT-41 |
| Wrong app or document | rejected before any staging | U-ATT-24 |
| Malformed attachment (hash, offset, truncation, type, limit) | whole capsule rejected, nothing applied, nothing staged | U-ATT-23, U-ATT-24 |
| Manifest blob that no applied reference uses, or a reference whose name does not fit its bytes | whole capsule rejected (`UnreferencedBlob`, `TypeMismatch`, ...) before the review or any staging | U-ATT-27, U-ATT-41, U-ATT-51 |
| Merged document with more than 20 references | merged and counted in full; lists and the review render at most `MAX_RENDERED_REFERENCES` (100) rows plus `and N more attachments not listed here`; export refused until at most 20 | U-ATT-40, U-ATT-41 |
| Hostile capsule with thousands of references to one owner (3,000 within the 8 MiB update bound) | imported and counted (`3000 attachments`, correct byte total); every list and the review render 100 rows and the overflow line | U-ATT-40, U-ATT-41, U-ATT-51, E2E-ATT-16 |
| Reference whose owner exists in neither local nor incoming state | kept in the document, hidden everywhere, justifies no blob; visible once the owner exists | U-ATT-27, U-ATT-41 |
| Reference whose owner exists only locally | kept and shown (owner existence is judged on the merged state) | U-ATT-27 |
| Capsule with references and no bytes (version 1) | immediate import, references listed as `Unavailable on this device.`, announcement counts them | U-ATT-41, U-ATT-51, E2E-ATT-21 |
| Later version 2 capsule with the matching bytes | blob staged once under its hash, every reference with that hash becomes available, references unchanged; a wrong-hash payload is rejected `BadHash` and restores nothing | U-ATT-24, U-ATT-41 |
| Same hash delivered twice or through two references | one stored blob | U-ATT-30, U-ATT-41 |
| Merged reference `a.txt` with MIME `text/markdown` (same bytes attached as `a.txt` and `a.md`) | exports with manifest `mime` `text/plain` (canonical for the name), decodes, and imports on a second replica without error | U-ATT-20, U-ATT-23 |
| Stored bytes corrupted on this device (same size, other content) | treated as unavailable at download and export; a later import with the right bytes replaces them | U-ATT-13, U-ATT-30, E2E-ATT-17 |
| Stored bytes whose sniffed family differs from the family of the sanitized name (hostile rename of `a.png` to `a.pdf`) | treated as unavailable, the same path as a hash mismatch | U-ATT-13 |
Immutability: no code path edits an existing reference (`service.add` never overwrites; no rename is offered); the only mutations are create and
remove. Content is identified by SHA-256 only.

## 9. Security model
- Trust: every capsule is untrusted input. Size is bounded before parsing (step 2 of 4.4), identity and checksum and per-blob hashes are
  verified before anything is applied. A checksum detects corruption; it does not authenticate the sender, and nothing is encrypted.
- Review: the user sees the references that will actually be applied (sanitized names, types, sizes), the count, total and destination, plus the
  unsafe-content sentence, before any change. The list is derived by applying the incoming update to a scratch replica (section 4.7), not from manifest labels,
  so a sender cannot show one name in the review and apply another. A capsule carrying a blob that no reference uses is rejected.
- No execution and no rendering: imported bytes are never put in the DOM except as text through `textContent` (names and messages). No
  `innerHTML`, no previews, no `<img>`, no navigation. HTML and SVG cannot be imported by extension, and text that looks like markup is
  only ever offered for download.
- Download: Blob from bytes, type re-derived by sniffing the stored bytes through a fixed map, else `application/octet-stream`; anchor
  `download` is the sanitized name; the object URL is revoked in a scheduled callback after the click. The CRDT-stored MIME is never trusted
  at download time. Before creating the Blob, the service recomputes SHA-256 of the stored bytes (`readBytes` verifies the hash on every call; cost bounded by
  5 MiB). `readBytes` also re-sniffs the stored bytes and compares the sniffed family with the family of the sanitized name (a hostile update can rename a reference of `a.png` to `a.pdf`); a family mismatch is handled exactly like a hash mismatch. A hash or size mismatch is treated exactly like a missing blob: `readBytes` returns `undefined`, no object URL is created, the controller records the
  hash as `corrupt` for the session so the row shows `Unavailable on this device.` and Download is disabled, and export omits it (counted in `omittedCount`).
  A later capsule that delivers the bytes of that hash restores it: the store skips an existing valid key, so replacing a corrupt record is part of `putManyLocked` (the three phases of section 7 classify a stored record whose size or hash fails verification as `corrupt` and put it again).
- Names: sanitized on entry, in the manifest (canonical form required), on remote read, and on download. No path field exists in the format.
- CSP unchanged. No new dependency. No telemetry. Errors never include file content.
- Not claimed anywhere: encryption, authentication, virus scanning, malware protection (denylist test, AC-ATT-013-4).
- Denial of service: sizes and counts are bounded (5 MiB, 20, 20 MiB, 29,425,675 raw, OOXML 2,000 entries / 256 KiB / 64 KiB / 256 KiB).
  Worst-case memory is documented in L-5.

## 10. Product behavior
### 10.1 QR gating (PatchBoard)
`SessionController.attachmentCount` is the number of live references whose owner exists (independent of whether bytes are on this device).
`QrSessionPort` gets an optional `readonly attachmentCount?: number` so existing test fakes still compile. `QrTransferController.showQr()`
checks it first; when above zero it enters the new show state `attachments` without calling `buildCapsule`. After a capsule is built,
`capsuleHasAttachments(bytes)` refuses a v2 header as defence in depth. `qr-view.ts` renders the reason as `<p data-testid="qr-attachments-reason"
role="status">` inside the QR show area, visible whenever `attachmentCount > 0` (before pressing), directly above the unchanged `Export capsule (.gscap)`
control and the existing "file instead" button. `Show QR code` stays an enabled button with its name; pressing it re-shows the same reason. Scanning
is untouched; a decoded frame carrying v2 is rejected by `decodeCapsule` (`UnsupportedVersion`). `packages/qr-transfer` is not changed: bytes are opaque there
and the frame encoder cannot be the gate because a one-byte attachment capsule is far below 1,232 bytes.

### 10.2 Import review flow (both apps)
Verified at `34165cd`: both controllers run `if (file.size > DEFAULT_MAX_CAPSULE_BYTES) reject("OversizedRaw")` BEFORE reading, and the existing PatchBoard tests pass hand-made file
objects that have only `size` and `arrayBuffer` (`apps/patchboard/tests/import-flow.test.ts`: oversized-before-read, `reads === 1`, `delayedFile`). The file-reading rule below
touches none of those call patterns. `importFile(file)` keeps its existing first step (the synchronous `importing` state and the existing guards) and then follows exactly one of three
branches. Constants: `DEFAULT_MAX_CAPSULE_BYTES` = 16,777,216; `ATTACHMENT_CAPSULE_MAX_BYTES` = 29,425,675. The comparisons are `<=` for the upper end of A and B, and `>` for the start of B and C.
- Branch A, `file.size <= 16,777,216`: the existing import path. `arrayBuffer()` is called EXACTLY ONCE and `slice()` is NEVER called. The seven-byte header is inspected from the
  already-read bytes (`inspectCapsuleHeader(bytes.subarray(0, 7))`). Not version 2 (this includes version 1 capsules that carry references without bytes, and malformed or unknown
  versions): the existing code runs unchanged (same states, same order, same guards, same error mapping through `decodeCapsule`). Version 2: `prepareAttachmentImport` continues with the SAME
  bytes (no second read).
- Branch B, `16,777,216 < file.size <= 29,425,675`: check `typeof file.slice === "function"` BEFORE calling it. If absent, the result is `OversizedRaw` and `arrayBuffer()` is not called.
  If present, read ONLY the first seven bytes with `file.slice(0, 7).arrayBuffer()` and inspect them. Continue only when the header identifies a supported version 2 capsule (correct magic,
  version byte 2). Everything else fails closed with `OversizedRaw` (the legacy limit applies to anything that is not a recognized version 2 header): versions 0, 1 and 3 to 255, a probe
  shorter than 7 bytes, a bad magic. The full read (one `arrayBuffer()` call) happens only after the header and size checks pass, and then `prepareAttachmentImport` continues.
- Branch C, `file.size > 29,425,675`: `OversizedRaw`, with NO `slice()` and NO `arrayBuffer()` call.
Existing synchronous-first-step behavior, existing `OversizedRaw` copy and the version 1 state sequence are unchanged in A. Version 2: `prepareAttachmentImport(file, bytes)`,
still inside the `importing` state (so `importPending` is true while validation runs and the existing refusals apply):
1. Branches A to C above have already bounded the size before the (single) `arrayBuffer()` read of the whole file.
2. `decodeAnyCapsule` plus identity check, then `verifyImportReferences` (section 4.7) against a scratch replica (no apply to the live document, no
   staging). Failures use the existing `rejected` import state and `mapCapsuleError` copy plus new copy for `AttachmentRejected` reasons (wrong app or
   board, tampering, disallowed content, `UnreferencedBlob`).
3. Success: `pendingReview = { bytes, summary, generation, sessionId }`, `importView = { state: "review", ... }`. `importPending` is false again. The
   review panel opens and focus moves to its heading (`tabindex="-1"`). Nothing is applied. The review rows come from `verifyImportReferences`: one row
   per reference that will be applied (sanitized name, type, size, owner label), grouped by file content, rendered through `boundReferences` (at most 100 rows, then `and N more attachments not listed here`; section 6); the headline counts, computed over every reference, are `newReferenceCount`
   attachments, `uniqueBlobCount` files and `totalBytes`; `contentNotIncludedCount` appears as `N files whose content is not included`.
4. `confirmPendingImport()`: consumes `pendingReview` and sets `state: "importing"` synchronously before the first `await` (so a second call finds nothing
   to confirm), verifies `generation` and session identity (a mismatch drops the review), refuses while `importPending`, then runs
   `importCapsuleWithAttachments` with `verifyDecoded` set to an async wrapper around `verifyImportReferences` (the wrapper reads `exportState()` and `hasMany` immediately before the call and passes them in; the capsule bytes are decoded once, by `importCapsuleWithAttachments`; the hook re-verifies the references against the decoded blobs, so tampering with held memory cannot bypass it). Results use the existing `applied-saved` / `applied-unsaved` views with extra `attachmentsAdded` and `attachmentsReused`.
5. `discardPendingImport()`: clears the held bytes; no store or document call.
6. `dropSession()` (board change, discard-and-switch) clears the review. A new file selection replaces a held review. `importPending` keeps meaning
   `state === "importing"`; the `review` state is not "importing", so the existing guards keep their meaning. While a review is held, Import and Discard are the
   primary controls and QR scan import is not affected (it uses its own state).
Controller changes (minimal, additive, each justified):
- PatchBoard `session-controller.ts`: the three-branch file reading and header inspection (no `slice()` at or below 16 MiB), `"review"` state, the three methods, attachment collection and store lifecycle, `buildCapsule` with blobs.
  Its `importPending`, generation counter and `stale()` already exist and are reused.
- FieldLedger `session-controller.ts` has none of those guards today (verified at `34165cd`: no `importPending`, no generation counter; `importFile` sets `importing`
  synchronously, does not refuse a second call, and `changeIncident` checks only `busy`). Decision (spec review 4, finding 2): the version 1 behavior is NOT changed. The existing
  `importFile` keeps every current line, state sequence and its lack of any refusal or generation check. Exactly two dispatch statements are INSERTED into it (no existing line is edited
  or reordered): (i) in branch B (size above 16 MiB, section 10.2), after the existing synchronous `importing` step, a probe that hands a recognized version 2 file to the new path (for
  any other result the existing `OversizedRaw` line runs exactly as today); (ii) in branch A, right after the existing single `arrayBuffer()` read, `if (bytes[6] === 2)` hands the already-read
  bytes to the new path. Neither statement runs for version 1, so the legacy path is observably identical (proven by a recorded HEAD trace test, AC-ATT-010-10). The new path gets, in the
  PatchBoard pattern but ONLY for itself: (a) `get importPending()` (true while `importView?.state === "importing"`, for the UI); (b) a private flag `attachmentPathBusy` (set by
  `prepareAttachmentImport` and `confirmPendingImport` for their duration and while a review is held for `changeIncident`); `prepareAttachmentImport`, `confirmPendingImport` and
  `discardPendingImport` refuse (no-op) while another new-path run is in progress, and `changeIncident` refuses only while a review is held or a new-path run is in progress. These
  refusals test `attachmentPathBusy`, never the legacy `importing` state, so a version 1 call in progress neither blocks nor is blocked by them beyond today's behavior; (c) a private
  `generation` counter bumped in `dropSession()` and `open()`, captured by the new path and checked after each of its `await`s only (stale results are discarded); (d) `"review"` added to
  the `ImportView.state` union and every exhaustive switch in `src/ui/app-view.ts` updated. There is no conditional rule left to a test outcome.
Review contents (`data-testid="attachment-review"`): heading `Review attachments before importing`; Import and Discard buttons directly under the heading and
the first warning; unknown-sender line (existing wording); the unsafe-content sentence; a definition list with destination, `N attachments`, total size; a
table or list of files with name, type label, size. The existing courier review sprite and the Scan -> Review -> Import step language are reused. Result message
builder `importMessage(cardsAdded, attachmentsAdded, attachmentsReused)`: `Imported 1 card and 2 attachments (1 already on this device). Saved on this device.`;
the card clause is omitted when zero, the parenthesis only when reused is above zero, singular and plural handled; FieldLedger uses the phrase of its existing
merge summary in place of "cards". The sentence goes to the existing `role="status"` result region, with the existing Retry save control when not saved.
Reference-only capsules and the unavailable sentence (decision D-ATT-19). The version 1 path is not edited. After a successful version 1 or version 2 import the controller
(a) runs `probeReferences` on the merged live state, (b) opens the live collection if the probe finds references and it is not yet open (section 6), and (c) counts the
references that are new compared with the pre-import snapshot (the same probe taken before apply, empty when the collection was not open) and have no stored content
(`hasMany`). When the count N is above zero the builder appends `1 attachment reference arrived without its file; it shows as unavailable.` or `N attachment references
arrived without their files; they show as unavailable.` For an attachment-free capsule N is 0 and the announcement is exactly today's text. Restoration: a later version 2
capsule whose manifest hash equals the hash of existing references stages the blob under that hash (a kept local reference justifies the blob, section 4.7 step 3); because
availability is computed from the store per hash at every refresh, every reference with that hash becomes available and no reference is edited; dedupe applies (one stored blob).
Help copy (spec review 1, finding 6; spec review 3, finding 4). Both apps today show a help paragraph that starts with `Choosing a file imports it straight away, with no preview.` (PatchBoard `src/ui/app-view.ts` line 546, one branch of a ternary; FieldLedger `src/ui/app-view.ts` line 458). Each paragraph has a second sentence. No existing test asserts the first sentence (verified by grep over `apps/*/tests` and `apps/*/e2e`). Only the FIRST sentence of these two existing paragraphs changes, because it becomes false for version 2 capsules. `@ghostsync/attachments` exports `IMPORT_HELP_TEXT`, the shared first part only, written once here:
`Choosing a file imports it straight away, with no preview, unless it contains attachments. Capsules with attachments show a review first. Nothing changes until you confirm.`
The complete final paragraphs are:
- FieldLedger: `<IMPORT_HELP_TEXT> The capsule is checked first: a damaged or wrong file is rejected and nothing is changed.`
- PatchBoard: `<IMPORT_HELP_TEXT> A summary of what changed appears above the board.` The ternary's pending and unavailable branches stay UNCHANGED.
(`<IMPORT_HELP_TEXT>` stands for the exact text above.) A new unit test in each app (U-ATT-41, U-ATT-51) pins the full paragraph of that app, and the PatchBoard test also pins the two unchanged branches.

### 10.3 PatchBoard UI
- Add-card form: new `AttachmentPicker` (`ui/attachments.ts`) with a visible `<label>` `Attach files` bound to `<input type="file" multiple>`; helper text
  `Attachments stay on this device until you export a .gscap file.`; limits text `Up to 5 MB each, 20 per board, 20 MB per exported file. PNG, JPEG, WebP, PDF,
  text, Markdown, CSV, JSON, DOCX, XLSX, PPTX. 1 MB means 1,048,576 bytes.` The `accept` attribute is a hint only; validation never trusts it.
- Selected files: an `<ul>` of rows (sanitized name as text, size, type chip, `Remove selected file: <name>` button, an error `<p role="alert">` per rejected file).
  Rows are updated in place; the form's inputs are not re-rendered, so typed title, notes and focus are preserved. After choosing files the focus stays on the file
  input; after Remove it moves to the next row's Remove button or the file input.
- Export-size line (non-blocking): when the sum of the stored sizes of the live references of the board exceeds 20 MiB, a line beside the picker reads `These files total N MB; one exported .gscap holds at most 20 MB.` (N from the shared size formatter; MB means MiB as in the limit copy, D-ATT-5). It never blocks selecting or saving; it warns that export would be refused until references are removed (AC-ATT-002-3).
- Submit: enabled whenever the title is valid (as today); rejected files are listed, kept visible and not saved; accepted files are saved with the card.
- Card row: a count line `data-testid="card-attachment-count"` with `1 attachment` or `N attachments` (absent at zero); `AttachmentList` inside the card:
  rows with name, size, state text, `Download attachment: <name>` and `Remove attachment: <name>`; Remove opens an inline confirm `Remove this reference from the card? The file
  stays on this device.` with `Confirm remove attachment: <name>` and `Keep attachment: <name>`; the edit form includes a picker.
- Unavailable rows: the status text `Unavailable on this device.` plus the guidance `This device does not have the file's content. Ask the sender to export the capsule again, then import it here.`; Download disabled. The same state is shown when the stored bytes fail the hash check at download time.
- Export: the existing button and message; an added line when blobs were omitted (`1 file could not be included because its content is not on this device.`).
- Transfer section: a heading pair separates `QR: small updates without attachments` from `.gscap file: updates with files or larger data`.

### 10.4 FieldLedger UI
An `Evidence` section (`gs-panel gs-paper`) under the incident details with the same picker, list, count (`1 evidence file` is NOT used: the count text is
`1 attachment` / `N attachments` for consistency), Download, confirm Remove, unavailable state, and review panel. Decision D-ATT-3: attached to the single
incident record (`ownerId` `incident`) because the incident is the unit of export and review; checklist items churn and have repair paths. The reference schema takes
any owner id, so item-level evidence can be added later without a format change. The Evidence picker shows the same non-blocking export-size line. FieldLedger transfer help says `FieldLedger shares by .gscap file only; attachments travel inside the file.`
The create-details view-reuse behavior from the previous progress entry must not regress.

### 10.5 Kiroween language, accessibility, mobile
- Styles: new `.gs-attach*` rules appended identically to both `ghostsync-theme.css` files, per-app layout in each app's own CSS. Tokens only (ink-purple, paper,
  violet, lantern amber); border and spacing like `gs-panel`; no gradients, blur, shadows as decoration, remote fonts or images; the display serif stays in the hero.
- Layout: single column under 640 px; list rows stack name, meta, actions; actions wrap; `overflow-wrap: anywhere` on names; no fixed or sticky bars; safe-area padding
  uses the existing app pattern; the review keeps Import and Discard above the file table.
- Targets: every new control min-height and min-width 44 px; focus ring 3px (the existing global rule; tests assert it).
- Names: all actions include the file name; errors beside the file with `role="alert"`; the result region `role="status"`; state text never colour only.
- Motion: no new animation; `prefers-reduced-motion` honored by the existing global rule (tested).

## 11. Package and file boundaries
| Package | Change | Justification |
| --- | --- | --- |
| `packages/attachments` (new) | allow-list, limits, sanitizer, sniffers, OOXML reader, text rules, hash, formatting, reference adapter, service, browser helpers, `./testing` fixtures | one place for shared policy; apps and capsule consume it |
| `packages/capsule` | v2 codec, `decodeAnyCapsule`, `inspectCapsuleHeader`, `capsuleHasAttachments`, `importCapsuleWithAttachments`, `AttachmentRejected`; dependency on attachments | file format owner; v1 path untouched |
| `packages/persist` | `DB_VERSION` 2, `attachments` store, `openAttachmentStore`, exclusive section, `VersionMismatchError` | browser storage owner |
| `packages/kit` | none (amended 2026-11 closeout: Kit performance exception): only an internal, behavior-identical optimization of `listResults` in `src/collection.ts`; no API, type, schema or serialization change | scalar-field collection suffices (D-ATT-8); the optimization makes AC-ATT-010-14 practical (D-ATT-23, section 6.1) |
| `packages/qr-transfer` | none | transport only; gate lives in the app plus `capsuleHasAttachments` |
| `apps/patchboard`, `apps/fieldledger` | session controller, ui, styles, model adapter, tests, e2e | consume public APIs only |
DOM lib: `packages/capsule` compiles without the DOM lib today (`checksum.ts` uses a structural `SubtleLike`). `@ghostsync/attachments` needs
`DecompressionStream`, `TextDecoder`, `Blob` and `crypto.subtle`. The core entry (`.`), which capsule imports, reaches them only through small structural
interfaces declared in `src/platform.ts` (`SubtleLike`, `DecompressionStreamCtor`, `TextDecoderLike`) obtained from `globalThis` at call time, so capsule
keeps compiling without the DOM lib (task 2.5b verifies `pnpm.cmd --filter @ghostsync/capsule typecheck`). Anything that needs real DOM types (`File`,
`Blob`, object URLs) lives in the `./browser` entry, which capsule never imports. `hash.ts` reuses the `SubtleLike` approach; `attachments` itself
compiles with the DOM lib only for `src/browser.ts` (a separate tsconfig include).
Dependency edges: capsule -> attachments -> kit (the Kit types, plus `createKit` used only by `verifyImportReferences`); persist -> none new; apps -> attachments, capsule, persist, kit. `pnpm-lock.yaml` records the new workspace
package only. `@ghostsync/attachments/testing` is imported by tests only. The persist browser harness `planter` opens version 1 today; an additive harness change opens
without a version argument if a spec plants after an upgrade (risk R-4), recorded as a justified change.

## 12. Test plan
Conventions: vitest with `fake-indexeddb`; property tests use four separately named 50-run batches per property with seeds 424242 to 424245 (`tests/batches.ts`,
`tests/fc-report.ts` copied from capsule); Playwright is Chromium only with real fixture files (`setInputFiles`), distinct browser contexts as devices,
`workers: 1`, `retries: 0`, default timeouts. New tests go in new files; existing tests are not edited. Fixture bytes are generated in code
(`@ghostsync/attachments/testing`); only the six golden capsules (about 8 KB total) are checked in.

Unit and property (EV-UNIT):
- `packages/attachments/tests`: U-ATT-01 `types.test.ts`; U-ATT-02 `types-rejected.test.ts`; U-ATT-03 `sniff.test.ts` (PDF marker at offset 1,019 accepted, 1,020 rejected); U-ATT-04 `ooxml.test.ts` (every OIL boundary at the limit and one over; fail-closed cases missing, malformed, unreadable and too large content types each with its reason and message; macro part and macro content type cases with `MacroContent`); U-ATT-05 `text.test.ts`;
  U-ATT-06 `limits.test.ts`; U-ATT-07 `sanitize.test.ts`; U-ATT-08 `format.test.ts`; U-ATT-09 `hash.test.ts`; U-ATT-10 `reference.test.ts`; U-ATT-11 `service.test.ts`;
  U-ATT-12 `merge.test.ts`; U-ATT-13 `download.test.ts` (including a stored record of the same size and different content, and stored PNG bytes under a reference renamed `a.pdf` (family mismatch): `readBytes` undefined, no object URL); U-ATT-27 `verify-import.test.ts` (`verifyImportReferences`, awaited: scratch replica, `UnreferencedBlob`, per-reference
  validation of two references sharing one hash under different names, references without included bytes counted, owner existence judged on the merged state (owner only local: kept; owner nowhere: kept in the scratch `listResults()`, hidden, no blob justified), `ref.size` mismatch,
  the live replica untouched); P-ATT-01 `sanitize.property.test.ts`; P-ATT-02 `validate.property.test.ts` (no accepted blob whose sniffed family
  conflicts with its extension); P-ATT-03 `merge.property.test.ts`; P-ATT-04 `format.property.test.ts` (`formatBytes` monotone, round-trip text bounds).
- `packages/capsule/tests`: U-ATT-20 `attachments-roundtrip.test.ts` (including a merged reference `a.txt` with `mime: "text/markdown"` that exports with manifest `mime: "text/plain"` and imports on a second replica without error); U-ATT-21 `golden-compat.test.ts` (fixtures under `tests/fixtures/golden/`); U-ATT-22 `attachments-limits.test.ts`;
  U-ATT-23 `attachments-corrupt.test.ts` (including a manifest entry `name: "a.txt"`, `mime: "text/markdown"` rejected `ManifestMalformed`, and an entry with a duplicated key, for example two `size` keys, rejected `ManifestMalformed`); U-ATT-24 `attachments-import.test.ts` (including a `verifyDecoded` that returns a rejected promise: zero `stage` calls and zero `applyUpdate` calls; an asynchronous hook is awaited before `sink.exclusive` is called); U-ATT-25 `old-reader.test.ts`; U-ATT-26 `attachments-header.test.ts`; U-ATT-28 `max-capsule-bytes.test.ts` (`opts.maxCapsuleBytes` caps version 2: a 1,232 cap rejects a larger v2 capsule `OversizedRaw` and still decodes a v1 capsule exactly as today; manifest sorted by `sha256` and byte-deterministic);
  P-ATT-05 round trip of arbitrary bounded entries; P-ATT-06 manifest offset and size mutations always rejected; P-ATT-07 corrupted length/offset/hash always rejected;
  P-ATT-08 only `CapsuleError` ever thrown (all in `attachments.property.test.ts`).
- `packages/persist/tests`: U-ATT-30 `attachment-store.test.ts` (including the three-phase replacement of a stored record of the right size and wrong content, with a spy proving the order (a) one `readonly` transaction, (b) hashing with no transaction open, (c) one `readwrite` transaction, and a case where phase (c) aborts and the store, the corrupt record included, is unchanged; simulated `versionchange` reopen, `InvalidStateError` single retry, both lock modes, two
  interleaved `putMany` calls around an import rollback keep the bytes); U-ATT-32 `attachment-lock.test.ts` (fake `navigator.locks` that queues requests per name (including a nested request, which waits behind its own holder) and counts calls: one import issues exactly one request and completes, a failed import issues one, a public `putMany` issued during an import resolves only after it ends, rollback deletes exactly the keys the import added, the no-Web-Locks fallback deletes nothing; a guard fails the test when a public method is entered while the section is held; `putMany` over a stored record whose hash fails verification replaces it); U-ATT-31 `migration-v1-to-v2.test.ts` (including `VersionMismatchError` mapping for a
  database at a higher version and the documented `VersionError` of a version 1 open).
- PatchBoard `tests`: U-ATT-40 `attachment-controller.test.ts` (including a non-mutable recovery session: counts and lists from the scratch-replica probe, the live collection never opened, attachment writes refused; and the export-size line above 20 MiB and absent at exactly 20 MiB); U-ATT-41 `attachment-import-review.test.ts`; U-ATT-42 `qr-attachments-gate.test.ts`; U-ATT-43 `attachment-source-safety.test.ts`; U-ATT-44 (inside `attachment-import-review.test.ts`, the reference-only import of AC-ATT-010-13 with a real in-memory store); U-ATT-45 `lazy-attachments.test.ts` (opening a persisted attachment-free board writes nothing and does not open the collection; `exportState()` and the exported capsule equal the pre-feature fixtures `prefeature-board.state` and `prefeature-board.gscap` generated from HEAD `34165cd` code in task 0.4; a board at exactly 1,232 capsule bytes is `ready` and 1,233 is rejected; the first add opens the collection once).
- FieldLedger `tests`: U-ATT-50 `attachment-controller.test.ts`; U-ATT-51 `attachment-import-review.test.ts`; U-ATT-52 `attachment-adapter.test.ts`; U-ATT-53 `attachment-source-safety.test.ts`; U-ATT-54 `lazy-attachments.test.ts` (the FieldLedger equivalent of U-ATT-45 with the `prefeature-incident` fixtures).
Key mechanisms: the "before read" proofs use a file-like with an `arrayBuffer` spy (and, only for the 16 MiB to 29,425,675 branch, a `slice` spy). File reading has three branches (section 10.2): (A) size at or below 16,777,216: exactly one `arrayBuffer()`, zero `slice()`, existing fakes with only `size` and `arrayBuffer` stay valid; (B) above 16,777,216 and at most 29,425,675: `typeof file.slice` is checked first, absent gives `OversizedRaw` with zero reads, present reads only `slice(0, 7)` and continues only for a version 2 header; (C) above 29,425,675: zero `slice`, zero `arrayBuffer`. Planned cases (U-ATT-41, U-ATT-51): the three existing PatchBoard fake-file tests unchanged; v1 at or below 16 MiB gives one `arrayBuffer` and zero `slice`; a valid 17 MiB v2 capsule reaches review (one `slice(0, 7)`, then one full `arrayBuffer`); 16 MiB + 1 byte without `slice` is `OversizedRaw` with zero reads; version byte 0, 1 or 3 to 255 above 16 MiB is `OversizedRaw` after one `slice`; truncated (under 7 bytes) and bad-magic probes fail closed; 29,425,676 bytes gives zero `slice` and zero `arrayBuffer`; 3,000-reference hostile capsule renders 100 rows (U-ATT-40, U-ATT-41, U-ATT-51). Also: the "before allocation" proofs inject spies for `sha256` and slicing into `decodeAnyCapsule` options;
atomicity uses a fake sink and a spy target; migration builds a real version 1 database with `buildRecord`; failure injection of quota uses the existing `tests/support/tx-abort-hook.ts`.

Browser (EV-FIXTURE), Chromium, in `apps/*/e2e/` and `packages/persist/e2e/`:
- PatchBoard `attachments.spec.ts`: E2E-ATT-01 attach on create; E2E-ATT-02 preserve title, notes, focus, remove selected; E2E-ATT-03 count and attach on edit; E2E-ATT-04 save and reload
  offline; E2E-ATT-05 export and list; E2E-ATT-06 import review before apply, Import, announcement; E2E-ATT-07 rejected files beside the file; E2E-ATT-08 store failure keeps the draft (mechanism: the existing e2e helper `armAbort(page)` aborts the first readwrite transaction; it is called immediately before Save, and because
`putMany` runs before any card or reference write the aborted transaction is the attachment store's, so the test asserts the error text, the typed draft, and that no card exists afterwards);
  E2E-ATT-09 download bytes and filename; E2E-ATT-10 remove reference confirm; E2E-ATT-11 tampered and wrong-board capsule rejected, board unchanged; E2E-ATT-12 dedupe and board scoping;
  E2E-ATT-13 QR explanation; E2E-ATT-14 tiny attachment still file only; E2E-ATT-15 accessible names; E2E-ATT-17 unavailable (blob deleted, and same-size tampered bytes give the unavailable text and no download event); E2E-ATT-18 keyboard-only, 44px, 3px focus; E2E-ATT-19 reduced motion;
  E2E-ATT-20 offline round trip; E2E-ATT-21 reference-only capsule import, reload (still listed, still unavailable), later restoration by a second capsule, wrong-hash capsule rejected; E2E-ATT-22 opening an attachment-free board makes no save (`data-save-sequence` unchanged). `attachments-layout.spec.ts`: E2E-ATT-16 widths 1280, 390, 320, review first viewport, overlap audit. `attachments-shots.spec.ts` writes screenshots under
  `.agents/tasks/file-attachments/shots/` only.
- FieldLedger `attachments.spec.ts`: E2E-FL-ATT-01 attach evidence; -02 preserve fields; -03 count and list; -04 reload offline; -05 export, import, download; -06 review before apply; -07 rejected files;
  -08 tampered capsule; -09 unavailable; -10 layout (own spec `attachments-layout.spec.ts`); -11 keyboard; -12 reduced motion; -13 reference-only import, reload and restoration.
- Persist `attachment-store.spec.ts`: E2E-ATT-30 store persistence across reload and version 1 database upgrade.
Dist (EV-DIST): DIST-ATT-01 PatchBoard `dist-attachments.test.ts`; DIST-ATT-02 FieldLedger `dist-attachments.test.ts`.
Amended 2026-11 closeout: Kit performance exception. Added tests: `packages/kit/tests`: U-ATT-60 `list-results-differential.test.ts` (AC-ATT-017-6), U-ATT-61 `list-results-bytes.test.ts` (AC-ATT-017-6), U-ATT-62 `list-results-fresh.test.ts` (AC-ATT-017-7), plus the test-local reference `support/reference-collection.ts`; apps: the real 3,000-reference tests inside U-ATT-40/U-ATT-41 (PatchBoard) and U-ATT-51 (FieldLedger) for AC-ATT-010-14, and a version 1 reference-carrying capsule test for AC-ATT-009-7 (task 13.6). Added review checks: R-ATT-02b (only the closed Kit allow-list changed, with the `git status --short --untracked-files=all -- packages/kit` output compared as an unordered set of exactly one ` M` line and four `?? ` lines, review round 9: `packages/kit/src/collection.ts` plus `list-results-differential.test.ts`, `list-results-bytes.test.ts`, `list-results-fresh.test.ts` and `support/reference-collection.ts`; qr-transfer empty diff), R-ATT-09 (Kit-level `listResults` checkpoint at N = 100, 400, 800, 3,000 recorded before the application-level test, AC-ATT-017-8), R-ATT-07 (Kit d.ts and byte hashes), R-ATT-08 (no cache in the diff).
Review checks (EV-REVIEW): R-ATT-01 full suites versus baselines; R-ATT-02 `git diff --name-only` for kit and qr-transfer (pre-amendment form, superseded for Kit by R-ATT-02b); R-ATT-03 theme hash and CSS content; R-ATT-04 grep for `.only`, `.skip`, retries, timeouts (for the four Kit test files: `git grep --untracked` with the four timeout patterns of AC-ATT-017-2, empty output, exit 1);
R-ATT-05 candidate scan (staged, ignored, paths, IPs, keys, root files); R-ATT-06 documents exist and are accurate.
Physical (EV-PHYS): PHYS-ATT-01 the nine-step iPhone Safari checklist in `docs/attachments-physical-test.md`. Status NOT RUN.

Screenshots (never committed; `.agents/tasks/file-attachments/shots/`) are opened and inspected for clipping, overflow and contrast.

## 13. Open decisions and justification
- D-ATT-1 Version byte 2 with manifest in metadata: old readers get `UnsupportedVersion` for free; the checksum covers everything; one scanner; deterministic. Alternatives in section 3.
- D-ATT-2 New package: shared policy outside capsule and apps. Persist stays independent (hash-keyed bytes only).
- D-ATT-3 Incident-level evidence: incident is the unit of export and review. Item-level evidence deferred without a format change.
- D-ATT-4 Markup inside text types is allowed, extensions html, htm, svg, js and sh are not: the safety property is "never rendered", enforced by no-preview and by Blob type
  `text/plain`/`application/octet-stream`. Content heuristics would give false confidence and false positives.
- D-ATT-5 "MB" means MiB in copy, defined in the helper text; the limit is 5,242,880 bytes everywhere in code. The brief's example `7.2 MB` for 7,549,747 bytes is MiB-based.
- D-ATT-6 No previews: avoids image-decode bombs and a CSP `blob:` addition.
- D-ATT-7 No GC: reference removal cannot know about other documents; a sweep needs cross-document knowledge. Documented manual route.
- D-ATT-8 Separate collection: LWW per field would lose concurrent additions in a list field; one record per reference gives add-wins and tombstone-free delete.
- D-ATT-9 Review only for v2: keeps attachment-free behavior byte-for-byte and test-for-test. The path is chosen from the version byte of bytes already read (size at or below 16 MiB: one `arrayBuffer()`, no `slice()`), with a header-only `slice(0, 7)` probe only for 16 MiB to 29,425,675 bytes (section 10.2). FieldLedger's version 1 `importFile` gains only two dispatch statements and no refusal or generation check.
- D-ATT-10 Blob before reference: a reference never dangles from our own writes; crash leftovers are unreferenced bytes only.
- D-ATT-11 Manifest carries one blob per hash with the name of one reference (used only for the decoder's type check); per-reference names stay in the CRDT. The
  review and the final validation use the references that will be applied, read from a scratch replica (section 4.7); every manifest blob must be referenced.
- D-ATT-16 Rollback deletion is kept but only inside one critical section (Web Lock `ghostsync-attachments:<dbName>`), shared with every store write. Web Locks cannot be
  acquired twice by their own holder, so the store has a public layer (acquires once) and an internal layer (`putManyLocked`, `deleteLocked`, assume the section is held);
  the import sink calls `sink.exclusive` once and only the internal functions. Rejected alternatives: (a) detect "already inside" with a flag (JavaScript has no async context
  to make that reliable, and a second tab cannot see it); (b) drop deletion and accept unreferenced bytes after every failed apply (simpler, but leaves orphaned
  blobs after a failed import, which the task forbids).
- D-ATT-17 Database version 2 is not downgrade-compatible (L-12); accepted because the alternative (a separate database for attachments) would split the
  atomic scope of one origin and duplicate open and upgrade code.
- D-ATT-12 Orphan references (owner missing) are ignored, not repaired: repairing would write on read.
- D-ATT-13 20-reference limit is enforced on add and export, not on merge (a merge cannot be refused per reference). Rendering is bounded separately: lists and review tables show at most `MAX_RENDERED_REFERENCES` = 100 rows plus `and N more attachments not listed here`; counts, totals, validation and import cover all references (section 6, AC-ATT-010-14).
- D-ATT-14 `ATTACHMENT_CAPSULE_MAX_BYTES` is a v2-only bound; v1 keeps 16 MiB so existing behavior and tests are unchanged. Decision (spec review 4): inputs whose version byte is not 2 keep the version 1 maximum, so versions 0 and 3 to 255 above 16 MiB are `OversizedRaw` without a full read; and a v2 file above 16 MiB is accepted only through the header probe of section 10.2 branch B.
- D-ATT-15 `DEFAULT_MAX_UPDATE_BYTES` (8 MiB) still bounds the Kit update inside a v2 capsule.
- D-ATT-18 Lazy collection: the attachment collection is opened only on the first add, when an applied capsule has references, or when the probe finds references.
  Rejected: opening it at session start (writes a schema meta key into every board, changing attachment-free bytes and QR eligibility). A Kit change to avoid the meta key is
  rejected (D-ATT-8, Kit untouched; amended 2026-11 closeout: Kit performance exception, the Kit meta-key behavior is still not changed, only `listResults` speed, D-ATT-23).
- D-ATT-19 Reference-only (version 1) capsules import immediately with the unavailable state and a counted announcement. Rejected: a review step for them (they carry no
  bytes; the existing flow and its tests stay intact) and rejecting them (the brief requires missing content not to crash the app).
- D-ATT-20 A valid reference whose owner exists in neither the merged state nor locally is kept and hidden, not rejected and not deleted: rejection would make the import order of
  two capsules matter, and deletion would write on import. It is visible once its owner exists.
- D-ATT-21 Download and export recompute SHA-256 of the stored bytes; refresh uses existence only. Cost bounded by 5 MiB per download and 20 MiB per export; protects against
  same-size corruption of IndexedDB records.
- D-ATT-22 Office inspection is fail closed with one set of numbers (OIL, section 5): an Office file whose `[Content_Types].xml` cannot be read, parsed or bounded is rejected, never passed.
- D-ATT-23 (amended 2026-11 closeout: Kit performance exception) Scoped exception to "no Kit change" (D-ATT-8, D-ATT-18, AC-ATT-017-3). Facts: Kit `listResults` calls `getResult(id)` for every entity id and each
  `getResult` scans the whole records map, so the cost is O(entities x map entries); measured about 8 s for 400 references and minutes for 3,000, which makes the hostile 3,000-reference case of AC-ATT-010-14
  impractical in every caller. Decision: allow ONE internal, behavior-identical optimization of `listResults` (single pass, section 6.1). Rejected: relaxing AC-ATT-010-14 to 101 references (user decision, Option A: the gap
  must not ship open); caching results (can go stale); capping or skipping references in the apps (would hide or drop data and change validation); a second parser in the apps or in `@ghostsync/attachments` (sync logic belongs to the Kit; two parsers can diverge);
  a new public Kit method (API change). Boundary (tightened in the correction pass): the exception covers exactly the closed allow-list of section 6.1 (`packages/kit/src/collection.ts`, containing only the `listResults` optimization and one private helper shared with `getResult`, plus four new test-local files). Everything else in AC-ATT-017-3 stays forbidden.
## 14. Error handling
| Operation | Failure | Recoverable | Caller receives | Logged |
| --- | --- | --- | --- | --- |
| Select file | over 5 MiB, wrong type, spoof, `HashUnavailable`, read error | yes | per-file result `{ ok: false, code, message }` shown beside the file | no |
| Select file | more than 20 references | yes | `TooMany` result for each excess file | no |
| Store `putMany` | verification failure | no (programming error) | `PersistenceError` code `Invalid`; app shows a generic save error | no |
| Store `putMany` | quota or abort | yes (free space, retry) | `PersistenceError` `QuotaExceeded` or mapped code; draft kept; announced beside Attach | no |
| Export | over 20 refs or 20 MiB | yes (remove references) | result `{ ok: false, code }` with message; no bytes | no |
| Export | blob missing | yes | omitted; `omittedCount` shown | no |
| Header inspection (branch A bytes, or branch B probe) | not a capsule (bad magic) | yes | existing v1 path rejects `Malformed` with the existing copy | no |
| `decodeAnyCapsule` | any of section 4.4 | yes | `CapsuleError` code and reason; `rejected` view with mapped copy; nothing changed | no |
| Review confirm | stale generation or no pending | yes | no-op, review hidden | no |
| Import | `applyUpdate` fails | yes | `SdkRejection`, blobs rolled back, board unchanged | no |
| Import | flush fails | yes | `persisted: false`, Retry save | no |
| Import | rollback fails | no | the original error is reported; leftover bytes are unreferenced | `console.warn` is NOT used; no logging |
| Download | blob missing or read fails | yes | inline message `This file could not be read from this device.` | no |
| Download | `createObjectURL` unavailable | yes | inline message; no navigation | no |
| Review prepare and confirm | `verifyImportReferences` fails (`UnreferencedBlob`, `TypeMismatch`, `DisallowedType`, `MacroContent`, `ManifestMalformed`) | yes | `rejected` view with fixed copy per reason; nothing staged or applied | no |
| Add file | Office file with missing, malformed, unreadable or oversized `[Content_Types].xml` | yes (choose another file) | `{ ok: false, code: "TypeMismatch", reason: "OoxmlContentTypes..." }` with the AC-ATT-001-4 message beside the file | no |
| Add file | Office file with a macro part or macro content type | yes | `{ ok: false, code: "MacroContent" }` with the AC-ATT-001-9 message beside the file | no |
| Download or export | stored bytes missing, wrong size or failing the SHA-256 check | yes (import the file again) | row shows `Unavailable on this device.`; no object URL; export omits it and counts it | no |
| Import of a version 1 capsule | references without content | yes | applied; rows unavailable; announcement counts them | no |
| Add file | same bytes already attached to the owner | yes | `{ status: "alreadyAttached" }`; message beside the file; no write | no |
| Open database | `VersionError` (database written by a newer build) | yes (reload to update) | `PersistenceError` `VersionMismatchError`; copy `This device holds data saved by a newer version of the app. Reload the page to get the newest version.` | no |
| Attachment store | connection closed by `versionchange` / `InvalidStateError` | yes | one transparent reopen and retry; a second failure surfaces as `DatabaseOpenError` | no |
| Exclusive section | `navigator.locks` unavailable | yes | in-process mutex; rollback deletes nothing (unreferenced bytes may remain) | no |
All user-visible strings are fixed copy built from codes; imported text appears only through `textContent`.

## 15. Input validation summary
| Input | Required | Rules | On failure |
| --- | --- | --- | --- |
| `File` from picker | yes | `size` 1 to 5 MiB, name, optional `type`, extension allow-list, content checks | per-file message; other files continue |
| Capsule file | yes | first 7 bytes, `size` at most 29,425,675 before read, section 4.4 | rejected, nothing changed |
| Manifest entry | yes | section 4.2 | `ManifestMalformed` or specific reason |
| Stored blob record | yes | key hex, `size === bytes.length` | treated as unavailable |
| Remote CRDT record | n/a | `fromFields` re-validation, name re-sanitized | invalid, hidden |
| Owner id | yes | existing card id or `incident` | ignored if absent |
Layer ownership: type and name rules live in `@ghostsync/attachments` (single owner, used by picker, capsule decode, adapter); byte and manifest bounds in capsule; hash and size
verification again at the store boundary (defence in depth); identity in capsule import; UI only maps codes to copy.

## 16. Risks
- R-1 Format byte drift: golden tests; v1 path untouched; capsule suite run before new tests are added.
- R-2 Opening the attachment collection writes a schema meta key. Mitigated by the lazy-open rule (section 6): attachment-free boards never open it; U-ATT-45 and U-ATT-54 prove byte identity. Residual risk: the
  scratch-replica probe at session open costs one in-memory replica build per open (bounded by 8 MiB).
- R-3 Memory of 29 MiB capsules on phones (L-5).
- R-4 Persist harness `planter` version 1 (section 11).
- R-5 `DecompressionStream("deflate-raw")` availability: Node 24 and Chromium have it; if absent in a runtime, `[Content_Types].xml` of stored entries still works and deflated entries are rejected with
  `TypeMismatch` reason `OoxmlContentTypesUnreadable` (fail closed), tested with the stream stubbed out.
- R-6 iOS Safari file picker, Blob download and large-memory behavior unverified (EV-PHYS NOT RUN).
- R-7 Dependency build order: apps resolve packages through `dist`; rebuild kit, attachments, capsule, persist before app tests.

## 17. Responses to spec review 2 (`.review/spec-review-2.md`, gate copy `.agents/tasks/file-attachments/spec-gate-round2.json`)
| # | Severity | Response | Where |
| --- | --- | --- | --- |
| 1 | MEDIUM | Addressed. Web Locks cannot be taken twice by their holder. Two layers: public `putMany` / `delete` acquire once and call internal `putManyLocked` / `deleteLocked`; the import sink acquires once in `sink.exclusive` and uses only the internal functions. New ACs 005-7, 005-9, 005-10, 005-11; tests U-ATT-32 and U-ATT-24 (exactly one `locks.request` per import, queued public put, rollback with no leftovers, no-lock fallback deletes nothing) | 4.5, 4.6, 7, D-ATT-16 |
| 2 | MEDIUM | Addressed. Lazy open is the rule: the collection is opened on first add, when an applied capsule has references, or when the scratch-replica probe finds references. Attachment-free boards stay byte-identical. AC-ATT-004-6, AC-ATT-017-5; tests U-ATT-45, U-ATT-54, E2E-ATT-22, golden fixture from HEAD, 1,232 ready and 1,233 rejected | 6, 4.7, D-ATT-18, R-2 |
| 3 | MEDIUM | Addressed. Fail-closed Office inspection with one set of numbers (OIL): reject missing, malformed, unreadable, over-limit or macro content; exact codes, reasons and messages. AC-ATT-001-4, 001-8, 001-9; tests in U-ATT-04 | 5, D-ATT-22, R-5 |
| 4 | MEDIUM | Addressed. Reference-only version 1 capsules keep the immediate import; references show `Unavailable on this device.`; the announcement counts them from a scratch replica of the merged state; a later capsule restores availability by hash; wrong-hash payload rejected. AC-ATT-010-13, 014-3, 014-4, 009-7; tests U-ATT-41, U-ATT-51, U-ATT-42, E2E-ATT-21, E2E-FL-ATT-13 | 4.3, 8, 10.2, D-ATT-19 |
| 5 | NIT | Addressed. One rule: `%PDF-` begins at offset at most 1,019 (1,019 accepted, 1,020 rejected) in AC-ATT-001-3, its observation, section 5, tasks and U-ATT-03 | 5 |
| 6 | NIT | Addressed. Download (and export) recompute SHA-256 of the stored bytes; a mismatch is unavailable. AC-ATT-013-2; tests U-ATT-13, E2E-ATT-17 | 9, D-ATT-21 |
| 7 | NIT | Addressed. Owner existence is judged on the merged state (scratch replica seeded with the live state plus the incoming update); a reference whose owner exists nowhere is kept and hidden. AC-ATT-008-9; tests U-ATT-27, U-ATT-41 | 4.7, D-ATT-20 |
| 8 | NIT | Addressed in process: the round 2 gate content is recorded verbatim in `.agents/tasks/file-attachments/spec-gate-round2.json` (a copy; identical SHA-256 to the gate that held it). No review file was edited | process |

## 18. Responses to spec review 3 (`.review/spec-review-3.md`, gate copy `.agents/tasks/file-attachments/spec-gate-round3.json`)
| # | Severity | Response | Where |
| --- | --- | --- | --- |
| 1 | MEDIUM | Addressed. `verifyDecoded?(decoded): void \| Promise<void>`, awaited after the identity check and before `sink.exclusive`; `verifyImportReferences` is asynchronous and receives `exportState()` and the `hasMany` result from the caller; "re-decodes" removed; U-ATT-24 gains the rejected-promise case (zero `stage`, zero `applyUpdate`). AC-ATT-007-8 | 4.5, 4.6, 4.7, 10.2, 12 |
| 2 | MEDIUM | Addressed. Corrupt-record replacement is three phases in the exclusive section: `readonly` read, hashing outside any transaction, one `readwrite` put of `absent` and `corrupt` keys. Lock, not transaction, gives exclusivity; no-Web-Locks limitation stays L-4. U-ATT-30 gains the wrong-content record, phase-order spy and phase (c) abort. AC-ATT-005-3 | 7, 9, 12 |
| 3 | MEDIUM | Addressed. The encoder always writes the canonical MIME of the manifest name's extension; the decoder requires exact equality. `a.txt` with `text/markdown` exports as `text/plain` and imports; a manifest entry `a.txt` / `text/markdown` is `ManifestMalformed`. AC-ATT-006-2, 007-1; U-ATT-20, U-ATT-23 | 4.2, 4.4, 8, 12 |
| 4 | MEDIUM | Addressed. The full final paragraph is pinned per app (`IMPORT_HELP_TEXT` is the shared first part only); the PatchBoard ternary branches are unchanged; scope restated as the first sentence of two existing help paragraphs. AC-ATT-010-11 | 10.2 |
| 5 | NIT | Addressed. AC-ATT-005-9 and its row now say: a fake `navigator.locks` that queues requests per name (including a nested request, which waits behind its own holder) and counts calls | requirements |
| 6 | NIT | Addressed. Dist tests renamed `DIST-ATT-01` and `DIST-ATT-02` in design, requirements and tasks | 12 |
| 7 | NIT | Addressed. tasks.md ends with a complete AC-to-task table; a script checks that every AC id of requirements.md is in it and none is undefined (counts in the round 4 report) | tasks |
| 8 | NIT | Addressed. Download and `readBytes` re-sniff the stored bytes and compare the family with the sanitized name; a mismatch is unavailable. AC-ATT-013-2; U-ATT-13 | 8, 9, 12 |
| 9 | NIT | Addressed. In a non-mutable session the probe supplies counts and lists, the live collection is not opened and no attachment write is offered. AC-ATT-004-6; U-ATT-40 | 6, 12 |
| 10 | NIT | Addressed. Non-blocking export-size line beside the picker above 20 MiB; the manifest decoder uses a duplicate-key-rejecting reader (nested entries too) with a test row. AC-ATT-011-2, 007-1; U-ATT-40, U-ATT-23 | 4.2, 10.3, 12 |

## 19. Responses to spec review 4 (`.review/spec-review-4.md`, gate copy `.agents/tasks/file-attachments/spec-gate-round4.json`)
| # | Severity | Response | Where |
| --- | --- | --- | --- |
| 1 | HIGH | Addressed. Three branches: at or below 16 MiB the existing single `arrayBuffer()` and header inspection from those bytes (no `slice()`, existing fakes valid); 16 MiB to 29,425,675 `slice(0, 7)` probe only when `slice` exists, fail closed otherwise; above 29,425,675 no read. Valid 17 MiB v2 reaches review | 10.2, 12, D-ATT-9, D-ATT-14, AC-ATT-010-1, 010-2 |
| 2 | MEDIUM | Addressed. FieldLedger version 1 `importFile` keeps every line; two inserted dispatch statements; refusals and generation apply only to the new path through `attachmentPathBusy`; regression test against a HEAD trace; conditional wording removed | 10.2, AC-ATT-010-10 |
| 3 | MEDIUM | Addressed. MAX_RENDERED_REFERENCES = 100, `boundReferences`, overflow line, counts unaffected; AC-ATT-010-14 with a 3,000-reference hostile capsule | 6, 8, 10.2, D-ATT-13, AC-ATT-008-8, 010-3, 010-14 |
| 4 | NIT | Addressed. Every version byte other than 2 uses the version 1 maximum (`OversizedRaw` above it without a full read) | 4.4 step 2, AC-ATT-007-7 |
| 5 | NIT | Addressed. Obsolete small-path `slice` expectation removed; assertions use the `arrayBuffer` spy per branch | 12, AC-ATT-010-1 |
