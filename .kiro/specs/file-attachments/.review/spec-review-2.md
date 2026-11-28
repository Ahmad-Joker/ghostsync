# Spec Review 2: file-attachments

Reviewer: independent design-review subagent. Scope: `requirements.md`, `design.md`, `tasks.md`, the task brief, and the repository at
branch `feat/qr-transfer`, HEAD `34165cd` (`git status --short`: only untracked `.agents/`, `.review-artifacts/` and this spec).
This is a revision review: the findings of `spec-review-1.md` are re-checked first, then the revised text is reviewed fresh.
`spec-review-1.md` was read only and not edited.

Verdict: **CHANGES_REQUESTED** (0 HIGH, 4 MEDIUM, 4 NIT).

## Status of findings from spec-review-1
| # | Finding | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Review shows manifest data, not applied references | Closed | design 4.7 `verifyImportReferences` on a scratch replica; AC-ATT-007-8, AC-ATT-010-3, AC-ATT-010-12 and U-ATT-27 |
| 2 | Re-attach rewrites a reference | Closed | design 6 `alreadyAttached`, section 8 corrected, AC-ATT-004-2 |
| 3 | Rollback can delete bytes a concurrent writer needs | Closed in intent, one gap remains (new finding 1) | design 4.6, D-ATT-16, AC-ATT-005-7 |
| 4 | DB version 2 rollout and downgrade | Closed | design 7, AC-ATT-005-8, L-12, `VersionMismatchError`; `idb.ts` has `DB_VERSION = 1` and `indexedDB.open(dbName, DB_VERSION)` as described |
| 5 | FieldLedger lacks guards | Closed | design 10.2 and AC-ATT-010-10. Verified in `apps/fieldledger/src/session/session-controller.ts`: no `importPending` or generation counter (only `busy`), `importFile` at line 312 |
| 6 | Existing help copy becomes false | Closed | AC-ATT-010-11, `IMPORT_HELP_TEXT` |
| 7 | Manifest order and `maxCapsuleBytes` | Closed | design 4.2 and 4.4 step 2, AC-ATT-007-7 |
| 8 | Checklist-item parenthetical | Closed | AC-ATT-008-7 no longer mentions items |
| 9 | Ambiguous focus observation | Closed | AC-ATT-011-4 names the exact element |
| 10 | Unmeasured growth bound | Closed | design 6 and AC-ATT-004-1 state a measured 1,500 bytes and a 2,048 ceiling |
| 11 | DOM lib in capsule | Closed | design 11 structural `platform.ts`, task 2.5b |
| 12 | Quota e2e mechanism | Closed | design 12 names `armAbort(page)` |

## Findings

### 1. MEDIUM: The "re-entrant" exclusive section cannot work with Web Locks as written
Where: design 4.6 and 7 ("`putMany` and `delete` run inside it (re-entrant for the import path, which already holds it)"), AC-ATT-005-7.
`navigator.locks.request(name, { mode: "exclusive" }, fn)` is not re-entrant. If `sink.stage` calls the public `putMany`, and `putMany`
requests `ghostsync-attachments:<dbName>` while the import already holds it, the request queues behind the holder and the import
deadlocks. JavaScript has no async context that lets the store know "this call is inside the holder", and the spec does not say how
re-entrancy is detected. As written, the central GC-safety mechanism has no implementable form.
Fix: state that the store has two layers. Public `putMany` and `delete` wrap an internal `putManyUnlocked` and `deleteUnlocked` in
`exclusive`. The `AttachmentSink` that the store hands to `importCapsuleWithAttachments` (`store.asSink()`) implements `stage` and `rollback`
through the unlocked functions, and `sink.exclusive` is the only place that takes the lock. Add to U-ATT-30 and AC-ATT-005-7 an
observation: with a fake `navigator.locks` that counts concurrent requests of the same name, one import (stage, apply, rollback) issues
exactly one `request` call and completes (no deadlock), and a public `putMany` issued during it resolves only after the import ends.

### 2. MEDIUM: Eagerly opening the attachment collection changes attachment-free exports and QR eligibility
Where: design 6 ("Opening the new collection writes its schema meta key if absent ... The controller opens it in the same synchronous block as the card
collection"), R-2; brief ("Attachment-free capsules must retain their existing QR eligibility rules").
Verified: `packages/kit/src/collection.ts` writes the schema meta key on open (the `metaKey(collection)` write near line 193). Opening the
`attachment` collection on every board therefore adds a meta key to the Kit state of every board, including boards with no attachments, after
the upgrade. Consequences the spec does not address: (a) the exported update of an attachment-free board grows, so a board near the 1,232-byte QR limit
that was QR-eligible before the upgrade can become ineligible (changed QR eligibility); (b) every existing board becomes dirty once and bumps
`data-save-sequence`; (c) older builds that import such a capsule receive a key they never opened (harmless but unneeded). R-2 mentions only (b), and
the stated fallback is conditional.
Fix: make lazy opening the rule, not the fallback. The controller opens the attachment collection (a) on the first `add`, and (b) at session
open or after an import only when the replica state already contains the attachment collection meta key (a cheap check supplied by the app
through a `hasAttachmentCollection` probe on the replica state, or by trying `listResults` on a read-only scratch replica). Until then
`attachmentCount` is 0 and nothing is written. Add AC-ATT-017-5 (MUST): the Kit state bytes of an attachment-free board are identical before and
after opening a board with the new build; and a test (U-ATT-40, U-ATT-50) that `exportState()` of an untouched board equals the pre-change
bytes and that the QR path for a board built at exactly 1,232 bytes remains `ready`.

### 3. MEDIUM: Oversized `[Content_Types].xml` is read "only when" small, with no stated outcome (fail-open macro check)
Where: requirements AC-ATT-001-4; design 5 (OOXML reader); the traceability row for AC-ATT-001-4.
The text says a `[Content_Types].xml` is read "only when its compressed size is at most 64 KiB and inflated to at most 256 KiB" and checked for
`macroEnabled`. It does not say what happens when the entry is larger. The traceability row tests only "inflated over 256 KiB rejected". A file
whose content types entry is over 64 KiB compressed is neither inspected nor rejected under the text, which lets a macro-enabled document pass the
macro check (the only other defence is the entry-name check for `vbaProject.bin`).
Fix: write the rule: a `[Content_Types].xml` that is missing, has compressed size over 64 KiB, inflates over 256 KiB, uses a compression method
other than stored (0) or deflate (8), or fails to inflate is rejected with `TypeMismatch` (fail closed). Add the compressed-over-64-KiB case, the unsupported-method
case and the corrupt-deflate case to the AC-ATT-001-4 observation in U-ATT-04.

### 4. MEDIUM: A version 1 capsule that carries attachment references is not specified on the receive side
Where: design 4.3 ("A document that has references but whose blobs are all missing locally exports as a version 1 capsule"), 10.2 (path chosen only by the version byte),
L-8; AC-ATT-010-1, AC-ATT-009-3.
Such a capsule is version 1, so the import follows the unchanged immediate-apply path: no review, no sender-trust warning for the attachments, and for QR
no gate on the receiving side (`capsuleHasAttachments` looks only at the version byte). The brief says any capsule containing an attachment must be reviewed and must
not be a QR payload. The spec states the sender-side QR gate but never says what the receiver does with reference-only capsules, whether the result message counts the new
references, or whether a scanned reference-only v1 QR frame is accepted. The behavior is therefore undefined, and no MUST maps to a test for it.
Fix: pick one and document it. Recommended: reference-only version 1 capsules keep the unchanged immediate import (they carry no bytes, and names are re-sanitized
by `fromFields`), the result announcement appends `N attachment references arrived without their files; they show as unavailable.` (computed from
the scratch replica after apply), and the QR import path is unchanged. Add AC-ATT-010-13 (MUST) with the observation in a new test in U-ATT-41 and U-ATT-51:
a v1 capsule with 2 references and no blobs imports without a review, the state is `applied-saved`, the announcement contains the sentence, the
rows are `Unavailable`. Add the decision to section 13 and to limitation L-8.

### 5. NIT: PDF header boundary disagrees between the AC and its observation
Where: AC-ATT-001-3 (`%PDF-` "within the first 1024 bytes") and its observation ("a PDF header at byte offset 1024 is accepted and at 1025 rejected").
Offset 1024 starts after the first 1,024 bytes. Choose one: "the five bytes `%PDF-` begin at an offset of at most 1,019" or "begin at an offset of at most 1,024", and make the observation match.

### 6. NIT: Download does not re-verify the stored bytes
Where: design 9 (Download) and AC-ATT-013-2. `get` checks only that the stored `size` equals `bytes.length`; a corrupted record of equal size is served under
the sanitized name. Add: download recomputes SHA-256 and treats a mismatch as unavailable (cost bounded by 5 MiB), with one case in U-ATT-13.

### 7. NIT: Review rows use only the incoming document to decide that an owner exists
Where: design 4.7 step 2 (`ownerExists` evaluated on the scratch replica that holds only the incoming update).
A reference whose owner exists only locally (not in the sender's state) is ignored in the review but becomes visible after the merge. Say so as a limitation, or
evaluate `ownerExists` against the merged state (local state plus incoming) in the scratch replica.

### 8. NIT: `spec-gate.json` is overwritten by each review
Where: process only. The review writes `.agents/tasks/file-attachments/spec-gate.json` again; the previous gate content is not kept. This is expected by the step
instructions and is noted for traceability.

## Verified Assumptions
- Branch `feat/qr-transfer`, HEAD `34165cd`, working tree: only untracked `.agents/`, `.review-artifacts/`, `.kiro/specs/file-attachments/` (`git status --short`, `git rev-parse`).
- `packages/capsule/src/format.ts`: `HEADER_LENGTH` 11, `COVERED_OFFSET` 7, 16 MiB and 8 MiB defaults, version 1 only, 0 is `Malformed`, others `UnsupportedVersion`.
- `token-scan.ts` records top-level members only and skips nested values, so nested manifest `sha256` keys do not affect the placeholder.
- `packages/persist/src/idb.ts`: `DB_VERSION = 1`, `indexedDB.open(dbName, DB_VERSION)`, `onupgradeneeded` creates `replicas`, `db.onversionchange` present.
- Kit: `listResults()` and `createReplica(documentId, seedBytes?)` exist; the collection `open` writes the schema meta key.
- PatchBoard controller: `generation`, `importPending` (line 535) and `importView.state === "importing"` exist. FieldLedger controller: only `busy`, no generation or `importPending`, `importFile` at line 312, as the design states.
- `importCapsuleIntoPersisted` lives in `packages/capsule/src/import.ts`; the design routes version 1 bytes to it unchanged.
- Baselines in tasks 0.2 match `.agents/tasks/file-attachments/baseline.md` (kit 112, capsule 120, persist 50, qr-transfer 90, PatchBoard 273); the golden directory exists under `.agents/tasks/file-attachments/golden`.
- Arithmetic: `11 + 65,536 + 8,388,608 + 20,971,520 = 29,425,675`.
- Every MUST in requirements section 6 has a row in section 9 with a named test and an observation, except the behavior gaps in findings 2 and 4 (no AC exists for them yet).
- No `AGENTS.md` exists; no historical review file was edited.

## Unverified / Wrong Assumptions
- Wrong: the exclusive section can be "re-entrant for the import path" with Web Locks (finding 1).
- Wrong by omission: opening the attachment collection on every board is neutral for attachment-free exports (finding 2).
- Unverified: that existing QR boundary e2e and unit fixtures stay at the same size once the schema meta key is added (finding 2); it is checkable only after the lazy-open rule is in place.
- Unspecified: fail-closed behavior of the OOXML content types read (finding 3); receive-side behavior for reference-only version 1 capsules (finding 4).
- Not run by design: every test in the spec is PLANNED, consistent with the pre-implementation state.
