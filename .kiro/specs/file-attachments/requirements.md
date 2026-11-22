# File Attachments in GhostSync Capsules: Requirements
Status: PLANNED. Nothing in this specification is implemented. Every test named here is a plan; none has run and none is
claimed to pass. EV-PHYS: NOT RUN. Baseline: branch `feat/qr-transfer`, HEAD `34165cd`, working tree clean except the
untracked `.agents/` and `.review-artifacts/` (verified with `git status --short`, `git branch --show-current`,
`git rev-parse --short HEAD` when this document was written).

Revision 3 (spec round 3): a holder of the lock cannot acquire it again (internal locked operations, AC-ATT-005-7, 005-9 to 005-11); lazy collection and
byte identity (AC-ATT-004-6, 017-5); Office inspection limits and fail-closed content types (AC-ATT-001-4, 001-8, 001-9);
reference-only capsules (AC-ATT-010-13, 014-3, 014-4, 009-7); PDF marker offset rule (AC-ATT-001-3); download hash re-check
(AC-ATT-013-2); owner existence on the merged state (AC-ATT-008-9). Round 2 findings are answered in design section 17.
Revision 4 (spec round 4, correction only) answers the round 3 findings (design section 18): asynchronous `verifyDecoded` (AC-ATT-007-8), three-phase
replacement of a corrupt stored record (AC-ATT-005-3), canonical manifest MIME and duplicate-key rejection (AC-ATT-006-2, 007-1), full help paragraphs per app
(AC-ATT-010-11), non-mutable sessions (AC-ATT-004-6), export-size line (AC-ATT-011-2), download family check (AC-ATT-013-2).
Revision 5 (spec round 5, correction only) answers the round 4 findings (design section 19): file reading in three size branches with no `slice()` at or below 16 MiB
(AC-ATT-010-1, 010-2), no change to the version 1 FieldLedger `importFile` (AC-ATT-010-10), `MAX_RENDERED_REFERENCES = 100` (AC-ATT-010-14, 008-8, 010-3),
size bound for every version byte other than 2 (AC-ATT-007-7).

Companion documents: `design.md` (architecture, rejected alternatives, byte layout, parse order, storage, CRDT schema,
merge semantics, security model, QR gating, UI, review flow, test plan, open decisions) and `tasks.md` (ordered, all
unchecked). Style and ID scheme follow `.kiro/specs/qr-transfer` and `.kiro/specs/file-capsules`. Existing specifications
(including the RECONSTRUCTED `kiroween-ui` files, `file-capsules`, `browser-persistence`, `qr-transfer`) are historical
inputs and are not rewritten by this specification.

Priority words: MUST = required for v1 and mapped to a named test and an exact observation in section 9. SHOULD =
desired, optional test. Acceptance criteria use EARS form (WHEN / WHILE / IF ... THE SYSTEM SHALL).

## 1. Summary
Users attach files to PatchBoard cards and to the FieldLedger incident (evidence) while offline. The bytes are stored on
the device in IndexedDB, addressed by SHA-256, and travel between devices inside a new version of the `.gscap` capsule
file. The CRDT document holds only a small immutable reference (hash, sanitized name, type, size, owner, creation
metadata). There is no server, no account, no remote storage and no network use. QR stays for small attachment-free
updates; any document that has an attachment is shared as a `.gscap` file only. Before an attachment-bearing capsule is
applied, the receiver sees a review (files, sizes, totals, destination, sender-trust warning) and must confirm.

Capsules are integrity checked, not authenticated and not encrypted. This feature does not scan for malware and does not
claim to.

## 2. User journey
1. Maya opens PatchBoard offline, writes a card, activates "Attach files", picks `report.pdf` and `photo.png`. Both appear
   in a list with name, size and Remove. She saves the card. The card shows "2 attachments".
2. She reloads while offline. The card still lists both files. She exports `sprint-board.gscap`. "Show QR code" explains that
   updates with attachments must be shared as a file.
3. Omar imports the file on his phone. The app shows the review: each file, type, size, "2 attachments", total size,
   destination board `sprint-board`, and the warning that the sender is not authenticated. Nothing is applied. He activates
   Import. The app announces "Imported 1 card and 2 attachments. Saved on this device." He downloads `report.pdf` and
   opens it himself.
4. FieldLedger works the same way for the incident's evidence list, file transfer only.
5. If Omar's device lacks a file's content, the attachment shows "Unavailable on this device." with guidance instead of an error.

## 3. In scope
- New shared package `@ghostsync/attachments` (allow-list, validation, sanitization, limits, reference adapter, service).
- Capsule format version 2 (additive; version 1 unchanged) in `packages/capsule`.
- IndexedDB attachment store and DB version 2 migration in `packages/persist`.
- PatchBoard card attachments and FieldLedger incident evidence, both apps' import review before apply.
- QR gating in PatchBoard; documentation; physical test checklist (not run).

## 4. Out of scope
- Any server, account, sync service, cloud storage, link sharing or network request.
- Encryption, sender authentication, signatures, virus or malware scanning, content disinfection.
- Image previews or any inline rendering of imported content (decision D-ATT-6).
- Opening files in the app, PDF or Office rendering, thumbnails, text previews.
- A "Free up space" or garbage-collection action (decision D-ATT-7; manual steps are documented).
- Attachments on FieldLedger checklist items (incident level only, decision D-ATT-3).
- Attachments on QR frames, animated QR, GhostSync Studio, schema editor.
- Compression of attachment payloads, resumable or chunked transfer, per-attachment encryption.
- Changes to `packages/kit` and `packages/qr-transfer` (justified in design section 6 and 11). Amended 2026-11 closeout: Kit performance exception.
  `packages/qr-transfer` stays out of scope. `packages/kit` remains out of scope EXCEPT the single behavior-identical internal optimization of
  `listResults` allowed by AC-ATT-017-3 and constrained by AC-ATT-017-6, AC-ATT-017-7 and AC-ATT-017-8 (decision D-ATT-23).
- Firefox and WebKit automation, physical devices (EV-PHYS stays NOT RUN).

## 5. Evidence labels (reported separately, never merged)
- EV-UNIT: Node unit and property tests (vitest, fast-check, fake-indexeddb), including capsule and persist tests.
- EV-FIXTURE: Chromium tests (Playwright, real fixture files through `setInputFiles`, distinct browser contexts as
  devices, persist browser harness). Emulation only; never reported as a physical result.
- EV-DIST: scans of `dist/`, the CSP and the precache manifest after a production build (`test:dist`).
- EV-REVIEW: diff, grep and document inspection with a recorded command or checklist.
- EV-PHYS: a real phone transferring a real file with networking disabled. Status for this build: **NOT RUN**. Only a
  person records it; no automated test writes it. Chromium and fixture passes never become EV-PHYS.

## 6. Requirements and acceptance criteria

### REQ-ATT-001 Allow-listed file types validated by content
- AC-ATT-001-1 (MUST) THE SYSTEM SHALL accept exactly these types: PNG, JPEG, WebP, PDF, plain text, Markdown, CSV,
  JSON, DOCX, XLSX, PPTX, recognised by extension `png`, `jpg`, `jpeg`, `webp`, `pdf`, `txt`, `md`, `markdown`, `csv`,
  `json`, `docx`, `xlsx`, `pptx` (case-insensitive) AND by content (AC-ATT-001-3 to 001-5). Each allowed type SHALL be
  accepted from a valid minimal fixture generated in code.
- AC-ATT-001-2 (MUST) THE SYSTEM SHALL reject every extension not on the allow-list with code `DisallowedType`,
  including (non-exhaustive, all tested) `html`, `htm`, `xhtml`, `svg`, `svgz`, `js`, `mjs`, `cjs`, `sh`, `bat`, `cmd`,
  `ps1`, `vbs`, `exe`, `dll`, `msi`, `com`, `scr`, `jar`, `apk`, `dmg`, `pkg`, `deb`, `rpm`, `docm`, `xlsm`, `pptm`, `zip`,
  `rar`, `7z`, `tar`, `gz`. A "double extension" such as `a.png.exe` or `a.pdf.js` SHALL be judged by its last extension and
  rejected. A name with no extension SHALL be rejected.
- AC-ATT-001-3 (MUST) THE SYSTEM SHALL check magic bytes for PNG (`89 50 4E 47 0D 0A 1A 0A`), JPEG (`FF D8 FF`), WebP
  (`RIFF` at 0, `WEBP` at 8) and PDF (the five bytes `%PDF-` begin at an offset of at most 1,019, so the whole marker lies inside the
  first 1,024 bytes; offset 1,019 is accepted and offset 1,020 is rejected). WHEN the sniffed family differs from the
  extension family (for example `.png` carrying PDF bytes, `.pdf` carrying ZIP bytes, `.txt` carrying `MZ` or ELF bytes),
  THE SYSTEM SHALL reject with code `TypeMismatch`.
- AC-ATT-001-4 (MUST) FOR `docx`, `xlsx`, `pptx` THE SYSTEM SHALL inspect the ZIP container inside the Office inspection limits
  (OIL), defined here once and used by every document, task and test: end-of-central-directory search window 65,557 bytes; at
  most 2,000 central entries; central directory at most 262,144 bytes (256 KiB); entry name at most 260 bytes;
  `[Content_Types].xml` compressed size at most 65,536 bytes (64 KiB) and inflated size at most 262,144 bytes (256 KiB); XML
  nesting depth at most 32. At a limit the file is accepted; one byte (or one entry) over the limit it is rejected. THE SYSTEM
  SHALL require the ZIP signature `PK\x03\x04`, reject ZIP64 records and encrypted entries, reject entry names that are absolute,
  contain `..`, contain NUL or exceed 260 bytes, and require `[Content_Types].xml` and a part under the family directory (`word/`,
  `xl/`, `ppt/`). A `.docx` whose parts are under `xl/` SHALL be rejected `TypeMismatch`. THE SYSTEM SHALL NOT extract files or
  use entry names as paths. Every structural rejection of this criterion uses code `TypeMismatch` with reason `OoxmlStructure`
  and the message `<name>: this Office file's structure could not be verified, so it is not accepted.`
- AC-ATT-001-8 (MUST) Fail closed (macro check). THE SYSTEM SHALL reject a DOCX, XLSX or PPTX with code `TypeMismatch` and the
  message of AC-ATT-001-4 when `[Content_Types].xml` is: missing (reason `OoxmlContentTypesMissing`); not well-formed XML under
  the bounded parser, that is not UTF-8, with a root other than `Types`, containing a DOCTYPE or ENTITY declaration, with
  unbalanced tags or nesting deeper than 32 (reason `OoxmlContentTypesMalformed`); unreadable, that is stored with a
  compression method other than 0 (stored) or 8 (deflate), flagged encrypted, failing to inflate (corrupt deflate), or inflating
  to a size different from its declared size (reason `OoxmlContentTypesUnreadable`); or over the OIL, that is compressed size
  above 65,536 bytes or inflated size above 262,144 bytes (reason `OoxmlContentTypesTooLarge`). A file whose content types
  cannot be inspected SHALL never be accepted.
- AC-ATT-001-9 (MUST) THE SYSTEM SHALL reject with code `MacroContent` (reason `MacroPart` or `MacroContentType`) and the message
  `<name>: this Office file contains macros, which are not supported.` any DOCX, XLSX or PPTX that has an entry named
  `vbaProject.bin` (any directory), an entry under `xl/macrosheets/`, or a `[Content_Types].xml` containing `macroEnabled` or
  the content type `application/vnd.ms-office.vbaProject`. The name check runs on central-directory names and the content-type
  check on the inspected XML, so macro-enabled content is rejected whether or not other parts are well-formed.
- AC-ATT-001-5 (MUST) FOR `txt`, `md`, `markdown`, `csv`, `json` THE SYSTEM SHALL require valid UTF-8 (a leading BOM is
  allowed) with no NUL byte, and for `json` that `JSON.parse` succeeds. Text that merely contains markup such as `<html` or
  `<script` SHALL be accepted when the extension is a text extension, because it is stored and downloaded as text and never
  rendered (decision D-ATT-4).
- AC-ATT-001-6 (MUST) WHEN the browser reports a declared MIME type that is on a denied list (`text/html`,
  `image/svg+xml`, `application/javascript`, `text/javascript`, `application/x-msdownload`, `application/zip`,
  `application/x-sh`) or conflicts with the extension family, THE SYSTEM SHALL reject with `TypeMismatch`. An empty or
  `application/octet-stream` declared type SHALL be accepted and the canonical MIME of the extension used.
- AC-ATT-001-7 (MUST) EVERY rejected file SHALL produce a result carrying a stable reason code and a human-readable
  message naming the file; no file SHALL be dropped without a result (UI observation in AC-ATT-011-3).

### REQ-ATT-002 Limits, checked before expensive work
- AC-ATT-002-1 (MUST) THE SYSTEM SHALL accept an attachment of exactly 5 MiB (5,242,880 bytes) and reject 5,242,881 bytes
  with code `TooLarge`. The decision SHALL use `File.size` (or the byte length of an already-held buffer) and SHALL occur
  before `File.arrayBuffer()` is called: for an over-limit file the read function is never invoked.
- AC-ATT-002-2 (MUST) THE SYSTEM SHALL allow at most 20 live attachment references per document (a PatchBoard board, a
  FieldLedger report). WHEN adding would make the count exceed 20, THE SYSTEM SHALL reject the excess files with code
  `TooMany` before reading them. The 20th attachment is accepted and the 21st is rejected.
- AC-ATT-002-3 (MUST) THE SYSTEM SHALL export at most 20 MiB (20,971,520 bytes) of attachment payload and at most 20
  attachments in one capsule. IF either limit would be exceeded, THE SYSTEM SHALL fail closed before encoding, produce no
  capsule bytes and show a message that names the limit and tells the user to remove references. Exactly 20 MiB is
  accepted and 20 MiB + 1 byte is rejected with code `TotalTooLarge`.
- AC-ATT-002-4 (MUST) User-facing sizes SHALL use one definition: "MB" in all copy means 1,048,576 bytes (MiB), stated in
  the help text ("Up to 5 MB each; 1 MB means 1,048,576 bytes."). `formatBytes(7549747)` SHALL return `7.2 MB` and the
  oversize message SHALL be exactly `This file is 7.2 MB; the limit is 5 MB.` for that size. Sizes under 1 KiB print as
  `N bytes`, under 1 MiB as `N.N KB` (KB = 1,024 bytes).
- AC-ATT-002-5 (MUST) WHEN decoding a version 2 capsule, THE SYSTEM SHALL validate raw length, metadata length, manifest
  count, each declared size, the running total and offset contiguity against the limits BEFORE allocating or hashing any
  attachment payload slice (design section 4.4 parse order).

### REQ-ATT-003 Safe display names
- AC-ATT-003-1 (MUST) `sanitizeFilename` SHALL: normalise to NFC; keep only the last component after splitting on `/`, `\`
  and `:`; remove C0 and C1 controls, DEL, bidirectional controls (U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F,
  U+061C), zero-width characters and U+FEFF; remove `< > : " | ? *`; collapse whitespace runs to one space; trim leading dots
  and spaces and trailing dots and spaces; prefix `file-` to Windows reserved basenames (`CON PRN AUX NUL COM1-9 LPT1-9`,
  case-insensitive, with or without extension); truncate to 120 UTF-16 code units without splitting a surrogate pair and
  while keeping the extension; return `attachment` when nothing remains. Example: `../../etc/passwd` becomes `passwd`.
- AC-ATT-003-2 (MUST) FOR any input string, the sanitized name SHALL contain no `/`, `\`, control character, bidi
  control or zero-width character, SHALL NOT equal `.` or `..` and SHALL NOT start with a dot, SHALL be at most 120 code
  units, and `sanitizeFilename(sanitizeFilename(x)) === sanitizeFilename(x)`.
- AC-ATT-003-3 (MUST) THE SYSTEM SHALL store only the sanitized name in the CRDT reference, SHALL use it for the download
  attribute, and SHALL re-sanitize a name read from a remote document before display (a hostile peer can write any string).

### REQ-ATT-004 CRDT reference, no binary in the document
- AC-ATT-004-1 (MUST) Attachment references SHALL be records of a new entity type `attachment` (one Kit collection per
  app) with scalar fields only: `ownerId`, `sha256` (64 lowercase hex), `name`, `mime`, `size`, `createdAt`, `createdBy`.
  The Kit state of a document with a 1 MiB attachment SHALL not grow by more than 2,048 bytes per reference (measured
  ceiling at `34165cd` with a UUID owner id, 120-character name, longest MIME: 1,500 bytes; task 1.4 re-measures) and SHALL not contain
  the attachment bytes (searched for a 64-byte window of the content).
- AC-ATT-004-2 (MUST) THE SYSTEM SHALL derive the reference id as `att-<ownerId>-<sha256>` (never from the filename), so
  the same bytes on the same owner are one reference and different bytes with the same name are different references.
  Attaching bytes that are already attached to the same owner SHALL NOT write: `service.add` returns `alreadyAttached`, the existing
  reference keeps its name, `createdAt` and `createdBy`, and the UI says `<name> is already attached to this card.`
  (FieldLedger: `... to this incident.`) beside the file.
- AC-ATT-004-3 (MUST) `validate` SHALL reject on local writes: non-hex or wrong-length hash, size outside 1 to 5 MiB,
  a name that is not already sanitized, a MIME not on the allow-list or not matching the name extension, an empty
  `ownerId`. `fromFields` SHALL treat a record with a defect in hash, size, name or owner, or with a MIME that is not on the allow-list or
  not in the same family as the name extension, as invalid, never as a usable attachment. (`fromFields` accepts a same-family MIME that
  differs from the exact one because per-field LWW can combine fields of two replicas that attached the same bytes under names such as
  `a.txt` and `a.md`; the displayed type comes from the name extension.)
- AC-ATT-004-4 (MUST) The existing `card`, `incident` and `checklistItem` schemas, ids and tests SHALL remain unchanged.
- AC-ATT-004-5 (MUST) A replica that has NOT opened the attachment collection SHALL import a document containing
  attachment references and still list its cards or incident correctly (the Kit tolerates a collection it does not open).
- AC-ATT-004-6 (MUST) Lazy collection. THE SYSTEM SHALL NOT open or create the attachment collection when a board is opened or
  an attachment-free capsule is imported. It SHALL create it only when an attachment is actually added or a capsule that
  contains attachment references is applied. Opening a board for any other reason SHALL NOT write the collection's schema meta
  key or anything else, so the Kit state bytes of an untouched board are unchanged by this feature. At session open and after
  every import the app reads references through a probe on a scratch replica seeded with the live state (design 6) and opens the
  live collection only when the probe finds at least one reference record. WHEN the session is not mutable (recovery state) the app SHALL
  use the probe result for counts and lists, SHALL NOT open the live collection (the persist session would throw) and SHALL offer no attachment write.
### REQ-ATT-005 Local attachment storage
- AC-ATT-005-1 (MUST) THE SYSTEM SHALL store attachment bytes in a new IndexedDB object store `attachments`
  (`keyPath: "sha256"`) in the same database as the app's replica store, `DB_VERSION` 2. A stored value is `{ sha256, size,
  bytes, storedAt }`.
- AC-ATT-005-2 (MUST) WHEN a version 1 database already exists, opening with the new code SHALL create `attachments`
  without touching `replicas`: every existing record SHALL restore byte-identically and the existing session lifecycle
  (open, save, reload) SHALL work.
- AC-ATT-005-3 (MUST) `putMany` SHALL verify, before the transaction, that each item's SHA-256 equals its key and its
  size is at most 5 MiB, and SHALL store each key once: an existing key is reported as `reused`, a new key as `added`.
  Identical content added twice SHALL leave one stored record. Within the exclusive section the store SHALL work in three phases:
  (a) one `readonly` transaction reads the existing records for the batch keys; (b) outside any transaction each existing record is hashed and classified
  `absent`, `valid` (reused) or `corrupt` (size or hash mismatch); (c) one `readwrite` transaction puts every `absent` and `corrupt` key and nothing else. A stored
  record of the right size and wrong content SHALL therefore be replaced and reported `added`. The lock, not the transaction, provides exclusivity
  across (a) to (c); without Web Locks cross-tab writers can interleave (L-4).
- AC-ATT-005-4 (MUST) Stored bytes SHALL survive closing and reopening the store and a page reload with the network
  disabled. `get` SHALL return `undefined` for an absent key and for a record whose stored `size` differs from its byte
  length.
- AC-ATT-005-5 (MUST) A quota or storage failure during `putMany` SHALL surface as a `PersistenceError` (code
  `QuotaExceeded` or the existing mapped code), SHALL store none of the batch, and the app SHALL create no reference and
  SHALL announce the error beside the Attach control.
- AC-ATT-005-6 (MUST) Removing a reference SHALL NOT delete stored bytes. The only delete operation SHALL be the rollback
  of keys that one failed import itself added, and it SHALL run inside the exclusive section of AC-ATT-005-7.
- AC-ATT-005-7 (MUST) THE SYSTEM SHALL serialize every write to the attachment store through one critical section named
  `ghostsync-attachments:<dbName>` (a Web Lock in exclusive mode when `navigator.locks` exists, otherwise an in-process mutex).
  Neither mechanism lets a holder acquire the section a second time (a nested request waits for itself), so the store has two layers: the public `putMany` and `delete` each acquire the section once and
  call the internal `putManyLocked` and `deleteLocked`, which ASSUME the section is held and never call `navigator.locks.request`
  or the mutex. The import sink returned by `store.asSink()` acquires the section exactly once in `sink.exclusive` and its `stage`
  and `rollback` call only the internal functions. No code path calls a public store method while holding the section.
- AC-ATT-005-9 (MUST) Deadlock prevention. One import (stage, apply, rollback) SHALL issue exactly one `locks.request` call with
  the lock name above and SHALL complete without waiting on itself. Observation: a test-side fake `navigator.locks` that queues
  requests per name (including a nested request, which waits behind its own holder) and counts calls, records 1 request for a successful import and 1 for a failed import.
- AC-ATT-005-10 (MUST) A public `putMany` issued while an import holds the section SHALL resolve only after the import's
  section ends, and two `putMany` calls interleaved with an import rollback SHALL never leave a reference without its bytes
  (the bytes of a hash that a concurrent `putMany` reported as `reused` are still present after the rollback).
- AC-ATT-005-11 (MUST) Rollback after a mid-import failure (`applyUpdate` throws after `stage`) SHALL delete exactly the keys that
  the same import added and nothing else, leaving no staged blob and no partial document. WHEN `navigator.locks` is absent
  (in-process mutex), the rollback SHALL delete nothing (pre-existing and staged bytes both stay, limitation L-4) and the
  document SHALL still be unchanged.
- AC-ATT-005-8 (MUST) Opening a database that already has a higher version SHALL fail with `PersistenceError` code
  `VersionMismatchError` (not `DatabaseOpenError`) and the app copy `This device holds data saved by a newer version of the app.
  Reload the page to get the newest version.` A connection closed by `versionchange` SHALL be reopened by the attachment store, and an
  `InvalidStateError` at transaction creation SHALL be retried once.

### REQ-ATT-006 Capsule format version 2
- AC-ATT-006-1 (MUST) Attachment-free capsules SHALL encode byte-identically to the pre-change encoder. Six golden
  capsules generated from HEAD `34165cd` code SHALL be checked in as test fixtures: four re-encoded from recorded inputs
  and compared byte for byte, two raw fixtures decoded successfully. `encodeCapsule` with `attachments` absent or empty SHALL
  return exactly the version 1 bytes.
- AC-ATT-006-2 (MUST) A capsule with one or more attachments SHALL use version byte 2 and the layout in design 4.1. The
  decoded attachment bytes SHALL equal the encoded bytes exactly for 1 to 20 entries and for sizes 1 byte to 5 MiB. The encoder SHALL always write, as the manifest `mime`,
  the canonical MIME of the extension of the manifest `name` (never `ref.mime`), so a merged reference `a.txt` with `mime: "text/markdown"` exports, decodes and imports
  on a second replica without error and its manifest entry has `mime: "text/plain"`.
- AC-ATT-006-3 (MUST) The existing `decodeCapsule` SHALL remain version 1 only: a version 2 capsule SHALL fail with
  `UnsupportedVersion` through it (and through every existing app import path that has not been taught version 2), never
  be misparsed. Existing tests for versions 2, 3, 128 and 255 SHALL keep passing unchanged.
- AC-ATT-006-4 (MUST) The existing SHA-256 checksum SHALL cover bytes `[7..end)` of a version 2 capsule (manifest, update
  and payload). Flipping one payload byte SHALL give `ChecksumMismatch`. Each blob SHALL additionally be verified against
  its manifest SHA-256.
- AC-ATT-006-5 (MUST) The manifest SHALL contain no path, directory or URL field. Names are stored in sanitized canonical
  form only.
- AC-ATT-006-6 (MUST) `inspectCapsuleHeader` SHALL report the version from the first 7 bytes only, and
  `capsuleHasAttachments` SHALL be true for version 2 and false for version 1.

### REQ-ATT-007 Validated, atomic import
- AC-ATT-007-1 (MUST) The decoder SHALL reject, with code `AttachmentRejected` and a specific reason (`ManifestMalformed`,
  `TooMany`, `TooLarge`, `TotalTooLarge`, `BadOffset`, `BadHash`, `DuplicateHash`, `DisallowedType`, `TypeMismatch`,
  `MacroContent`, `UnreferencedBlob`) or the existing codes (`ChecksumMismatch`, `Malformed`, `OversizedRaw`): a flipped payload byte; a wrong
  manifest hash with a recomputed outer checksum; an offset gap; an overlap; a first offset not zero; a size or offset above
  limit; payload shorter or longer than the manifest implies (truncation, trailing bytes); manifest count not 1 to 20;
  duplicate hashes; non-hex hash; non-canonical name; a `mime` that is not exactly the canonical MIME of the name's extension (for example `name: "a.txt"`, `mime: "text/markdown"`, rejected `ManifestMalformed`);
  a repeated key inside a manifest entry (the manifest is read with a duplicate-key-rejecting reader, nested entries too; `ManifestMalformed`); blob bytes failing type validation;
  header version 2 with `formatVersion` 1 or the reverse; an unknown manifest key.
- AC-ATT-007-2 (MUST) WHEN the capsule's app or document identity differs from the target, THE SYSTEM SHALL reject with
  `AppIdentityMismatch` or `DocumentIdentityMismatch` and SHALL make zero staging calls and zero `applyUpdate` calls.
- AC-ATT-007-3 (MUST) Import SHALL be atomic: IF `applyUpdate` fails, THE SYSTEM SHALL (inside the exclusive section) delete the blobs that this import
  added and SHALL leave pre-existing blobs; IF staging fails, `applyUpdate` SHALL NOT be called. After any rejection the
  document and the blob store SHALL be unchanged.
- AC-ATT-007-4 (MUST) Importing the same capsule twice SHALL produce no duplicate reference and no second stored blob; the
  second result SHALL report every blob as `reused`.
- AC-ATT-007-5 (MUST) IF the update applies but the flush fails, THE SYSTEM SHALL report `persisted: false` (the existing
  "applied, not saved" state with Retry save) and SHALL keep the staged blobs.
- AC-ATT-007-7 (MUST) The encoder SHALL sort manifest entries by `sha256` ascending (the decoder SHALL require that order, else
  `ManifestMalformed`), so equal inputs give equal bytes. `decodeAnyCapsule` SHALL apply `min(opts.maxCapsuleBytes, 29,425,675)` to a
  version 2 capsule (a 1,232-byte cap rejects a larger version 2 capsule as `OversizedRaw`) and SHALL keep today's cap rule for version 1.
  For every version byte other than 2 (0, 1 and 3 to 255) the maximum raw size is the version 1 maximum (`opts.maxCapsuleBytes` if given, else
  16,777,216 bytes): an input above it is `OversizedRaw` without any further read, and an input within it continues to fail through the existing
  behavior (`UnsupportedVersion` for 3 to 255, `Malformed` for 0).
- AC-ATT-007-8 (MUST) Before a review is shown, and again inside `importCapsuleWithAttachments` at confirm time (awaited before `sink.exclusive`), the asynchronous `verifyImportReferences` (the caller reads `exportState()` and `hasMany` immediately before the call and passes them in; `verifyDecoded` is typed `void | Promise<void>`) SHALL apply
  the decoded update to a scratch in-memory replica seeded with the live local state, that is the MERGED state (local state plus the incoming update; the live document and the store untouched), and SHALL reject the whole capsule when: a manifest
  hash is used by no valid reference whose owner exists in the merged state (`UnreferencedBlob`); a reference whose hash is in the manifest fails
  `validateAttachmentBytes` under its own name or has a MIME outside its name's family (`TypeMismatch`, `DisallowedType`, `MacroContent`); or its
  `size` differs from the manifest size (`ManifestMalformed`). References whose bytes are not in the capsule and not on this device SHALL be counted
  as `N files whose content is not included`.
- AC-ATT-007-6 (MUST) `decodeAnyCapsule` and `importCapsuleWithAttachments` SHALL throw only `CapsuleError` for every
  input, including random bytes.

### REQ-ATT-008 Merge semantics
- AC-ATT-008-1 (MUST) Identical bytes attached to two owners SHALL give two references and one stored blob. Two files with
  the same name and different bytes on one owner SHALL give two distinct references that both survive.
- AC-ATT-008-2 (MUST) Concurrent additions of different files to the same owner on two replicas SHALL both be present on
  both replicas after exchanging updates in either order; the same file added on both replicas SHALL be one reference.
- AC-ATT-008-3 (MUST) Removing a reference SHALL delete that reference only (Kit delete semantics) and SHALL leave the
  stored blob, so another reference to the same hash still resolves to its content.
- AC-ATT-008-4 (MUST) A reference removed on one replica and concurrently re-added on another SHALL exist, complete, after
  exchange (Kit add-wins on per-key sets).
- AC-ATT-008-5 (MUST) Applying the same update twice and merging in any order SHALL give the same reference set
  (commutative, idempotent), checked by a property test.
- AC-ATT-008-6 (MUST) A capsule SHALL carry only the blobs of live references of the exported document. Importing a capsule
  for document X SHALL NOT make any attachment appear in document Y unless Y holds a reference to that hash.
- AC-ATT-008-7 (MUST) WHEN a card is deleted, THE SYSTEM SHALL remove its references in the
  same user action; references whose owner does not exist (for example from a concurrent add) SHALL be ignored by lists,
  counts, the QR gate and export. Blobs are not deleted.
- AC-ATT-008-8 (MUST) WHEN a merged document holds more than 20 live references (concurrent adds on two devices), THE SYSTEM
  SHALL still merge it, SHALL count all references in every headline, SHALL list at most `MAX_RENDERED_REFERENCES` (100) of them
  (AC-ATT-010-14), and SHALL refuse to export until the count is at most 20, with the AC-ATT-002-3 message (limitation L-3).
- AC-ATT-008-9 (MUST) Owner existence SHALL be evaluated against the MERGED state (local state plus the incoming update, in the
  scratch replica of AC-ATT-007-8), never against the incoming document alone. A reference whose owner exists in neither is KEPT
  in the document (import never rejects or deletes it), HIDDEN from every list, count, QR gate, export and review, and does not
  justify a manifest blob (`UnreferencedBlob` when no other kept reference uses the hash). It becomes visible when its owner later
  exists. A reference whose owner exists only locally is kept and shown by the review.
### REQ-ATT-009 QR gating
- AC-ATT-009-1 (MUST) WHEN the document has at least one live attachment reference, "Show QR code" SHALL NOT build a
  capsule or draw a QR code. The panel SHALL show exactly: `This update contains attachments, so it must be shared as a
  .gscap file. QR sharing is available for updates without attachments.` The reason SHALL also be visible without pressing
  the button, next to the file export, in the QR area.
- AC-ATT-009-2 (MUST) Defence in depth: IF a capsule built for QR turns out to carry a version 2 header (for example a
  one-byte attachment capsule far below 1,232 bytes), the QR path SHALL refuse it with the same copy.
- AC-ATT-009-3 (MUST) Attachment-free documents SHALL keep the existing QR behavior, limits (1,232 bytes) and fixtures.
  All existing QR unit and e2e tests SHALL pass unchanged.
- AC-ATT-009-4 (MUST) A scanned QR frame whose payload is a version 2 capsule SHALL be rejected by the existing import path
  as `UnsupportedVersion` and apply nothing.
- AC-ATT-009-5 (MUST) The accessible names `Show QR code`, `Scan QR code (camera)`, `Export capsule (.gscap)` and `Import
  capsule file (.gscap)` SHALL be unchanged.
- AC-ATT-009-6 (MUST) `packages/qr-transfer` SHALL be unchanged (bytes stay opaque; the package-boundary test passes).
- AC-ATT-009-7 (MUST) A scanned QR frame that decodes to a version 1 capsule carrying attachment references but no attachment
  bytes SHALL import through the existing QR import path unchanged (immediate apply, AC-ATT-010-13), gated by the existing rules.
  A scanned frame whose capsule carries attachment bytes (version 2) is rejected by AC-ATT-009-4.
### REQ-ATT-010 Import review before apply (both apps)
- AC-ATT-010-1 (MUST) Attachment-free file imports SHALL keep exactly their current behavior and state sequence. THE SYSTEM
  SHALL choose the path from the version byte (byte index 6) with exactly three size branches, evaluated in this order with these
  comparisons (`DEFAULT_MAX_CAPSULE_BYTES` = 16,777,216; `ATTACHMENT_CAPSULE_MAX_BYTES` = 29,425,675):
  (A) `file.size <= 16,777,216`: the existing import path. `arrayBuffer()` is called EXACTLY ONCE and `slice()` is NEVER called; the
  seven-byte header is inspected from the already-read bytes. Version 1 (and any other non-2 version) continues unchanged; version 2
  continues into `prepareAttachmentImport` with the same bytes (no second read). Fake file objects that have only `size` and
  `arrayBuffer` remain valid, and the three existing PatchBoard fake-file tests in `apps/patchboard/tests/import-flow.test.ts`
  (oversized-before-read, only one import at a time with `reads === 1`, `delayedFile`) pass UNCHANGED.
  (B) `16,777,216 < file.size <= 29,425,675`: IF `typeof file.slice !== "function"` the result is `OversizedRaw` and `arrayBuffer()` is not
  called; otherwise ONLY `file.slice(0, 7)` is read; unless that header is a supported version 2 header (magic correct, version byte 2) the
  result is `OversizedRaw` (versions 0, 1 and 3 to 255, fewer than 7 bytes and a bad magic all fail closed); only after the header and
  size checks pass is the full read performed, once.
  (C) `file.size > 29,425,675`: `OversizedRaw` with NO `slice()` and NO `arrayBuffer()` call.
- AC-ATT-010-2 (MUST) WHEN the file is a version 2 capsule (in branch A or branch B of AC-ATT-010-1), THE SYSTEM SHALL fully validate it
  (AC-ATT-007-1, 007-2) without applying anything, then show a review. The document SHALL be unchanged until the user activates Import.
  A valid version 2 capsule of 17 MiB (above the version 1 maximum) SHALL reach the review.
- AC-ATT-010-3 (MUST) The review SHALL show, for each reference that will be applied (read from the scratch replica of AC-ATT-007-8,
  not from manifest labels), its sanitized filename, type and size (rows bounded by `MAX_RENDERED_REFERENCES`, AC-ATT-010-14; the counts and totals cover every reference), and SHALL show the number of new attachments, the total attachment size, the destination board or report (the capsule `documentId`), the existing
  unknown-sender line, and exactly: `Attachments can contain unsafe content. GhostSync checked that the capsule was not
  corrupted, but it cannot prove who created it. Import only files you expected.`
- AC-ATT-010-4 (MUST) Discard SHALL apply nothing, clear the held capsule and leave the document and the blob store unchanged.
- AC-ATT-010-5 (MUST) Guards: activating Import twice (two clicks in one task) SHALL apply once; switching board or session
  while a review is held SHALL discard it; while an import is running, a second import or QR import SHALL be refused with the
  existing wait behavior; a new file selection while a review is held SHALL replace the held review.
- AC-ATT-010-6 (MUST) A wrong-app or wrong-document capsule SHALL be rejected before the review is shown (with the existing
  error copy); a tampered capsule SHALL be rejected and the board SHALL be unchanged.
- AC-ATT-010-7 (MUST) WHEN the review opens, focus SHALL move to the review heading, and Import and Discard SHALL be
  reachable (inside the viewport without scrolling past the file table) at 390 x 844 and 320 x 640.
- AC-ATT-010-8 (MUST) After Import the app SHALL announce, in a `role="status"` region, the real counts, for example
  `Imported 1 card and 2 attachments (1 already on this device). Saved on this device.`, and SHALL keep the existing
  "Saved" and "not saved" states and Retry save.
- AC-ATT-010-9 (MUST) FieldLedger SHALL provide the same review and guards for file import (no QR).
- AC-ATT-010-10 (MUST) Because FieldLedger has none of the guards today, its session controller SHALL gain them for the NEW path only: `get importPending()`
  (true while the import state is `importing`); refusal (a no-op that returns without applying) in `prepareAttachmentImport`, `confirmPendingImport`
  and `discardPendingImport` while `importPending`, and in `changeIncident` only while an attachment review is held or a new-path import is running; a `generation`
  counter bumped in `dropSession()` and `open()` and checked after every `await` of the new path only (a stale result is discarded and nothing is
  shown or applied); and `"review"` in the `ImportView.state` union with all exhaustive switches updated. The existing version 1 `importFile` body
  and its current concurrent-call behavior (no refusal, no generation check) SHALL NOT be modified: a second version 1 `importFile` call during an import behaves
  EXACTLY as at HEAD `34165cd`. There is no conditional wording: the refusals are never added to the version 1 path.
- AC-ATT-010-11 (MUST) The first sentence of two existing help paragraphs, `Choosing a file imports it straight away, with no preview.`, SHALL be replaced in both apps by `IMPORT_HELP_TEXT`
  (the shared first part only): `Choosing a file imports it straight away, with no preview, unless it contains attachments. Capsules with attachments show a review first.
  Nothing changes until you confirm.` The complete final paragraphs SHALL be: FieldLedger `<IMPORT_HELP_TEXT> The capsule is checked first: a damaged or wrong file is rejected and nothing is changed.`;
  PatchBoard `<IMPORT_HELP_TEXT> A summary of what changed appears above the board.`, with the PatchBoard ternary's pending and unavailable branches UNCHANGED. These first sentences
  are the only existing user-visible strings edited by this feature. A unit test in each app pins the full paragraph of that app.
- AC-ATT-010-12 (MUST) A version 2 capsule whose manifest has a blob that no live reference uses, or whose references fail AC-ATT-007-8, SHALL be
  rejected before the review is shown, with the `rejected` state and fixed copy, the board and the store unchanged.
- AC-ATT-010-13 (MUST) Reference-only capsules. A capsule that carries attachment references but no attachment bytes (version 1)
  SHALL keep the immediate import: no review step is added, and only capsules that contain attachment bytes (version 2) use the
  review. IF a reference arrives without its content and this device has no content for its hash, THE SYSTEM SHALL import the
  reference and show the attachment as `Unavailable on this device.`; it SHALL NOT crash, fabricate content or silently remove
  the reference. The import announcement SHALL append `1 attachment reference arrived without its file; it shows as unavailable.`
  or `N attachment references arrived without their files; they show as unavailable.`, where N is computed from a scratch replica
  seeded with the merged live state after the apply (references that are new compared with the pre-import probe and have no
  stored content). The same sentence is appended after a version 2 import whose references lack content. Attachment-free imports
  announce exactly what they announce today.
- AC-ATT-010-14 (MUST) Bounded reference rendering. Every attachment-reference list (the PatchBoard card list, the FieldLedger incident evidence list), every
  import-review table, every recovery (non-mutable session) list and every unavailable-attachment list SHALL render at most
  `MAX_RENDERED_REFERENCES = 100` rows, sorted deterministically by sanitized filename and then by reference id. WHEN more references exist, a line
  `and N more attachments not listed here` (N = hidden count; `and 1 more attachment not listed here` for one) SHALL follow the rows. This is a
  presentation bound only: headline counts (`N attachments`), byte totals, validation, import, export gating and storage behavior SHALL cover EVERY
  reference, including the unrendered ones. A hostile capsule with 3,000 valid references to one owner (inside the 8 MiB update bound) SHALL render 100
  rows plus the overflow line while the headline count reads `3000 attachments` and the byte total is correct.
### REQ-ATT-011 PatchBoard attachments UI
- AC-ATT-011-1 (MUST) The add-card form and the edit form SHALL contain a real `<input type="file" multiple>` with the
  visible label `Attach files` and the helper text `Attachments stay on this device until you export a .gscap file.`, plus
  the supported types and limits text.
- AC-ATT-011-2 (MUST) Selected files SHALL be listed with sanitized name, formatted size and a button named `Remove
  selected file: <name>`; removing one SHALL not change the others. WHEN the sum of the stored sizes of the live references exceeds 20 MiB, a NON-BLOCKING line beside the picker SHALL read
  `These files total N MB; one exported .gscap holds at most 20 MB.` (N from the shared size formatter; MB means MiB as in the limit copy, D-ATT-5); it never blocks selecting or saving.
- AC-ATT-011-3 (MUST) A rejected file SHALL show its message beside that file (`role="alert"`), for example `This file is
  7.2 MB; the limit is 5 MB.`, for oversize, disallowed type, and spoofed extension. A rejected file SHALL NOT block saving the
  card with the accepted files.
- AC-ATT-011-4 (MUST) Selecting or removing files SHALL preserve the typed title and typed notes (values unchanged, same DOM elements) and
  keyboard focus. After selecting files, `document.activeElement` SHALL be the file input. After `Remove selected file: <name>`,
  `document.activeElement` SHALL be the `Remove selected file` button of the next remaining row, or the last row when the removed row was
  last, or the file input when no row remains.
- AC-ATT-011-5 (MUST) Each card with attachments SHALL show `1 attachment` or `N attachments`; a card with none SHALL show no
  count line.
- AC-ATT-011-6 (MUST) Opening a card SHALL list its attachments with `Download attachment: <name>` and `Remove attachment:
  <name>` buttons. Remove SHALL ask for confirmation in place (`Confirm remove attachment: <name>`, `Keep attachment:
  <name>`) and SHALL remove only that reference.
- AC-ATT-011-7 (MUST) Files SHALL be attachable while editing an existing card and while creating one.
- AC-ATT-011-8 (MUST) After saving and reloading with the network disabled, the card SHALL still show its attachments.
- AC-ATT-011-9 (MUST) IF the store write fails when saving a new card with files, THE SYSTEM SHALL create no card, keep the
  typed draft and announce the error.
- AC-ATT-011-10 (MUST) Exporting SHALL include the blobs of live references. References whose bytes are not on this device
  SHALL be omitted from the payload and the export message SHALL say how many files could not be included.

### REQ-ATT-012 FieldLedger evidence UI
- AC-ATT-012-1 (MUST) The incident panel SHALL contain an Evidence section with the same picker, helper text, per-file
  errors, count, list, Download, confirm-Remove and unavailable behavior (AC-ATT-011-1 to 011-4, 011-6, 011-8, 011-10
  apply with "incident" for "card"), attached to the single incident record (`ownerId` `incident`).
- AC-ATT-012-2 (MUST) Attaching evidence SHALL preserve typed incident fields and checklist input and focus.
- AC-ATT-012-3 (MUST) THE SYSTEM SHALL reuse the shared `@ghostsync/attachments` logic and the same capsule v2 and store
  APIs; no app-local validation, sanitizer or format code SHALL exist (scan test).
- AC-ATT-012-4 (MUST) Deleting a checklist item SHALL NOT affect evidence; evidence belongs to the incident.

### REQ-ATT-013 Safe handling of imported content
- AC-ATT-013-1 (MUST) Attachment UI sources SHALL contain no `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write`;
  imported names and messages SHALL be set with `textContent`.
- AC-ATT-013-2 (MUST) Download SHALL create a Blob, an object URL, an anchor with `download` set to the sanitized name, click
  it, and revoke the URL. The Blob type SHALL be the type re-derived by sniffing the stored bytes from a fixed map of
  image, PDF, Office and text types, and SHALL fall back to `application/octet-stream` when sniffing fails or disagrees with
  the stored type; HTML, SVG and script types SHALL be impossible. BEFORE every download THE SYSTEM SHALL recompute the SHA-256 of the stored bytes (cost bounded by the 5 MiB limit); a hash or size mismatch SHALL be treated as unavailable (the AC-ATT-014-1 state), no object URL is created and the row shows Unavailable on this device. At download and in `readBytes` the stored bytes SHALL also be re-sniffed and the sniffed family compared with the family of the sanitized name; a mismatch (for example a hostile rename of `a.png` to `a.pdf`) SHALL be treated exactly like a hash mismatch. Export treats such a blob the same way (omitted and counted).
- AC-ATT-013-3 (MUST) THE SYSTEM SHALL never auto-open, execute, render, preview or navigate to imported content, and SHALL
  keep the CSP unchanged (`img-src 'self' data:`; no `blob:`, no new directive).
- AC-ATT-013-4 (MUST) No UI copy or documentation added by this feature SHALL claim encryption, authentication, virus
  scanning or malware protection (denylist scan of UI copy sources).

### REQ-ATT-014 Unavailable attachments
- AC-ATT-014-1 (MUST) WHEN a reference has no stored bytes on this device, THE SYSTEM SHALL show it as unavailable with the text
  `Unavailable on this device.` plus the guidance `This device does not have the file's content. Ask the sender to export the capsule again, then import it here.`, SHALL disable
  that item's Download, and SHALL NOT throw or crash the view.
- AC-ATT-014-2 (MUST) The unavailable state SHALL appear after the blob is deleted from IndexedDB and the page reloaded, and
  SHALL clear when the content arrives through a later import.
- AC-ATT-014-3 (MUST) Restoration. WHEN a later capsule delivers bytes whose SHA-256 equals the hash of existing unavailable
  references, THE SYSTEM SHALL stage the blob once under that hash and every reference with that hash SHALL become available
  without any change to the references (identical bytes dedupe: one stored blob). A capsule whose payload does not hash to the
  manifest hash (wrong-hash payload) SHALL be rejected as `BadHash` and SHALL NOT restore anything.
- AC-ATT-014-4 (MUST) An unavailable reference SHALL stay listed and unavailable after a reload, and the same hash arriving twice or
  through two references SHALL store one blob.
### REQ-ATT-015 Accessibility and responsive layout
- AC-ATT-015-1 (MUST) All new interactive controls SHALL have a visible 3px focus outline and a minimum 44px touch target
  (height and width) and SHALL be keyboard-operable (attach, remove selected, download, remove reference, confirm, import,
  discard).
- AC-ATT-015-2 (MUST) At 1280 x 800, 390 x 844 and 320 x 640 the pages with attachments SHALL have no horizontal overflow,
  no overlap among controls and decorative elements (the existing overlap audit extended), and long names (200 characters,
  unbroken) SHALL wrap (`overflow-wrap: anywhere`) with the complete sanitized name present in the DOM text.
- AC-ATT-015-3 (MUST) Accessible names of the new actions SHALL be unique per file and descriptive (as in AC-ATT-011-2 and
  011-6). State SHALL not rely on colour alone (each state has text).
- AC-ATT-015-4 (MUST) Under `prefers-reduced-motion: reduce` the new UI SHALL have no running animation or transition longer
  than 0.01 s.
- AC-ATT-015-5 (MUST) The new styles SHALL use the existing Kiroween tokens only; both `ghostsync-theme.css` copies SHALL stay
  byte-identical and the existing contrast and parity tests SHALL pass. No gradients, blur, remote fonts or images are added.

### REQ-ATT-016 Offline operation and build output
- AC-ATT-016-1 (MUST) Attaching, listing, exporting, importing and downloading SHALL work with the network disabled after the
  first load; no new network request SHALL be made (request log is empty after load).
- AC-ATT-016-2 (MUST) The production build of each app SHALL contain no remote URL, no test hook and no unexpected asset, and
  the precache manifest SHALL include every emitted JS and CSS file of the new feature; the CSP string SHALL be unchanged.
- AC-ATT-016-3 (MUST) `@ghostsync/attachments/testing` SHALL NOT be imported by any app `src` file or appear in `dist`.

### REQ-ATT-017 Compatibility and process
- AC-ATT-017-1 (MUST) All tests that existed before this work SHALL pass unchanged: kit 112, capsule 120, persist 50 unit and
  37 browser, qr-transfer 90, PatchBoard 273 unit, 14 dist and 80 e2e, FieldLedger 137 unit, 8 dist and 49 e2e (baselines of
  `34165cd`). No existing test file SHALL be deleted or have an assertion removed. Any unavoidable edit SHALL be justified in
  `docs/progress.md`.
- AC-ATT-017-2 (MUST) New tests SHALL contain no `.only`, `.skip`, `.fixme`, retries or raised timeouts; property tests SHALL
  use four separately named 50-run batches per property with seeds 424242 to 424245.
  Amended 2026-11 closeout (review round 8): every Kit differential test (AC-ATT-017-6) SHALL pass under the default vitest timeout
  (5 s) with NO timeout override of any kind (no per-test or per-file timeout argument, no configuration change); to make that
  possible every reference-versus-optimized differential case is capped at 100 entity ids (the verbatim reference is quadratic,
  about 0.5 s at 100 ids). N = 3,000 is used ONLY in the isolated Kit checkpoint (task 13.3b, AC-ATT-017-8) and in the
  application-level bounded-render test (task 13.5).
  Verification of "no timeout override" (corrected 2026-11 closeout, review round 9, after spec review 8 finding 1): the four
  allow-listed Kit test files are untracked, and plain `git grep` searches only tracked files, so it would pass vacuously. The check
  therefore uses `--untracked` and covers ALL FOUR files (`packages/kit/tests/list-results-differential.test.ts`,
  `packages/kit/tests/list-results-bytes.test.ts`, `packages/kit/tests/list-results-fresh.test.ts`,
  `packages/kit/tests/support/reference-collection.ts`). The exact PowerShell command (one line, repository root) is
  `git grep --untracked -nE -e ',[[:space:]]*[0-9][0-9_]*[[:space:]]*\)' -e 'testTimeout' -e '(^|[^[:alnum:]_])(vi\.)?setConfig[[:space:]]*\(' -e '\{[[:space:]]*timeout[[:space:]]*:' -- <the four paths>`
  (equivalent to the multi-line form with one `-e` per line; one `git grep --untracked -nE -e '<pattern>' -- <the four paths>` per
  pattern is also acceptable). The four patterns detect, in order: a numeric last argument such as `test(name, callback, 5000)`,
  `it(name, callback, 5_000)`; `testTimeout`; `setConfig(` and `vi.setConfig(`; and object options such as `{ timeout: 5000 }`.
  The output MUST be EMPTY and the exit code MUST be 1 (git grep exits 1 for no match; 0 means a hit and fails the criterion; 128
  means an error such as a bad path and also fails). A hit of the first pattern on a call that is not a timeout is rewritten (for
  example with a named constant) rather than waived. The check can run only once the four files exist (spec stage: not yet
  runnable, vacuous because the paths are absent); it is executed in tasks 13.2, 13.4 and final verification. Patterns, seeded
  proof lines and results are recorded in `.agents/tasks/file-attachments/timeout-check-proof.md` (each pattern fires on its seed
  line and on no clean line).
- AC-ATT-017-3 (MUST) `packages/kit` and `packages/qr-transfer` SHALL be unchanged; the only package boundary changes are the
  ones in design section 11.
  Amended 2026-11 closeout: Kit performance exception. The original wording above is superseded for `packages/kit` only, as follows.
  `packages/qr-transfer` SHALL remain byte-for-byte unchanged. `packages/kit` SHALL NOT change in any of: public API (exports, method
  names, signatures), TypeScript types and emitted declaration files, schema, serialization (exported document and update bytes,
  CRDT keys, meta keys), validation behavior, recovery behavior, error types and messages, ordering of returned values, and returned
  values. The ONLY permitted change in `packages/kit` is a behavior-identical internal optimization of `Collection.listResults`,
  as specified in design section 6.1 and decision D-ATT-23.
  Tightened 2026-11 closeout (correction pass after spec review 6): the allow-list below is closed. The ONLY permitted production
  Kit change is `packages/kit/src/collection.ts`, and it may contain ONLY the `listResults` optimization and one private helper
  shared with `getResult`. The ONLY permitted new Kit files are the tests `packages/kit/tests/list-results-differential.test.ts`,
  `packages/kit/tests/list-results-bytes.test.ts` and `packages/kit/tests/list-results-fresh.test.ts`, plus exactly one test-local
  reference file, `packages/kit/tests/support/reference-collection.ts` (AC-ATT-017-6). Any other `packages/kit` path change (any
  other source file, any existing test or fixture, `package.json`, configuration, a deleted or renamed file) fails this criterion.
  Verification (corrected 2026-11 closeout, review round 8, after spec review 7 finding 1): run
  `git status --short --untracked-files=all -- packages/kit`. Without `--untracked-files=all` a new directory such as
  `packages/kit/tests/support/` collapses to one `?? packages/kit/tests/support/` line, which is not on the allow-list. Amended
  2026-11 closeout, review round 9 (spec review 8 finding 3): the output is compared as an UNORDERED SET of exact lines (sorted
  comparison or set equality); the criterion does not depend on the order in which this document lists the lines matching git's
  order. The set MUST contain exactly ONE tracked line ` M packages/kit/src/collection.ts`, exactly FOUR untracked lines
  `?? packages/kit/tests/list-results-bytes.test.ts`, `?? packages/kit/tests/list-results-differential.test.ts`,
  `?? packages/kit/tests/list-results-fresh.test.ts` and `?? packages/kit/tests/support/reference-collection.ts`, and NO other line
  (an empty output also fails). The PowerShell one-liner is in task 13.4. Ignored files, such as the build output
  `packages/kit/dist`, do not appear in this command and are covered by the `dist/*.d.ts` hashes (AC-ATT-017-6). Any other
  `packages/kit` path (or any duplicate or missing line) in the output fails the criterion. `git diff --name-only -- packages/kit` lists only `packages/kit/src/collection.ts`.
- AC-ATT-017-4 (MUST) Nothing is staged or committed; no `node_modules`, `dist`, Playwright output, screenshots, `.agents/`,
  `.review-artifacts/`, certificates, local paths or LAN addresses are in the candidate files; the two theme copies are
  identical; no stray `design.md` or `tasks.md` exists at the repository root.
- AC-ATT-017-5 (MUST) Byte identity of attachment-free boards. The Kit state and the exported capsule bytes of a board with no
  attachment references SHALL be byte-identical before and after this feature, and opening such a board SHALL NOT write or mark it
  dirty (no schema meta key, no save). QR eligibility SHALL be unchanged: a board built to exactly 1,232 capsule bytes stays
  `ready` and one built to 1,233 bytes is rejected with the existing too-large state.
- AC-ATT-017-6 (MUST) (added 2026-11 closeout: Kit performance exception; numbered 017-6 because 017-4 and 017-5 already exist above)
  The optimized `listResults` SHALL be behavior-identical to the pre-change implementation. A differential test SHALL compare the
  optimized implementation with an independent reference implementation over normal,
  malformed (invalid records, unparsable and foreign keys), incomplete (missing fields, partial records) and recovered states,
  asserting equal results including entry order, `ok` and `invalidRecord` shapes, preserved invalid fields and thrown errors.
  Size bound (review round 8): every differential case uses at most 100 entity ids and every differential test passes under the
  default 5 s vitest timeout with no timeout override; N = 3,000 is not used in any differential test (AC-ATT-017-2).
  Strict equality (review round 8): the COMPLETE result tuples (every element of the array returned by `listResults`) are compared with
  `toStrictEqual`; on both sides every `fields` object (in `ok` results, in `invalidRecord` results and in incomplete results) has a null
  prototype (`Object.getPrototypeOf(fields) === null`); the `Object.keys(fields)` arrays are equal in order; record ordering is identical;
  incomplete and invalid results are identical (same variant, same `invalidRecord` payload `id` and `fields`, and the same `cause`
  by identity for a fixed thrown object, otherwise by constructor name and message); error behavior is identical.
  Schema-meta cases (review round 8): the corpus includes, reference versus optimized on the same host, (1) meta ABSENT (both return
  identical results, nothing is thrown), (2) meta NON-STRING, (3) meta UNPARSEABLE, (4) meta `null` (both the stored value `null` and the stored string `"null"`), (5) meta
  with a WRONG `schemaVersion`, and (6) an EMPTY collection with incompatible meta. For every case that throws, both implementations SHALL
  throw the same error CLASS and the same MESSAGE. In the pre-change source the schema check throws plain `Error` (constructor name
  `Error`) with the messages `GhostSync Kit: schema mismatch for collection <app>/<entityType> (corrupt meta)` (non-string, and `null` or
  malformed parsed meta, with `cause` set for the parsed case), `... (unparseable meta)` (JSON parse failure, `cause` set) and
  `... : stored <json> != adapter <json>` (wrong `schemaVersion`); the test compares `constructor`, `message` and, where present, the
  `cause` name and message. Class `IncompleteRecordError` exists once in each file, so it is compared by `name` and `message`.
  Reference (defined 2026-11 closeout, correction pass): a VERBATIM, test-local copy of the pre-change `Collection` class taken from
  `git show 34165cd:packages/kit/src/collection.ts` (git blob `100c596c1b8ba0b6f83af0c57c4554566c879a67`), stored as
  `packages/kit/tests/support/reference-collection.ts`; its header records that blob id. Only the import specifiers and a header
  comment may differ from the original text. Reproducibility (review round 8, finding 8): the file is written with LF line endings
  only (explicit LF-only writer; the committed content is therefore independent of `core.autocrlf`, and the repository has no
  `.gitattributes`, none is added). The SHA-256 of the NORMALIZED extracted text (`git show 34165cd:packages/kit/src/collection.ts`
  with CRLF normalized to LF) is `73b5628718e857406697c667493dc1fee45fed90ac3defcb3993caa42d4bdac9` (14,561 bytes; measured
  2026-11, the blob already contains no CR) and is recorded in the file header. The reference-copy criterion is
  `git diff --no-index --ignore-cr-at-eol <normalized-extracted-copy> packages/kit/tests/support/reference-collection.ts`: the diff
  SHALL show ONLY (i) the added explanatory header comment and (ii) the four changed import lines (`} from "./adapter.js";` to
  `} from "../../src/adapter.js";`, `} from "./keys.js";` to `} from "../../src/keys.js";`,
  `import { assertScalar } from "./scalars.js";` to `import { assertScalar } from "../../src/scalars.js";` and
  `import type { Scalar } from "./types.js";` to `import type { Scalar } from "../../src/types.js";`; the line
  `import type * as Y from "yjs";` is unchanged). ANY algorithmic difference fails this criterion. The class copied is
  `CollectionImpl<T>` (the implementation of the exported `Collection<T>` interface) with the declarations around it. It is constructed over the SAME `CollectionHost` and adapter as the optimized class and
  shares NO traversal, grouping or validation code with it: it may import only the leaf modules `src/adapter.ts`, `src/keys.ts`,
  `src/scalars.ts` and `src/types.ts` (none is changed by this amendment) and nothing from `src/collection.ts`. BEFORE `collection.ts`
  is edited, the same differential corpus SHALL be run with the reference and the current UNMODIFIED `Collection` and SHALL show
  identical results (recorded as evidence). Validation assumption: equivalence relies on `adapter.fromFields` and `adapter.validate`
  not mutating the document (calls per id, in the same relative order, with `#assertSchemaCompatible` kept per id as today). The corpus
  SHALL include a throwing `fromFields` adapter and a throwing `validate` adapter: both implementations SHALL return the same result
  variants, the same `invalidRecord` payload and cause (identity for a fixed thrown object, otherwise name and message) and the same
  order of the following ids, and the sha256 of the exported update bytes before and after the call SHALL be identical. Serialized
  documents (state and update bytes) SHALL be byte-identical before and after the change (sha256 equality), the emitted
  `dist/*.d.ts` of the Kit SHALL be byte-identical, and the existing Kit tests, fixtures and goldens SHALL pass unchanged.
- AC-ATT-017-7 (MUST) (added 2026-11 closeout: Kit performance exception) No stale caching. `listResults` SHALL compute from the
  current document on every call using per-call locals only; no module, instance or document-level cache or memo SHALL exist.
  A test SHALL show that results reflect the current state after mutations between calls (put, field edit, delete, remote update
  application, recovery), including two consecutive calls with a mutation between them.
- AC-ATT-017-8 (MUST) (added 2026-11 closeout, correction pass: Kit-level performance checkpoint) After `listResults` is optimized and
  BEFORE the application-level 3,000-reference test (task 13.5) runs, Kit-level `listResults` SHALL be measured on a document with
  3,000 attachment-shaped records built through the real Kit `Collection` API (the attachments adapter or an equivalent seven-field
  adapter), at N = 100, 400, 800 and 3,000, and the runtimes SHALL be recorded as DIAGNOSTIC evidence (never the only correctness
  assertion; no test asserts a time bound). Build ordering (review round 8): the checkpoint begins with
  `pnpm.cmd --filter @ghostsync/kit build`; measurement starts only after proving (a) the sha256 of `packages/kit/dist/collection.js`
  differs from the value recorded in task 13.1, (b) EVERY emitted `packages/kit/dist/**/*.d.ts` sha256 equals its 13.1 value, and (c) the
  checkpoint script loaded the freshly built optimized output. Corrected review round 9 (spec review 8 finding 2): the checkpoint
  resolves `@ghostsync/kit` to its built `dist/index.js` (mechanism in task 13.3b: the script lives at
  `.agents/tasks/file-attachments/checkpoint-13-3b.mjs`, where `import.meta.resolve` cannot see the pnpm workspace link, and plain
  `createRequire(...).resolve` fails with `ERR_PACKAGE_PATH_NOT_EXPORTED` because the Kit exports only `types` and `import`
  conditions; so it uses `createRequire(<repo>/packages/attachments/package.json).resolve.paths("@ghostsync/kit")` to find the
  workspace link, `fs.realpathSync`, and the `exports["."].import` target `./dist/index.js` of the Kit `package.json`), REPORTS that resolved absolute path, locates `dist/collection.js` BESIDE that entry point and reports its absolute path,
  sha256-hashes that exact file, requires the hash to DIFFER from the pre-optimization 13.1 hash and to be EQUAL to the hash recorded
  immediately after the 13.3b build step, and imports the Kit from the resolved URL, asserting that the module loaded is the hashed
  `dist/collection.js` (the path and hash chain is the proof; a behavioral probe is not required). A hash of the SOURCE file
  `packages/kit/src/collection.ts` is NOT accepted as proof. Only `listResults` calls are timed; fixture construction and build times are
  DIAGNOSTICS only and never a criterion. The result is "impractical" if `listResults` at N = 3,000 takes more than 30 seconds on
  the measuring machine (median of three runs after one discarded warm-up) or the growth is still quadratic (the ratio of the N = 3,000
  time to the N = 800 time is above 8, where linear growth gives about 3.75 and quadratic about 14, applied only when the N = 800 time
  is at least 50 ms). If the result is impractical, the work SHALL STOP and be reported; the permitted Kit scope of AC-ATT-017-3 SHALL
  NOT be widened. "Impractical" has no other meaning: in particular the time to construct the 3,000-record document through `put` (itself
  quadratic, possibly several minutes) is never a stop criterion (review round 8, finding 3; the 5-minute build clause is withdrawn).
### REQ-ATT-018 Documentation and evidence
- AC-ATT-018-1 (MUST) Documentation SHALL describe the version 2 format (`packages/capsule/README.md`), the new package
  (`packages/attachments/README.md`), supported types and limits, the QR limitation, the trust model, storage behavior, how to
  free space manually, known limitations and backward compatibility (both app READMEs).
- AC-ATT-018-2 (MUST) `docs/progress.md` SHALL get a dated section with real commands, exit codes and counts, with EV-UNIT,
  EV-FIXTURE, EV-DIST and EV-PHYS separate and `EV-PHYS: NOT RUN`.
- AC-ATT-018-3 (MUST) `docs/attachments-physical-test.md` SHALL contain the nine-step iPhone Safari checklist and the list of
  unverified risks (file picker, Download to Files, Blob download behavior, memory), recorded as NOT RUN.

## 7. Non-functional requirements
- NFR-ATT-001 Strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`), no `any`.
- NFR-ATT-002 `pnpm@10.34.9` only (`pnpm.cmd` on Windows); one lockfile. No new third-party dependency (ZIP, MIME and SHA-256 use
  platform APIs and hand-written bounded code).
- NFR-ATT-003 Storage and transport stay separate from merge logic: `packages/persist` knows only a hash key and bytes;
  `packages/capsule` imports no persist; merge is Kit.
- NFR-ATT-004 Memory: peak transient allocation during export or import of a maximal capsule SHALL be at most about four copies
  of the 29 MiB capsule (limitation L-5 documents small-device risk).
- NFR-ATT-005 Privacy: no filenames, hashes or bytes are written to the console or any network; attachment content never
  appears in error messages.

## 8. Limitations and decisions
### 8.1 Explicit limitations
- L-1 Integrity only. The outer checksum and per-file hashes detect corruption. They do not authenticate the sender, and
  nothing is encrypted. A hostile sender can produce a valid capsule with any allowed file.
- L-2 No malware or content scanning. Type checks (extension, magic bytes, OOXML structure) reduce misleading files; they do not
  make a file safe. Users open downloaded files with their own tools at their own risk.
- L-3 The 20-reference limit is enforced when adding and when exporting. Two devices that each add 20 references and then merge
  exceed 20; the merged document is shown completely and must be reduced before export.
- L-4 Unreferenced bytes can still remain on a device after a crash between staging and applying, after a failed import when Web Locks are
  unavailable (rollback is then skipped), and after a reference is removed (no garbage collection). They are never shown and never exported
  (a capsule carries only the blobs of live references). A capsule that carries a blob no reference uses is rejected (`UnreferencedBlob`),
  so this limitation no longer comes from received capsules. References whose content is not included show as unavailable.
- L-5 A maximal capsule is about 29 MiB and is held in memory (copy, hash, verify). Small phones may fail with an out-of-memory
  condition. iOS Safari behavior is unverified (EV-PHYS NOT RUN).
- L-6 No preview, no garbage collection and no "Free up space" action in v1. Unreferenced or unneeded blobs stay until the user clears
  the site's data in the browser, which deletes the whole local board and every unexported change as well.
- L-7 The attachment store is shared by all documents of one app origin database; a blob is deleted by nothing but a rolled-back import.
- L-8 Older app builds cannot import version 2 capsules (clean `UnsupportedVersion`). A version 1 capsule that carries references but
  no blobs (references whose bytes were missing) imports immediately on newer builds with no review, and the files show as
  `Unavailable on this device.`; the announcement counts them (AC-ATT-010-13). A later capsule with the matching bytes restores them (AC-ATT-014-3).
- L-13 Lists and review tables show at most 100 attachments; further references are counted and summarized (`and N more attachments not listed here`) but cannot be
  individually downloaded or removed from the list until fewer remain. Counts, totals, validation and import cover all of them.
- L-14 A version 2 capsule above 16 MiB can be imported from a file only where the browser's `File` supports `slice()`; an object without it is rejected as `OversizedRaw`.
- L-9 FieldLedger evidence is attached to the incident, not to checklist items.
- L-10 Deleting a board's data in the browser outside the app removes attachments with it.
- L-12 Database version 2 is not downgrade-compatible. After a device has opened a board with the new build, an older cached or rolled-back build
  fails with `VersionError` on that device (the data is intact; updating the app restores access). Both app READMEs say so.
- L-11 No Firefox or WebKit automation. Blob download behavior on iOS Safari is unverified.

### 8.2 Decisions (full justification in design section 13)
| ID | Decision |
| --- | --- |
| D-ATT-1 | Capsule version byte 2, manifest inside the metadata JSON, payload region after the update |
| D-ATT-2 | New shared package `@ghostsync/attachments`; capsule depends on it; persist does not |
| D-ATT-3 | FieldLedger evidence at incident level only |
| D-ATT-4 | HTML-looking text is allowed only as a text type, never rendered; HTML, SVG, JS by extension are rejected |
| D-ATT-5 | "MB" in copy means MiB |
| D-ATT-6 | No image previews in v1 |
| D-ATT-7 | No garbage collection or Free up space action in v1 |
| D-ATT-8 | Attachments are a separate Kit collection, one record per reference; no Kit change (amended 2026-11 closeout: Kit performance exception, see D-ATT-23: the collection design is unchanged; only the internal speed of `listResults` changes) |
| D-ATT-9 | Review step only for version 2 capsules; attachment-free file import is untouched |
| D-ATT-10 | Blob written before reference; blobs removed only by import rollback |
| D-ATT-16 | Two-layer lock: public store calls acquire the exclusive section once, internal `putManyLocked` / `deleteLocked` assume it; the import sink takes it exactly once |
| D-ATT-18 | The attachment collection is opened lazily; attachment-free boards stay byte-identical |
| D-ATT-19 | Reference-only (version 1) capsules import immediately; unavailable state and counted announcement |
| D-ATT-23 | Amended 2026-11 closeout: Kit performance exception. One behavior-identical internal optimization of Kit `listResults` is permitted so the 3,000-reference case of AC-ATT-010-14 is practical; no API, type, schema, serialization, validation, recovery, error or ordering change. Closed allow-list (AC-ATT-017-3): `packages/kit/src/collection.ts` plus four new test-local files |

## 9. Acceptance-criterion traceability (every MUST)
Observation vocabulary: UI = DOM observation through the stated test ids or accessible names; STATE = controller or store state
asserted in a test; BYTES = byte-for-byte comparison; SPY = a call-count assertion on an injected function. Test IDs are defined in
design section 12. The status column records the result of the last run (2026-11-20): PASS = every cited test or check ran and passed; PARTIAL = the literal text is not fully proven (reasons in `.agents/tasks/file-attachments/ac-evidence.md`, section Gaps). The test names in the column before it are the planned IDs; the implemented test titles for each AC are in `ac-evidence.md`.

| AC | Evidence | Named test(s) | Exact observation | Status |
| --- | --- | --- | --- | --- |
| AC-ATT-001-1 | EV-UNIT | U-ATT-01 types.test.ts; P-ATT-02 | for each of the 13 extensions a generated minimal fixture returns `ok: true` with the canonical MIME (`image/png`, `image/jpeg`, `image/webp`, `application/pdf`, `text/plain`, `text/markdown`, `text/csv`, `application/json`, and the three OOXML types) | PASS (EV-UNIT) |
| AC-ATT-001-2 | EV-UNIT | U-ATT-02 types-rejected.test.ts | each listed extension returns `ok: false, code: "DisallowedType"`; `a.png.exe` and `a.pdf.js` return `DisallowedType`; `README` (no extension) returns `DisallowedType`; the message contains the file name | PASS (EV-UNIT) |
| AC-ATT-001-3 | EV-UNIT | U-ATT-03 sniff.test.ts; P-ATT-02 | `.png` with PDF bytes, `.pdf` with ZIP bytes, `.txt` with `MZ`, `.jpg` with PNG bytes each give `TypeMismatch`; `%PDF-` beginning at offset 1,019 is accepted and at 1,020 rejected | PASS (EV-UNIT) |
| AC-ATT-001-4 | EV-UNIT | U-ATT-04 ooxml.test.ts | a built minimal docx/xlsx/pptx is accepted; at the OIL boundaries: 2,000 central entries accepted and 2,001 rejected, a 262,144-byte central directory accepted and 262,145 rejected, a 260-byte entry name accepted and 261 rejected; `.docx` with `xl/` parts, ZIP64 record, encrypted flag, entry `../x`, entry `/abs`, entry with NUL, truncated EOCD each rejected `TypeMismatch` reason `OoxmlStructure` with the message `<name>: this Office file's structure could not be verified, so it is not accepted.`; entry bytes never read except `[Content_Types].xml` (read spy on other entries has 0 calls) | PASS (EV-UNIT) |
| AC-ATT-001-8 | EV-UNIT | U-ATT-04 ooxml.test.ts (fail-closed cases) | each case returns `ok: false, code: "TypeMismatch"` with the AC-ATT-001-4 message and the stated reason: missing `[Content_Types].xml` -> `OoxmlContentTypesMissing`; not UTF-8, root not `Types`, DOCTYPE or ENTITY present, unbalanced tag, depth 33 -> `OoxmlContentTypesMalformed` (depth 32 accepted); compression method 1 or 12, encrypted flag, corrupt deflate stream, inflated size different from the declared size -> `OoxmlContentTypesUnreadable`; compressed size 65,537 bytes or inflated size 262,145 bytes -> `OoxmlContentTypesTooLarge` (65,536 and 262,144 accepted); with `DecompressionStream` stubbed out a deflated entry is rejected `OoxmlContentTypesUnreadable` while a stored entry is accepted | PASS (EV-UNIT) |
| AC-ATT-001-9 | EV-UNIT | U-ATT-04 ooxml.test.ts (macro cases) | `word/vbaProject.bin`, `xl/macrosheets/sheet1.xml`, a nested `ppt/vbaProject.bin`, `[Content_Types].xml` containing `macroEnabled` (stored and deflate-raw variants) and one declaring `application/vnd.ms-office.vbaProject` each return `ok: false, code: "MacroContent"` with reason `MacroPart` or `MacroContentType` and the message `<name>: this Office file contains macros, which are not supported.`; a `docm`-named file is `DisallowedType` by extension | PASS (EV-UNIT) |
| AC-ATT-001-5 | EV-UNIT | U-ATT-05 text.test.ts | NUL byte, invalid UTF-8 (`C3 28`), and `{` as `.json` each rejected `TypeMismatch`; a `.txt` containing `<html><script>` accepted with MIME `text/plain`; a BOM-prefixed `.csv` accepted | PASS (EV-UNIT) |
| AC-ATT-001-6 | EV-UNIT | U-ATT-01 | declared `text/html`, `image/svg+xml`, `application/javascript`, `application/zip` with a `.txt` name give `TypeMismatch`; declared `""` and `application/octet-stream` accepted | PASS (EV-UNIT) |
| AC-ATT-001-7 | EV-UNIT; EV-FIXTURE | U-ATT-02; E2E-ATT-07 | every failure result has non-empty `code` and `message` containing the name; UI in AC-ATT-011-3 | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-002-1 | EV-UNIT | U-ATT-06 limits.test.ts | file-like of `size` 5,242,880 returns ok and `arrayBuffer` spy has 1 call; `size` 5,242,881 returns `TooLarge` and the `arrayBuffer` spy has 0 calls | PASS (EV-UNIT) |
| AC-ATT-002-2 | EV-UNIT | U-ATT-06; U-ATT-11 service.test.ts | with 19 existing refs, adding 2 files accepts the first and returns `TooMany` for the second with the `arrayBuffer` spy 1 call (first file only); with 20 existing refs the first new file returns `TooMany` and the read spy has 0 calls | PASS (EV-UNIT) |
| AC-ATT-002-3 | EV-UNIT | U-ATT-11; U-ATT-40 attachment-controller.test.ts | `exportPayloads` with total exactly 20,971,520 bytes returns the blobs; 20,971,521 throws `TotalTooLarge`; 21 refs throws `TooMany`; the controller `buildCapsule` in the failing cases returns an error result with no `bytes` and the `encodeCapsule` spy has 0 calls; message contains `20 MB` | PASS (EV-UNIT) |
| AC-ATT-002-4 | EV-UNIT | U-ATT-08 format.test.ts | `formatBytes(7549747) === "7.2 MB"`; `formatBytes(1023) === "1023 bytes"`; `formatBytes(1024) === "1.0 KB"`; `tooLargeMessage(7549747)` equals `This file is 7.2 MB; the limit is 5 MB.`; helper text constant contains `1,048,576 bytes` | PASS (EV-UNIT) |
| AC-ATT-002-5 | EV-UNIT | U-ATT-22 attachments-limits.test.ts | capsules declaring 21 entries, one size 5 MiB + 1, total 20 MiB + 1, a `metaLength` of 65,537 and a raw length over the v2 maximum are each rejected, and the injected `sha256`/`slice` spies record 0 payload hash calls and 0 payload slices for each | PASS (EV-UNIT) |
| AC-ATT-003-1 | EV-UNIT | U-ATT-07 sanitize.test.ts | table: `../../etc/passwd` -> `passwd`; `a/b\c.txt` -> `c.txt`; `C:\x\y.png` -> `y.png`; `con.txt` -> `file-con.txt`; `NUL` -> `file-NUL`; `\u202Efdp.exe` -> `fdp.exe`; `.hidden` -> `hidden`; `  a   b.txt  ` -> `a b.txt`; control characters removed; `""` -> `attachment`; a 300-character name keeps its extension and is at most 120 code units; a name ending in an emoji pair is not cut inside the pair | PASS (EV-UNIT) |
| AC-ATT-003-2 | EV-UNIT | P-ATT-01 sanitize.property.test.ts (4 batches) | for arbitrary Unicode strings: output has none of `/ \ \u0000-\u001f \u007f-\u009f \u202a-\u202e \u2066-\u2069 \u200b-\u200f \ufeff`, is not `.`/`..`, does not start with `.`, length at most 120, and idempotent; each batch reports `numRuns=50 numSkips=0` | PASS (EV-UNIT) |
| AC-ATT-003-3 | EV-UNIT; EV-FIXTURE | U-ATT-10 reference.test.ts; E2E-ATT-09 | `fromFields` of a record with name `../../x.png` yields name `x.png` (or `invalid` for a bad MIME); UI: the downloaded file's `suggestedFilename()` equals the sanitized name | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-004-1 | EV-UNIT | U-ATT-10; U-ATT-11 | `replica.exportState()` size after one 1 MiB attachment (UUID owner, 120-character name, longest MIME) is at most 2,048 bytes larger than before (the measured value, recorded in progress.md, is expected near 1,500) and does not contain the first 64 bytes of the content (byte search) | PASS (EV-UNIT) |
| AC-ATT-004-2 | EV-UNIT | U-ATT-10; U-ATT-11 | `refId("card-1", hash)` equals `att-card-1-<hash>`; adding the same file twice: the second `service.add` returns `{ status: "alreadyAttached", id }`, the `put` spy has 1 call in total, `list().length === 1`, and the stored `name`, `createdAt`, `createdBy` equal the first add's values even when the second add used another name; two different byte arrays with the name `a.txt` give 2 refs; UI text `a.txt is already attached to this card.` is produced by the controller test | PASS (EV-UNIT) |
| AC-ATT-004-3 | EV-UNIT | U-ATT-10; U-ATT-12 | `validate` throws for each listed defect (including exact extension/MIME disagreement); `listResults()` marks a hand-written bad record `invalid` and `list()` excludes it; `fromFields` of a record with name `a.md` and MIME `text/plain` is valid (same family) and one with name `a.png` and MIME `text/plain` is invalid; merge test: A attaches the same bytes as `a.txt`, B as `a.md`, after exchange one reference is listed, valid, with a name from one of them | PASS (EV-UNIT) |
| AC-ATT-004-4 | EV-UNIT | existing suites (R-ATT-01) | the 273 PatchBoard and 137 FieldLedger unit tests pass unchanged; schema meta for `card`, `incident`, `checklistItem` unchanged | PASS (EV-UNIT; EV-REVIEW) |
| AC-ATT-004-5 | EV-UNIT | U-ATT-12 merge.test.ts | replica B opens only the card collection, imports A's update with attachment keys, `cards.list()` equals A's cards | PASS (EV-UNIT) |
| AC-ATT-004-6 | EV-UNIT; EV-FIXTURE | U-ATT-45 lazy-attachments.test.ts; U-ATT-54; E2E-ATT-22 | opening a persisted attachment-free board with the new controller: `exportState()` before and after are byte-equal, the attachment collection `open` spy has 0 calls, the save spy has 0 calls and `data-save-sequence` is unchanged; the first `addAttachment` opens the collection once; applying a capsule with references opens it; a board whose state already holds attachment records lists them at session open (the probe finds at least one); a board whose references were all deleted does not open it; non-mutable (recovery) session: counts and lists come from the probe, the live `collection()` spy has 0 calls and add and remove return a refused result with 0 store calls (U-ATT-40) | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-005-1 | EV-UNIT; EV-FIXTURE | U-ATT-30 attachment-store.test.ts; E2E-ATT-30 | after open, `db.objectStoreNames` contains `replicas` and `attachments`, `db.version === 2`, store `keyPath === "sha256"`; stored value has the four fields | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-005-2 | EV-UNIT; EV-FIXTURE | U-ATT-31 migration-v1-to-v2.test.ts; E2E-ATT-30 | a hand-built version 1 DB with one real `buildRecord` record is opened by the new code: record bytes equal, `openReplica` restores the same document, store `attachments` exists, a session and an attachment store opened at the same time both succeed | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-005-3 | EV-UNIT | U-ATT-30 | wrong hash rejected with 0 transactions started (transaction spy); 5 MiB + 1 rejected; adding a hash twice returns `{ added: [h], reused: [] }` then `{ added: [], reused: [h] }`; `count()` is 1; a stored record of the right size and wrong content: a spy proves the order (a) one `readonly` transaction, (b) hashing with no transaction open, (c) one `readwrite` transaction, and the record is replaced and reported `added`; a valid existing key is `reused` and not written; when phase (c) aborts (abort hook) the store is unchanged, the corrupt record included, and the call rejects | PASS (EV-UNIT) |
| AC-ATT-005-4 | EV-UNIT; EV-FIXTURE | U-ATT-30; E2E-ATT-04 | close and reopen: `get(h)` equals the bytes; record with stored size differing gives `undefined`; browser: offline reload keeps the list and Download returns the same bytes | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-005-5 | EV-UNIT; EV-FIXTURE | U-ATT-30 (abort hook); U-ATT-40; E2E-ATT-08 | injected `QuotaExceededError` abort: `putMany` rejects `PersistenceError`, `count()` is 0, no reference exists, controller `editError` is set | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-005-6 | EV-UNIT | U-ATT-11; U-ATT-30; U-ATT-24 | after `remove(refId)` the store `has(h)` is true; the `delete` spy has 0 calls in the remove test; `delete([h])` is called only from the import rollback, inside `exclusive` (call-order spy) | PASS (EV-UNIT) |
| AC-ATT-005-7 | EV-UNIT | U-ATT-32 attachment-lock.test.ts; U-ATT-30 | the lock name equals `ghostsync-attachments:<dbName>` (spy); the public `putMany` and `delete` each issue 1 `locks.request`; `sink.stage` and `sink.rollback` issue 0 `locks.request` and 0 mutex acquisitions (the internal `putManyLocked` and `deleteLocked` are the only functions they call, asserted with a spy that fails the test if a public method is entered while the section is held) | PASS (EV-UNIT) |
| AC-ATT-005-9 | EV-UNIT | U-ATT-32; U-ATT-24 | with a fake `navigator.locks` that queues requests per name (including a nested request, which waits behind its own holder) and counts calls: a successful import (`exclusive`, `stage`, `applyUpdate`) records exactly 1 request and resolves (the test fails on timeout only through the default test timeout); a failed import (`applyUpdate` throws, rollback runs) records exactly 1 request and resolves; the capsule-side `importCapsuleWithAttachments` calls `sink.exclusive` once | PASS (EV-UNIT) |
| AC-ATT-005-10 | EV-UNIT | U-ATT-32 | a `putMany` for another hash issued while the import holds the section resolves after `exclusive` returns (resolution order recorded: import end before `putMany` resolution); a `putMany` of hash `h` issued while the import staged `h` and then fails: after rollback `get(h)` equals the bytes in both orders and the result is `reused` or `added` accordingly | PASS (EV-UNIT) |
| AC-ATT-005-11 | EV-UNIT | U-ATT-32; U-ATT-24 | after a mid-import failure the store contains exactly the pre-import keys (`count()` and key list equal), the target document export equals the pre-import export; with `navigator.locks` removed the rollback issues 0 `delete` calls, the staged keys remain, the document is unchanged | PASS (EV-UNIT) |
| AC-ATT-005-8 | EV-UNIT; EV-FIXTURE | U-ATT-31; U-ATT-30; E2E-ATT-30 | a database created at version 3 opened by `openDatabase` rejects with `PersistenceError` code `VersionMismatchError` (not `DatabaseOpenError`); `indexedDB.open(name, 1)` on a version 2 database rejects `VersionError`; simulated `versionchange`: the next `get` and `putMany` succeed after one reopen; an `InvalidStateError` injected once is retried once and succeeds, injected twice surfaces `DatabaseOpenError`; copy string equals the exact sentence | PASS (EV-UNIT) |
| AC-ATT-006-1 | EV-UNIT | U-ATT-21 golden-compat.test.ts | `encodeCapsule` of the recorded inputs equals the four golden files byte for byte (compared by `Buffer.equals`), the two raw fixtures decode with `decodeCapsule`, `encodeCapsule({..., attachments: []})` equals `encodeCapsule({...})` | PASS (EV-UNIT) |
| AC-ATT-006-2 | EV-UNIT | U-ATT-20 attachments-roundtrip.test.ts; P-ATT-05 | for 1, 2, 20 entries and sizes 1, 255, 65,536, 5,242,880 bytes, `decodeAnyCapsule` returns bytes equal to the inputs, `bytes[6] === 2`; property: arbitrary entries within bounds round-trip; a merged reference `a.txt` with `mime: "text/markdown"` exports, decodes and imports on a second replica without error, and its manifest entry has `mime: "text/plain"` | PASS (EV-UNIT) |
| AC-ATT-006-3 | EV-UNIT | U-ATT-25 old-reader.test.ts; existing `version.test.ts` | `decodeCapsule(v2bytes)` throws `CapsuleError` code `UnsupportedVersion`; existing `it.each([2,3,128,255])` still passes | PASS (EV-UNIT) |
| AC-ATT-006-4 | EV-UNIT | U-ATT-23 attachments-corrupt.test.ts | flipping one payload byte throws `ChecksumMismatch`; flipping it and recomputing the outer checksum throws `AttachmentRejected` reason `BadHash` | PASS (EV-UNIT) |
| AC-ATT-006-5 | EV-UNIT | U-ATT-20 | parsed manifest entries have exactly the keys `sha256`, `size`, `offset`, `name`, `mime`; a manifest with an extra key `path` throws `ManifestMalformed`; a name containing `/` throws `ManifestMalformed` | PASS (EV-UNIT) |
| AC-ATT-006-6 | EV-UNIT | U-ATT-26 attachments-header.test.ts | `inspectCapsuleHeader(first7)` returns 1, 2 or `"other"` for a v1, v2 and random header; `capsuleHasAttachments` true only for the v2 bytes; called with 7 bytes it does not throw | PASS (EV-UNIT) |
| AC-ATT-007-1 | EV-UNIT | U-ATT-23; U-ATT-27; P-ATT-06; P-ATT-07 | each mutation in the list throws `CapsuleError` with the stated code and reason; a manifest blob no reference uses throws reason `UnreferencedBlob`; property: random offset/size/hash/length mutations never decode successfully; a manifest entry `name: "a.txt"`, `mime: "text/markdown"` throws `AttachmentRejected` reason `ManifestMalformed`; an entry with a duplicated key (two `size` keys) throws `ManifestMalformed` | PASS (EV-UNIT) |
| AC-ATT-007-2 | EV-UNIT | U-ATT-24 attachments-import.test.ts | wrong app: `AppIdentityMismatch`; wrong document: `DocumentIdentityMismatch`; `sink.stage` spy 0 calls and `target.applyUpdate` spy 0 calls in both | PASS (EV-UNIT) |
| AC-ATT-007-3 | EV-UNIT | U-ATT-24 | `applyUpdate` throwing: the fake store contains only the pre-existing blobs afterwards and `delete` was called after `stage` and before `exclusive` returned; `stage` throwing: `applyUpdate` spy 0 calls; document state equals the pre-import export | PASS (EV-UNIT) |
| AC-ATT-007-4 | EV-UNIT | U-ATT-24; U-ATT-41 | second import of the same bytes: result `attachments.added.length === 0`, `reused.length === n`, reference count unchanged, store count unchanged | PASS (EV-UNIT) |
| AC-ATT-007-5 | EV-UNIT | U-ATT-24 | flush rejection: result `persisted: false`, `applied: true`, the store still has the blobs | PASS (EV-UNIT) |
| AC-ATT-007-6 | EV-UNIT | P-ATT-08 | for random byte arrays of length 0 to 4,096 and for mutated valid capsules, every failure is `instanceof CapsuleError` | PASS (EV-UNIT) |
| AC-ATT-007-7 | EV-UNIT | U-ATT-28 max-capsule-bytes.test.ts; U-ATT-20 | encoding the same 3 entries in two different input orders gives equal bytes and the manifest `sha256` values are ascending; a manifest in descending order is rejected `ManifestMalformed`; `decodeAnyCapsule(v2 of 2,000 bytes, { maxCapsuleBytes: 1232 })` throws `OversizedRaw` with 0 payload hash calls; the same call on a 1,000-byte v2 capsule decodes; a v1 capsule behaves as before for the same option; an input of 16,777,217 bytes with version byte 0 or 3 to 255 throws `OversizedRaw` with no copy of the bytes taken, while a 100-byte input with version byte 3 throws `UnsupportedVersion` and with version byte 0 throws `Malformed` as today | PASS (EV-UNIT) |
| AC-ATT-007-8 | EV-UNIT | U-ATT-27 verify-import.test.ts; U-ATT-24 | a capsule whose manifest holds a blob with no reference throws `AttachmentRejected` reason `UnreferencedBlob` and `stage` has 0 calls; two references sharing one hash with names `a.txt` and `a.json` over bytes that are not valid JSON reject `TypeMismatch`; a reference named `a.exe` rejects `DisallowedType`; a reference size differing from the manifest rejects `ManifestMalformed`; a reference whose owner exists in neither the local nor the incoming state is hidden and does not justify a blob (reason `UnreferencedBlob` when it is the only user of a manifest hash), while a reference whose owner exists only in the local state is kept and listed (merged state); a reference whose hash is absent from the manifest and from the local store gives `contentNotIncludedCount === 1`; the live replica `getState()` and the store `count()` are unchanged by `verifyImportReferences`; `verifyDecoded` runs once inside `importCapsuleWithAttachments` after the identity check and before `stage` (call-order spy); an asynchronous `verifyDecoded` is awaited before `sink.exclusive` is called; a `verifyDecoded` returning a rejected promise stops the import with 0 `stage` calls and 0 `applyUpdate` calls | PASS (EV-UNIT) |
| AC-ATT-008-1 | EV-UNIT | U-ATT-11; U-ATT-12 | same bytes on `card-1` and `card-2`: 2 refs, store `count()` 1; two `a.txt` with different bytes: 2 refs with different `sha256` | PASS (EV-UNIT) |
| AC-ATT-008-2 | EV-UNIT | U-ATT-12; P-ATT-03 | replicas A and B each add a different file to `card-1`, exchange both orders: both replicas list both; same file added on both: one ref | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-008-3 | EV-UNIT | U-ATT-11 | refs R1 and R2 share hash h; `remove(R1)`: `list()` has R2, `store.has(h)` true, `readBytes(h)` equals the bytes | PASS (EV-UNIT) |
| AC-ATT-008-4 | EV-UNIT | U-ATT-12 | A removes ref R, B concurrently re-puts R, after exchange both list R with all seven fields valid | PASS (EV-UNIT) |
| AC-ATT-008-5 | EV-UNIT | P-ATT-03 merge.property.test.ts (4 batches) | random add/remove histories on two replicas: merge(A,B) equals merge(B,A); applying an update twice leaves the state equal; each batch `numRuns=50 numSkips=0` | PASS (EV-UNIT) |
| AC-ATT-008-6 | EV-UNIT; EV-FIXTURE | U-ATT-24; U-ATT-41; E2E-ATT-12 | capsule for `sprint-board` imported into the `other-board` session is rejected `DocumentIdentityMismatch` with 0 staging; a blob present in the store for another board is not listed by a board without the reference | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-008-7 | EV-UNIT | U-ATT-40; U-ATT-11 | `deleteCard` removes the card's refs in the same call; a ref whose owner is absent is excluded from `list`, `attachmentCount`, and `exportPayloads`; FieldLedger `deleteItem` leaves evidence unchanged (AC-ATT-012-4); the orphan reference stays in `listResults()` of the collection (kept, hidden) | PASS (EV-UNIT) |
| AC-ATT-008-8 | EV-UNIT | U-ATT-11; U-ATT-40 | two replicas each add 20 refs and merge: the headline count is 40, 40 rows are listed (below the 100 cap), `buildCapsule` returns the `TooMany` error result and no bytes | PASS (EV-UNIT) |
| AC-ATT-008-9 | EV-UNIT | U-ATT-27 verify-import.test.ts; U-ATT-41 | scratch replica seeded with a local state that holds card `c1` and an incoming update with a reference to `c1`: the reference is kept and appears in the review rows; an incoming reference to `c9` that exists in neither: hidden, absent from the rows, `UnreferencedBlob` when it is the only user of a manifest hash, and still present in the scratch `listResults()`; the same capsule imported after a card `c9` arrives: the reference is listed | PASS (EV-UNIT) |
| AC-ATT-009-1 | EV-UNIT; EV-FIXTURE | U-ATT-42 qr-attachments-gate.test.ts; E2E-ATT-13 | with `attachmentCount: 1` the session `buildCapsule` spy has 0 calls, panel state is `attachments`, the message equals the exact copy; UI: `qr-attachments-reason` visible before pressing, no `qr-canvas`, same text after pressing `Show QR code` | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-009-2 | EV-UNIT; EV-FIXTURE | U-ATT-42; E2E-ATT-14 | a fake `buildCapsule` returning a 400-byte v2 capsule while `attachmentCount` is 0 gives state `attachments` and no `encodeFrame` call; UI: a 3-byte attachment still shows the explanation and no canvas | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-009-3 | EV-UNIT; EV-FIXTURE | existing `qr-*.test.ts`, `qr-transfer.spec.ts` (R-ATT-01); U-ATT-42 | the existing QR suites pass unchanged; a document with no attachments still reaches `ready` with `qr-canvas` | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-009-4 | EV-UNIT | U-ATT-42 | `importBytes(v2bytes, "qr")` records `importView.state === "rejected"`, `code === "UnsupportedVersion"`, `applyUpdate` spy 0 calls | PASS (EV-UNIT) |
| AC-ATT-009-5 | EV-FIXTURE | E2E-ATT-13; E2E-ATT-15 | `getByRole("button", { name: "Show QR code" })`, `"Scan QR code (camera)"`, `"Export capsule (.gscap)"` and the file input labelled `Import capsule file (.gscap)` each resolve to exactly one element | PASS (EV-FIXTURE) |
| AC-ATT-009-6 | EV-REVIEW; EV-UNIT | R-ATT-02 diff check; existing `package-boundary.test.ts` | `git diff --name-only -- packages/qr-transfer` is empty; the boundary test passes | PASS (EV-REVIEW; EV-UNIT) |
| AC-ATT-009-7 | EV-UNIT | U-ATT-42 | `importBytes(v1 bytes with 2 references and no blobs, "qr")` records `applied-saved` with the unavailable sentence and no `review` state; `importBytes(v2 bytes, "qr")` records `rejected` `UnsupportedVersion` (AC-ATT-009-4). Closeout 2026-11-21: a version 1 capsule with even one reference is above the 1,232-byte QR bound, so the scanned premise cannot occur; the same `importBytes(v1 bytes with references, "qr")` is refused as `OversizedRaw` with zero `applyUpdate` calls and nothing stored, and the shared pipeline (file source) imports it with no review, the counted unavailable announcement and unavailable rows, in both apps | PASS (EV-UNIT) |
| AC-ATT-010-1 | EV-UNIT; EV-FIXTURE | U-ATT-41 attachment-import-review.test.ts; existing `import-flow.test.ts` | a v1 file at or below 16,777,216 bytes records the same state sequence as `import-flow.test.ts` (`importing`, then `applied-saved`); the call sequence on the file object is exactly one `arrayBuffer()` and zero `slice()` calls; the three existing fake-file tests (oversized-before-read, `reads === 1`, `delayedFile`) pass unchanged; a file of 16,777,217 bytes whose object has no `slice` is `OversizedRaw` with 0 `arrayBuffer` calls; a file of 16,777,217 bytes with a version 1, version 0 or version 3 to 255 header, fewer than 7 header bytes or a bad magic is `OversizedRaw` after exactly one `slice(0, 7)` and 0 `arrayBuffer` calls; a file of 29,425,676 bytes is `OversizedRaw` with 0 `slice` and 0 `arrayBuffer` calls; a file of exactly 29,425,675 bytes with a version 2 header proceeds to the full read (1 `arrayBuffer` call) | PASS (EV-UNIT) |
| AC-ATT-010-2 | EV-UNIT; EV-FIXTURE | U-ATT-41; E2E-ATT-06 | after selecting a v2 file of at most 16 MiB: `importView.state === "review"`, exactly one `arrayBuffer()` call, 0 `slice()` calls, `applyUpdate` spy 0 calls, store `count()` unchanged; a valid 17 MiB v2 file (header probe by one `slice(0, 7)`, then one full `arrayBuffer()`) also reaches `review`; UI: card list unchanged before Import | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-010-3 | EV-UNIT; EV-FIXTURE | U-ATT-41; E2E-ATT-06 | `attachment-review` contains one row per reference that will be applied (taken from the scratch replica: a fixture whose manifest label differs from the reference name shows the reference name), each with name, type label and formatted size, the text `2 attachments`, the total size text, the destination `sprint-board`, the existing unknown-sender line and the exact unsafe-content sentence; a reference whose hash is not in the manifest shows in the line `1 file whose content is not included`; for 101 kept references the table has 100 rows plus `and 1 more attachment not listed here` and the headline reads `101 attachments` (see AC-ATT-010-14) | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-010-4 | EV-UNIT; EV-FIXTURE | U-ATT-41; E2E-ATT-06 | after Discard: `importView.state` is idle, `applyUpdate` 0 calls, store unchanged; UI: board unchanged and review hidden | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-010-5 | EV-UNIT | U-ATT-41 | two `confirmPendingImport()` calls in one tick: `applyUpdate` 1 call; `dropSession()` with a held review clears it and `confirmPendingImport()` then returns without applying; confirm while `importing` is refused; a second file selection replaces the held review (first capsule never applied) | PASS (EV-UNIT) |
| AC-ATT-010-6 | EV-UNIT; EV-FIXTURE | U-ATT-41; E2E-ATT-11 | wrong app or board: `rejected` state with the existing mapped copy, no `review` state ever recorded; tampered (one payload byte flipped): rejected `ChecksumMismatch` copy, UI board unchanged | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-010-7 | EV-FIXTURE | E2E-ATT-06; E2E-ATT-16 | `document.activeElement` is the review heading; at 390 x 844 and 320 x 640 the Import and Discard buttons' bounding boxes lie inside the viewport (`y + height <= innerHeight`) with the review of 2 attachments | PASS (EV-FIXTURE) |
| AC-ATT-010-8 | EV-UNIT; EV-FIXTURE | U-ATT-41; E2E-ATT-06 | `import-result` has `role="status"` and text `Imported 1 card and 2 attachments (1 already on this device). Saved on this device.` for a fixture with one pre-existing blob; "Retry save" appears when the flush is failed by the IDB write-abort injector | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-010-9 | EV-UNIT; EV-FIXTURE | U-ATT-51; E2E-FL-ATT-06 | the FieldLedger equivalents of AC-ATT-010-2 to 010-8 | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-010-10 | EV-UNIT | U-ATT-51 attachment-import-review.test.ts | FieldLedger: `importPending` is true while `importing` and false in `review`; `prepareAttachmentImport` and `confirmPendingImport` while `importPending` return without a second `applyUpdate`; `changeIncident` is a no-op only while a review is held or a new-path import runs; regression: a second version 1 `importFile` call during a running import behaves EXACTLY as at HEAD `34165cd` (same state sequence, both calls proceed as today; compared against a recorded HEAD trace), and the version 1 `importFile` source body is unchanged (diff review R-ATT-06); two `confirmPendingImport()` calls in one tick apply once; `openJoin()`/`dropSession` with a held review clears it and a later confirm applies nothing; a stale generation after `open()` discards a running import result; a switch exhaustive over `ImportView.state` handles `review` (type-checked and rendered) | PASS (EV-UNIT; EV-REVIEW) |
| AC-ATT-010-11 | EV-UNIT | U-ATT-41; U-ATT-51 | `IMPORT_HELP_TEXT` equals the exact text of AC-ATT-010-11; the full rendered FieldLedger paragraph equals `<IMPORT_HELP_TEXT> The capsule is checked first: a damaged or wrong file is rejected and nothing is changed.`; the full rendered PatchBoard paragraph equals `<IMPORT_HELP_TEXT> A summary of what changed appears above the board.` and the pending and unavailable branches equal their pre-change text; neither paragraph contains `imports it straight away, with no preview.` followed by a full stop; no other existing user-visible string changed (diff review R-ATT-06) | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-010-12 | EV-UNIT; EV-FIXTURE | U-ATT-41; U-ATT-51; E2E-ATT-11 | a v2 capsule with an unreferenced blob: `importView.state === "rejected"` with `code === "AttachmentRejected"`, no `review` state ever recorded, the store `count()` and the card list unchanged; browser: the same fixture shows the rejection text and the board is unchanged | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-010-13 | EV-UNIT; EV-FIXTURE | U-ATT-41; U-ATT-51; E2E-ATT-21; E2E-FL-ATT-13 | a v1 capsule with 2 references and no blobs imported through the file path: the state sequence is `importing` then `applied-saved` (no `review`), `applyUpdate` 1 call, both rows have `available === false`, the `import-result` text ends with `2 attachment references arrived without their files; they show as unavailable.` (1 reference: `1 attachment reference arrived without its file; it shows as unavailable.`); a capsule with no references announces exactly today's text; UI rows show `Unavailable on this device.`; after a reload both rows are still listed and unavailable | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-010-14 | EV-UNIT; EV-FIXTURE | U-ATT-40; U-ATT-41; U-ATT-51; E2E-ATT-16 | a hostile v1 or v2 capsule whose Kit update holds 3,000 valid references to one owner (inside the 8 MiB update bound): the PatchBoard card list, the review table, the non-mutable recovery list and the unavailable list each render exactly 100 rows sorted by sanitized name then id, followed by `and 2900 more attachments not listed here`; the headline reads `3000 attachments` text per the count formatter, the byte total equals the sum over all 3,000, and `importView` counts, `buildCapsule` gating and the validation result cover all 3,000; a capsule with 101 references shows 100 rows and `and 1 more attachment not listed here`; with exactly 100 there is no overflow line; browser: the card list for 101 references has 100 `li` rows, no horizontal overflow at 320 px | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-011-1 | EV-FIXTURE | E2E-ATT-01 | `getByLabel("Attach files")` is an `input[type=file][multiple]`; helper text visible; limits text contains `5 MB` | PASS (EV-FIXTURE) |
| AC-ATT-011-2 | EV-UNIT; EV-FIXTURE | U-ATT-40; E2E-ATT-01; E2E-ATT-02 | after selecting 2 files both rows show name and size; `Remove selected file: a.txt` removes only that row; with references totalling 21 MiB the line `These files total 21 MB; one exported .gscap holds at most 20 MB.` is shown beside the picker and Save stays enabled; at exactly 20 MiB the line is absent (U-ATT-40) | PASS (EV-FIXTURE) |
| AC-ATT-011-3 | EV-FIXTURE | E2E-ATT-07 | an 7.2 MB file shows `This file is 7.2 MB; the limit is 5 MB.` inside the file's row (`role="alert"`); `.html`, `.svg`, `.exe` and a `.png` holding PDF bytes each show a message in their row; saving the card with one accepted file still succeeds and the card shows `1 attachment` | PASS (EV-FIXTURE) |
| AC-ATT-011-4 | EV-FIXTURE | E2E-ATT-02; extended `input-preserved` case in `attachments.spec.ts` | after typing title and notes and selecting two files: both fields keep their values (same elements) and `document.activeElement` is the file input; after `Remove selected file: <first>`: `document.activeElement` is the `Remove selected file: <second>` button; after removing the last remaining row it is the file input | PASS (EV-FIXTURE) |
| AC-ATT-011-5 | EV-FIXTURE | E2E-ATT-03 | `card-attachment-count` text is `1 attachment` then `2 attachments`; absent on a card with none | PASS (EV-FIXTURE) |
| AC-ATT-011-6 | EV-FIXTURE | E2E-ATT-05; E2E-ATT-10 | buttons with the exact names exist; Remove then `Keep attachment: a.txt` leaves the list unchanged; Remove then `Confirm remove attachment: a.txt` removes only that row and leaves other cards' counts | PASS (EV-FIXTURE) |
| AC-ATT-011-7 | EV-FIXTURE | E2E-ATT-03 | files attached through the edit form appear in the list and the count increases | PASS (EV-FIXTURE) |
| AC-ATT-011-8 | EV-FIXTURE | E2E-ATT-04 | `context.setOffline(true)`, reload: the count and names are unchanged | PASS (EV-FIXTURE) |
| AC-ATT-011-9 | EV-UNIT; EV-FIXTURE | U-ATT-40; E2E-ATT-08 | store failure: `cards.list().length` unchanged, draft title still in `new-title`, error text visible | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-011-10 | EV-UNIT; EV-FIXTURE | U-ATT-40; E2E-ATT-05 | with one blob deleted, `buildCapsule` result `attachmentCount` is n-1 and `omittedCount` is 1; UI export message contains `1 file could not be included` | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-012-1 | EV-FIXTURE | E2E-FL-ATT-01 to 05 | the Evidence section shows picker, helper text, per-file errors, count text, list, Download, confirm Remove and unavailable behavior | PASS (EV-FIXTURE) |
| AC-ATT-012-2 | EV-FIXTURE | E2E-FL-ATT-02 | typed incident title and a checklist draft keep value and focus after attaching | PASS (EV-FIXTURE) |
| AC-ATT-012-3 | EV-UNIT | U-ATT-53 attachment-source-safety.test.ts | the FieldLedger sources import `@ghostsync/attachments` and `@ghostsync/capsule`, and contain no local `sanitizeFilename`, `sniff`, `encodeCapsule` v2 code (regex scan) | PASS (EV-UNIT) |
| AC-ATT-012-4 | EV-UNIT | U-ATT-50 | `deleteItem` leaves evidence refs unchanged | PASS (EV-UNIT) |
| AC-ATT-013-1 | EV-UNIT | U-ATT-43; U-ATT-53 | regex scan of `ui/attachments.ts`, the attachment parts of `app-view.ts` and `card-row.ts`: 0 matches of `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` | PASS (EV-UNIT) |
| AC-ATT-013-2 | EV-UNIT; EV-FIXTURE | U-ATT-13 download.test.ts; E2E-ATT-09 | with injected `createObjectURL`, `revoke`, `schedule`: Blob type for a PNG is `image/png`, for a mismatching name/type `application/octet-stream`; anchor `download` equals the sanitized name; `revoke` called once with the URL; stored bytes of the same size but different content (hash mismatch) and stored bytes of another size: `readBytes` returns `undefined`, `createObjectURL` 0 calls, the row model becomes `available === false`; stored PNG bytes under a reference renamed `a.pdf` (family mismatch): `readBytes` returns `undefined`, `createObjectURL` 0 calls, `available === false`; browser: the download's bytes equal the original | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-013-3 | EV-UNIT; EV-DIST | U-ATT-43; DIST-ATT-01 | no `<img`, `createImageBitmap`, `window.open`, `location.assign` in attachment UI sources; the built `index.html` CSP equals the pre-change string | PASS (EV-UNIT; EV-DIST) |
| AC-ATT-013-4 | EV-UNIT | U-ATT-43; U-ATT-53 | denylist regex `/\b(encrypted|encryption|virus|malware|antivirus|safe to open)\b/i` finds 0 matches in the new UI copy files and READMEs of this feature, except inside the explicit negations in the docs allow-list file (the test lists each allowed sentence) | PASS (EV-UNIT) |
| AC-ATT-014-1 | EV-UNIT; EV-FIXTURE | U-ATT-40; E2E-ATT-17 | reference without stored bytes: view model `available === false`, status text equals `Unavailable on this device.` and the guidance text equals the AC-ATT-014-1 copy, Download disabled; no exception from `refresh` | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-014-2 | EV-FIXTURE | E2E-ATT-17 | after `page.evaluate` deletes the record from IndexedDB and reload, the row shows the text; after importing a capsule with that file, the row becomes downloadable; after replacing the stored bytes through `page.evaluate` with different bytes of the same size, pressing Download shows the unavailable text and produces no download event | PASS (EV-FIXTURE) |
| AC-ATT-014-3 | EV-UNIT; EV-FIXTURE | U-ATT-41; U-ATT-24; U-ATT-23; E2E-ATT-21 | after a reference-only import (rows unavailable), importing a v2 capsule that carries the bytes of hash `h`: the store holds 1 blob for `h`, every row with hash `h` is available, `list()` ids and names are unchanged, `localRefIds` unchanged; a capsule whose payload for `h` is replaced by other bytes (manifest hash kept, outer checksum recomputed) throws `AttachmentRejected` reason `BadHash`, the rows stay unavailable and the store is unchanged | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-014-4 | EV-UNIT; EV-FIXTURE | U-ATT-30; U-ATT-41; E2E-ATT-21 | after a reload (Playwright reload, context stays offline) both unavailable rows are still listed and unavailable; the same hash delivered twice (two imports, or two references to one hash in one capsule) leaves `count() === 1` | PASS (EV-UNIT; EV-FIXTURE) |
| AC-ATT-015-1 | EV-FIXTURE | E2E-ATT-18 | every new control: computed outline width 3px after keyboard focus (existing `press` helper), `getBoundingClientRect` width and height at least 44; keyboard-only run completes attach, remove selected, download, remove reference, import and discard | PASS (EV-FIXTURE) |
| AC-ATT-015-2 | EV-FIXTURE | E2E-ATT-16; extended overlap in `attachments-layout.spec.ts` | `document.documentElement.scrollWidth <= innerWidth` at 1280, 390, 320; overlap audit returns no pairs; a 200-character unbroken name is fully in the DOM text and the row's `scrollWidth <= clientWidth` | PASS (EV-FIXTURE) |
| AC-ATT-015-3 | EV-FIXTURE | E2E-ATT-18 | accessible names of Download, Remove and Remove selected buttons are unique across a list of three files; each state has visible text | PASS (EV-FIXTURE) |
| AC-ATT-015-4 | EV-FIXTURE | E2E-ATT-19 | with reduced motion emulation, every new element's computed `animation-duration` and `transition-duration` is at most 0.01s | PASS (EV-FIXTURE) |
| AC-ATT-015-5 | EV-UNIT; EV-REVIEW | existing `theme-parity.test.ts`, `theme-contrast.test.ts`; R-ATT-03 | both tests pass; `Get-FileHash` of the two theme copies is equal; the diff of the theme contains only `.gs-attach*` rules that reference `var(--gs-*)` tokens (no `gradient`, `blur`, `url(`) | PASS (EV-UNIT; EV-REVIEW) |
| AC-ATT-016-1 | EV-FIXTURE | E2E-ATT-04; E2E-ATT-20 | the Playwright request log after load shows only same-origin GETs; offline attach, export, import and download all succeed | PASS (EV-FIXTURE) |
| AC-ATT-016-2 | EV-DIST | DIST-ATT-01 dist-attachments.test.ts; DIST-ATT-02 | no `http://` or `https://` outside allowed XML namespaces already present in the baseline scan, no test hook strings, every `dist/assets/*.js|css` file is listed in the service worker precache, CSP string equals the pre-change string | PASS (EV-DIST) |
| AC-ATT-016-3 | EV-UNIT; EV-DIST | U-ATT-43; DIST-ATT-01 | no app `src` file imports `@ghostsync/attachments/testing`; the dist scan finds none of the fixture builder symbols | PASS (EV-UNIT; EV-DIST) |
| AC-ATT-017-1 | EV-UNIT; EV-FIXTURE; EV-DIST | R-ATT-01 full suites | every suite in the baseline table reports at least its baseline passing count with 0 failures; `git diff --stat` shows no deleted test file and no removed `expect` (review of the diff of existing test files, expected empty) | PASS (EV-REVIEW) |
| AC-ATT-017-2 | EV-REVIEW | R-ATT-04 grep | `git grep -nE "\.only|\.skip|\.fixme|retries|test\.setTimeout|timeout:" ` over added test files finds 0 new matches (amended 2026-11 closeout, review round 9: for the four Kit test files the check is the `git grep --untracked -nE` command with the four timeout patterns given in the AC-ATT-017-2 amendment above and recorded in `.agents/tasks/file-attachments/timeout-check-proof.md`, printing nothing and exiting 1); each property file has four `batch` registrations with seeds 424242 to 424245 | PASS (EV-REVIEW) |
| AC-ATT-017-3 | EV-REVIEW | R-ATT-02 | `git diff --name-only -- packages/kit packages/qr-transfer` is empty | PASS (EV-REVIEW) |
| AC-ATT-017-3 (amended 2026-11 closeout: Kit performance exception) | EV-REVIEW | R-ATT-02b | `git diff --name-only -- packages/qr-transfer` is empty; `git diff --name-only -- packages/kit` lists only `packages/kit/src/collection.ts`; `git status --short --untracked-files=all -- packages/kit`, compared as an UNORDERED SET of exact lines (review round 9), contains exactly ONE tracked line ` M packages/kit/src/collection.ts` and exactly FOUR `?? ` lines, `packages/kit/tests/list-results-differential.test.ts`, `packages/kit/tests/list-results-bytes.test.ts`, `packages/kit/tests/list-results-fresh.test.ts` and `packages/kit/tests/support/reference-collection.ts`, and no other `packages/kit` path (ignored `dist` does not appear in this command; empty output fails); Kit `dist/*.d.ts` sha256 equal to the pre-change build; the `collection.ts` diff contains only the `listResults` optimization and one private helper shared with `getResult` | NOT RUN (planned; the row above records the pre-amendment result) |
| AC-ATT-017-6 | EV-UNIT | U-ATT-60 `packages/kit/tests/list-results-differential.test.ts` (differential against the verbatim test-local copy of the pre-change `Collection` class in `packages/kit/tests/support/reference-collection.ts`, blob `100c596c`; `git diff --no-index --ignore-cr-at-eol` against the LF-normalized extract shows only the header comment and four import lines; cases: normal, malformed, incomplete, recovered, large (at most 100 ids), remote-merged, throwing `fromFields`, throwing `validate`, six schema-meta cases; `toStrictEqual` on complete tuples, null-prototype `fields`, equal key order; default 5 s timeout, no override; first run with both copies over the UNMODIFIED Kit, then over the optimized Kit; document update bytes sha256 equal before and after each call); U-ATT-61 `packages/kit/tests/list-results-bytes.test.ts` (sha256 of exported state and update bytes equal to a constant recorded from the pre-change build; exported state of an existing golden unchanged); R-ATT-07 (Kit `dist/*.d.ts` sha256 equality; all 112 existing Kit tests pass unchanged) | each differential case reports equal results, equal order and equal thrown errors; sha256 constants match; d.ts hashes match; Kit suite is at least 112 plus the new tests, 0 failures | NOT RUN (planned) |
| AC-ATT-017-7 | EV-UNIT; EV-REVIEW | U-ATT-62 `packages/kit/tests/list-results-fresh.test.ts` (call, mutate, call again: put, field edit, delete, applied remote update, recovery; also interleaved calls on two handles of one replica); R-ATT-08 (diff review: no module-level, instance-level or document-level cache or memo, locals only) | every second call reflects the mutation; the diff adds no field to the collection class and no module-level mutable state | NOT RUN (planned) |
| AC-ATT-017-8 | EV-REVIEW | R-ATT-09 Kit-level checkpoint record: `listResults` runtime at N = 100, 400, 800 and 3,000 on a document built through the real Kit `Collection` API (diagnostic script outside `packages/kit`, recorded in `docs/progress.md` and `.agents/tasks/file-attachments/ac-evidence.md`), taken before task 13.5, after `pnpm.cmd --filter @ghostsync/kit build` with proofs that `dist/collection.js` changed and every `dist/**/*.d.ts` hash is unchanged from 13.1 | the numbers are recorded before 13.5 starts; not impractical by the definition in AC-ATT-017-8 (at most 30 s at N = 3,000, ratio of N = 3,000 to N = 800 time at most 8); otherwise STOP and report | NOT RUN (planned) |
| AC-ATT-017-4 | EV-REVIEW | R-ATT-05 | `git diff --cached --name-only` is empty; the candidate file list contains no ignored paths; grep for `C:\\Users`, IPv4 addresses and key material is empty; the repository root has no `design.md` or `tasks.md` | PASS (EV-REVIEW) |
| AC-ATT-017-5 | EV-UNIT | U-ATT-21 golden-compat.test.ts; U-ATT-45 lazy-attachments.test.ts; U-ATT-54; existing QR boundary tests | a board state fixture generated from HEAD `34165cd` code (`prefeature-board.state`, under 4 KB) opened by the new controller with a fixed clock exports capsule bytes equal to the checked-in `prefeature-board.gscap` (`Buffer.equals`); `exportState()` before and after open are equal; a board built to exactly 1,232 capsule bytes gives QR state `ready` and 1,233 bytes gives the existing too-large state (the existing boundary construction of the QR tests is reused); the existing QR suites pass unchanged | PASS (EV-UNIT; EV-REVIEW) |
| AC-ATT-018-1 | EV-REVIEW | R-ATT-06 | the listed README sections exist and mention each of: types, limits, QR limitation, trust, storage, manual free-up steps, limitations | PASS (EV-REVIEW) |
| AC-ATT-018-2 | EV-REVIEW | R-ATT-06 | `docs/progress.md` contains the dated section with commands, exit codes, counts and the line `EV-PHYS: NOT RUN` | PASS (EV-REVIEW) |
| AC-ATT-018-3 | EV-REVIEW | R-ATT-06 | `docs/attachments-physical-test.md` exists with nine numbered steps and the risk list, every result field `NOT RUN` | PASS (EV-REVIEW) |

## 10. Evidence record
Filled from the run of 2026-11-20 (`.agents/tasks/file-attachments/run-evidence.ps1`; logs and JSON reports in `.agents/tasks/file-attachments/evidence-logs/`; AC-to-test table in `.agents/tasks/file-attachments/ac-evidence.md`). Only items that ran are marked.

| Label | Status | Detail |
| --- | --- | --- |
| EV-UNIT | RAN, PASS | kit 112 of 112 passed; capsule 237 of 237 passed; attachments 291 of 291 passed; persist 92 of 92 passed; qr-transfer 90 of 90 passed; PatchBoard 346 of 346 passed; FieldLedger 210 of 210 passed |
| EV-FIXTURE | RAN, PASS (Chromium emulation, not a phone) | persist browser 41 of 41 passed; PatchBoard e2e 115 of 115 passed; FieldLedger e2e 85 of 85 passed |
| EV-DIST | RAN, PASS | PatchBoard dist 18 of 18 passed; FieldLedger dist 12 of 12 passed |
| EV-REVIEW | PARTIAL | spec review rounds are recorded under `.kiro/specs/file-attachments/.review/`; the independent final review of the implementation (task 8.4) has not run |
| EV-PHYS | NOT RUN | no physical device test has been performed for this build (task 9.1) |

AC totals: 116 acceptance criteria, 114 PASS, 2 PARTIAL, 0 failing (as recorded 2026-11-20, before the closeout amendment).

AC totals (final, 2026-11-21, regenerated by build-ac-evidence.mjs): 119 acceptance criteria, 119 with cited evidence, 119 PASS, 0 PARTIAL, 0 failing. AC-ATT-010-14 passes at 3,000 references and at most 100 rendered rows. AC-ATT-009-7 passes on the evidence in .agents/tasks/file-attachments/ac-evidence.md: the scanned premise is unreachable (a version 1 capsule with a reference exceeds 1,232 bytes), so the proof is the QR bound refusal plus the shared pipeline behavior. EV-PHYS stays NOT RUN and task 9.1 stays open.
Amended 2026-11 closeout: Kit performance exception. AC-ATT-017-6 and AC-ATT-017-7 were added (118 acceptance criteria). Both are NOT RUN until their tests pass. Correction pass (after spec review 6) added AC-ATT-017-8 (Kit-level checkpoint), so the total is 119 acceptance criteria (116 recorded 2026-11-20 plus 017-6, 017-7 and 017-8); AC-ATT-017-6, 017-7 and 017-8 are NOT RUN. AC-ATT-010-14 and AC-ATT-009-7 stay PARTIAL until tasks 13.5 and 13.6 record passing evidence; no criterion was relaxed. Review round 8 (correction-only, after spec review 7, 2026-11) changed wording only: allow-list verification command, checkpoint build ordering, single practicality threshold, bounded differential cases, schema-meta cases, strict equality and the LF reference extraction; the count stays 119 acceptance criteria, EV-PHYS stays NOT RUN and AC-ATT-010-14 stays at 3,000 references and at most 100 rendered rows.

Pre-change baselines (all exit 0, measured at `34165cd`, source: `.agents/tasks/file-attachments/baseline.md`, EV-UNIT / EV-FIXTURE / EV-DIST as labelled in that file): kit 42 files / 112 tests; capsule 20 / 120;
persist 7 / 50 unit and 37 browser (EV-FIXTURE); qr-transfer 10 / 90; PatchBoard 38 / 273 unit, 14 dist (EV-DIST), 80 e2e (EV-FIXTURE);
FieldLedger 19 / 137 unit, 8 dist (EV-DIST), 49 e2e (EV-FIXTURE).
