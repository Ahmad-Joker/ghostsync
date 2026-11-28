# Spec Review 3: file-attachments

Reviewer: independent design-review subagent. Scope: `requirements.md`, `design.md`, `tasks.md`, the task brief, the round 3 directive
(`.agents/tasks/file-attachments/spec-round3-directive.md`) and the repository at branch `feat/qr-transfer`, HEAD `34165cd`
(`git status --short`: only untracked `.agents/`, `.review-artifacts/` and `.kiro/specs/file-attachments/`).
This is a revision review: the findings of `spec-review-2.md` are re-checked first, then the revised text is reviewed fresh.
`spec-review-1.md` and `spec-review-2.md` were read only and not edited.

Verdict: **CHANGES_REQUESTED** (0 HIGH, 4 MEDIUM, 6 NIT).

## Status of findings from spec-review-2
| # | Finding | Status | Evidence |
| --- | --- | --- | --- |
| 1 | "Re-entrant" Web Lock | Closed (new finding 2 is a separate IndexedDB issue) | design 4.6 and 7 two-layer store; AC-ATT-005-7, 005-9, 005-10, 005-11; U-ATT-32. No "re-entrant" wording remains as a design claim (grep: none) |
| 2 | Eager collection open changes QR eligibility | Closed | design 6 lazy rule and D-ATT-18; AC-ATT-004-6, AC-ATT-017-5; U-ATT-45, U-ATT-54, E2E-ATT-22. Verified in `packages/kit/src/collection.ts` `open()`: the meta key is written only when absent, so opening with existing references writes nothing |
| 3 | Fail-open Office macro check | Closed | AC-ATT-001-4 (one OIL), 001-8 (four fail-closed reasons), 001-9 (macro parts); one set of numbers in requirements, design 5 and tasks 1.3 |
| 4 | Reference-only version 1 capsules | Closed | D-ATT-19, AC-ATT-010-13, 014-3, 014-4, 009-7; tests U-ATT-41, U-ATT-51, E2E-ATT-21, E2E-FL-ATT-13 |
| 5 | PDF boundary | Closed | 1,019 accepted, 1,020 rejected in AC-ATT-001-3, its row, design 5, tasks 1.3 |
| 6 | Download integrity | Closed | design 9, D-ATT-21, AC-ATT-013-2 row |
| 7 | Owner existence | Closed | design 4.7 step 2, D-ATT-20, AC-ATT-008-9 |
| 8 | Gate overwritten | Closed | `.agents/tasks/file-attachments/spec-gate-round2.json` exists |

## Findings

### 1. MEDIUM: `verifyDecoded` is declared synchronous but must run asynchronous work
Where: design 4.5 (`opts.verifyDecoded?(decoded): void`, "a synchronous hook"), 4.7 ("Steps (synchronous apart from `hasLocalBlob` ...)", step 4
calling `validateAttachmentBytes` per reference), section 5 (Office check inflates through `DecompressionStream`), AC-ATT-007-8.
Verified in the repo: `decodeCapsule`, `encodeCapsule` and `sha256Hex` are all `async` (`packages/capsule/src/decode.ts`, `encode.ts`, `checksum.ts`), because
SHA-256 is WebCrypto. The design's own `validateAttachmentBytes` hashes nothing but does inflate a deflated `[Content_Types].xml` through
`DecompressionStream`, which has no synchronous form. `verifyImportReferences` step 4 (validate each kept reference under its own name) therefore cannot be
synchronous, and a synchronous `verifyDecoded` cannot call it. Section 4.7 also says `verifyImportReferences` "re-decodes and re-verifies" (10.2 step 4) while its
declared input is already-decoded `blobs`. As written the confirm-time check, which is the tamper defence, has no implementable signature.
Fix: declare `verifyDecoded?(decoded: DecodedCapsuleV2): void | Promise<void>` and have `importCapsuleWithAttachments` `await` it after the identity check and
before `sink.exclusive`. Change 4.7 to "asynchronous; the caller reads `exportState()` and `hasMany` immediately before calling it and passes them in". Remove "re-decodes"
from 10.2 step 4 (it re-verifies the references against the decoded blobs; the capsule bytes are decoded once by `importCapsuleWithAttachments`). Add to U-ATT-24 an
observation that a `verifyDecoded` returning a rejected promise stops the import with zero `stage` calls and zero `applyUpdate` calls.

### 2. MEDIUM: `putManyLocked` replacing a corrupt record has no valid IndexedDB transaction shape
Where: design 7 (`putMany` "verifies each item ... BEFORE opening a transaction, writes all new keys in one `readwrite` transaction, skips keys that exist"), design 9
("`putManyLocked` treats a stored record whose size or hash fails verification as absent and overwrites it"), AC-ATT-005-3, U-ATT-30 and U-ATT-32.
To know whether an existing key is corrupt, the code must read the stored bytes and hash them with `crypto.subtle.digest`, which is asynchronous. An IndexedDB
transaction auto-commits when control returns to the event loop without a pending request, so reading a record, awaiting a digest and then writing in the same
`readwrite` transaction fails with `TransactionInactiveError`. The all-or-nothing claim ("an abort stores none of the batch") and the `reused`/`added` report
depend on a sequence the spec does not give.
Fix: specify three phases inside the exclusive section: (a) a `readonly` transaction that reads the records for the batch keys; (b) outside any transaction, hash each
existing record and classify keys as `absent`, `valid` (reused) or `corrupt`; (c) one `readwrite` transaction that `put`s every `absent` and `corrupt` key and nothing
else. State that the lock (not the transaction) is what makes (a) to (c) atomic against other writers, and that without Web Locks cross-tab writers can interleave
(L-4). Add to U-ATT-30 a case with a stored record of the right size and wrong content and a spy that the three phases run in that order, and a case in which phase (c)
aborts (store unchanged, including the corrupt record).

### 3. MEDIUM: Manifest `mime` rule is ambiguous and can reject a capsule the same app just exported
Where: design 4.2 (`mime`: "allow-listed canonical MIME strings, consistent with the extension of `name`"), 4.2 (manifest name is "the name of one of those
references"), 6 (concurrent merge note: a merged record can be `a.txt` with `text/markdown`), AC-ATT-004-3, AC-ATT-007-1 ("disallowed or mismatching MIME").
"Consistent with the extension" does not say exact or same family. The reference record allows same-family MIME by design, so a merged reference exists whose `mime`
differs from the canonical MIME of its name. The spec never says which value the encoder writes. If the exporter copies `ref.mime` and the decoder demands the exact
canonical MIME, that device cannot import its own export (`ManifestMalformed`/`TypeMismatch`). The opposite choice (same family) must be stated and tested.
Fix: write one rule. Recommended: the encoder always writes the canonical MIME of the manifest `name`'s extension (the allow-list table), never `ref.mime`; the decoder
requires exact equality with that canonical MIME. Add to AC-ATT-006-2 and AC-ATT-007-1 (and the U-ATT-20 and U-ATT-23 rows) an observation: a merged reference
`a.txt` with `mime: "text/markdown"` exports, decodes and imports on a second replica without error, and the manifest entry has `mime: "text/plain"`; a manifest entry
`name: "a.txt"`, `mime: "text/markdown"` is rejected `ManifestMalformed`.

### 4. MEDIUM: The replacement help text is ambiguous against the real existing strings
Where: AC-ATT-010-11 and design 10.2 ("both apps currently say `Choosing a file imports it straight away, with no preview.` ... The replacement, identical in both apps").
Verified: the existing strings are not that sentence alone. FieldLedger (`apps/fieldledger/src/ui/app-view.ts:458`): `Choosing a file imports it straight away, with no preview.
The capsule is checked first: a damaged or wrong file is rejected and nothing is changed.` PatchBoard (`apps/patchboard/src/ui/app-view.ts:546`) is one branch of a
ternary: `Choosing a file imports it straight away, with no preview. A summary of what changed appears above the board.` (the other branches are the pending/unavailable
messages). The spec says the sentence is replaced and that the result is identical in both apps, so it is unclear whether the second sentences are kept, dropped
or merged, and whether the ternary's other branches stay. The pinned unit test "the exact new sentence" cannot be written from the text.
Fix: state the full final text per app. For example: FieldLedger `<IMPORT_HELP_TEXT> The capsule is checked first: a damaged or wrong file is rejected and nothing is
changed.`; PatchBoard `<IMPORT_HELP_TEXT> A summary of what changed appears above the board.`, with the two pending/unavailable branches unchanged. Say that
`IMPORT_HELP_TEXT` is the shared first part only, and make the AC-ATT-010-11 row assert the full paragraph of each app. Re-state "the only existing user-visible
string edited" as "the first sentence of two existing help paragraphs".

### 5. NIT: Garbled acceptance text in AC-ATT-005-9
Where: AC-ATT-005-9 observation and the requirements row: "a fake `navigator.locks` that queues nested requests behind their holder that queues requests per name".
Fix: "a fake `navigator.locks` that queues requests per name (including a nested request, which waits behind its own holder) and counts calls".

### 6. NIT: `D-ATT-01`/`D-ATT-02` name two different things
Where: design 12 (dist tests `D-ATT-01`, `D-ATT-02`) and section 13 (decisions `D-ATT-1`, `D-ATT-2`).
Fix: rename the dist tests `DIST-ATT-01` and `DIST-ATT-02` in design, requirements and tasks.

### 7. NIT: tasks.md names only part of the ACs
Where: tasks.md. Mechanical check: of 115 AC ids, tasks.md spells out 10 in full (others appear as shorthand such as `001-8`, or only through test ids). The round 3
directive asks for every new AC in tasks.md.
Fix: add a short table at the end of tasks.md that maps each REQ group to its tasks, or list the full ids on tasks 1.3, 1.4, 2.4, 3.2, 5.3, 6.2 (005-7, 005-9, 005-10,
005-11, 008-9, 014-3, 014-4, 001-8, 001-9).

### 8. NIT: A hostile update can rename a local reference without a bytes-versus-extension check at download
Where: design 6 (`fromFields` checks name extension against `mime`, not against the stored bytes), design 9 (download re-sniffs the type).
An incoming update can overwrite `name` of an existing local reference (same id) with another extension of the same MIME family only, but the type label shown is derived
from the name. Bytes are never rendered, so the impact is a misleading label.
Fix: at download and in `readBytes`, compare the sniffed family of the stored bytes with the family of the sanitized name; on a mismatch treat the row as unavailable
(same path as a hash mismatch). Add one case to U-ATT-13.

### 9. NIT: Collection opening in a non-mutable session is not specified
Where: design 6 (lazy open at session open and after import). Verified in `packages/persist/src/session.ts` (`collection()` calls `#assertMutable()`), so the live
open throws when the session is in recovery or not mutable.
Fix: add one sentence: when the session is not mutable the probe result is still used for counts and lists from the scratch replica, the live collection is not opened
and no attachment write is offered. Add the case to U-ATT-40.

### 10. NIT: Local limits allow a board that can never be exported in full
Where: AC-ATT-002-2 (20 references of up to 5 MiB) against AC-ATT-002-3 (20 MiB export). A user can attach five 5 MiB files and learn about the export limit only when
exporting.
Fix: show a non-blocking line beside the picker when the sum of stored sizes of live references exceeds 20 MiB (`These files total N MB; one exported .gscap holds at most
20 MB.`) and add it to the AC-ATT-011-2 observation. Also say in the manifest rules that the decoder parses entries with a duplicate-key-rejecting reader, since
`JSON.parse` keeps the last of two equal keys inside a nested entry and the top-level scanner skips nested values.

## Verified Assumptions
- Branch `feat/qr-transfer`, HEAD `34165cd`; untracked only `.agents/`, `.review-artifacts/`, `.kiro/specs/file-attachments/` (`git status --short`, `git rev-parse --short HEAD`).
- Kit: `createReplica(documentId, seedBytes?)` (`packages/kit/src/types.ts:127`, `replica.ts:343`), `listResults()` (`collection.ts:331`), `open()` writes the meta key only
  when absent (`collection.ts` `open()`).
- Persist: `DB_VERSION = 1`, `idb.open(dbName, DB_VERSION)`, `onblocked`, `onversionchange` closes the connection (`idb.ts`); `PersistSession.collection()` asserts
  mutable and marks dirty on put/delete only (`session.ts`); `exportState()` exists on the session types.
- Capsule: `decodeCapsule`, `encodeCapsule`, `sha256Hex` are async; `importCapsuleIntoPersisted` decodes, checks identity, applies, then flushes (`import.ts`), as the design describes.
- PatchBoard: `QR_MAX_CAPSULE_BYTES` is passed as `maxCapsuleBytes` for QR import (`session-controller.ts:484`, `qr-controller.ts:223`); QR show path refuses above the limit (`qr-controller.ts:140`).
- Mechanical coverage: all 115 AC ids defined in requirements section 6 have a row in section 9 with a named test and an observation. Every test id used in section 9 is
  defined in design section 12 (the two shorthand forms `E2E-FL-ATT-02`, `-06`, `-13` are defined as `-02`, `-06`, `-13` in the FieldLedger list).
- No stale wording for "re-entrant", "eager" opening (only in rejection text) or the old PDF boundary. The only `1,024` mentions are the PDF window explanation and the KB definition.
- Arithmetic: `11 + 65,536 + 8,388,608 + 20,971,520 = 29,425,675`.
- Round 3 directive items 1 to 4 and NITs are present in the three files; the round-2 gate copy exists.

## Unverified / Wrong Assumptions
- Wrong: a synchronous `verifyDecoded` can run the Office and reference validation (finding 1).
- Wrong: an existing record can be read, hashed and replaced inside one IndexedDB transaction (finding 2).
- Unspecified: the manifest `mime` value the encoder writes for a merged same-family reference (finding 3).
- Wrong by omission: the existing help paragraphs consist of a single sentence (finding 4).
- Not run by design: every test in the spec is PLANNED; EV-PHYS stays NOT RUN.
