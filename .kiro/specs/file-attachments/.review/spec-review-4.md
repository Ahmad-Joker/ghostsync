# Spec Review 4: file-attachments

Reviewer: independent design-review subagent. Scope: `requirements.md`, `design.md` (revision 4), `tasks.md`, the task brief and the repository at branch
`feat/qr-transfer`, HEAD `34165cd` (`git status --short`: only untracked `.agents/`, `.review-artifacts/`, `.kiro/specs/file-attachments/`).
This is a revision review: the round 3 findings (`spec-review-3.md`, read only) are re-checked first, then the revised text and the repository are reviewed.
No existing review file was edited.

Verdict: **CHANGES_REQUESTED** (1 HIGH, 2 MEDIUM, 2 NIT).

## Status of findings from spec-review-3
| # | Finding | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Synchronous `verifyDecoded` | Closed | design 4.5 (`void \| Promise<void>`, awaited before `sink.exclusive`), 4.7 (asynchronous, caller passes `exportState()` and `hasMany`), 10.2 step 4; U-ATT-24 rejected-promise case |
| 2 | `putManyLocked` transaction shape | Closed | design 7: phase (a) readonly, (b) hashing outside any transaction, (c) one readwrite; lock gives exclusivity; U-ATT-30 phase-order spy and abort case |
| 3 | Manifest `mime` rule | Closed | design 4.2: encoder writes the canonical MIME, decoder requires equality; U-ATT-20, U-ATT-23 cases |
| 4 | Help text ambiguity | Closed | design 10.2 gives the full final paragraph per app and keeps the PatchBoard ternary branches. Repository lines match (`apps/*/src/ui/app-view.ts`) |
| 5 to 10 | NITs | Closed | AC-ATT-005-9 reworded, `DIST-ATT-01/02`, tasks AC table, family re-sniff, non-mutable session, export-size line and duplicate-key reader are all present |

## Findings

### 1. HIGH: The v2 header peek contradicts the existing import code and breaks existing tests
Where: design 10.2 ("`importFile(file)` keeps its existing first step ..., then reads `file.slice(0, 7)` and calls `inspectCapsuleHeader`"), AC-ATT-010-1 (existing tests unchanged; "`slice(0,7)` spy was called once"), AC-ATT-010-2, D-ATT-9, D-ATT-14.
Verified in the repository:
- PatchBoard `session-controller.ts:424` and FieldLedger `session-controller.ts` (`importFile`) both run `if (file.size > DEFAULT_MAX_CAPSULE_BYTES) reject("OversizedRaw")` (16 MiB) BEFORE reading. The spec never says where the peek sits relative to this check. If the peek comes after it, every version 2 capsule above 16 MiB (the v2 bound is 29,425,675 bytes, and AC-ATT-002-3 allows 20 MiB of payload) is rejected as `OversizedRaw` before the review can open. If it comes before it, see the next point.
- Existing tests pass hand-made file objects with only `size` and `arrayBuffer`, for example `apps/patchboard/tests/import-flow.test.ts` lines 132 to 145 ("an oversized file is rejected before it is read", `size: DEFAULT_MAX_CAPSULE_BYTES + 1`), lines 148 to 160 ("only one import runs at a time", asserts `reads === 1`) and `delayedFile` at line 176. None has a `slice` method. A `file.slice(0, 7)` call on these objects throws `TypeError`, so these tests fail (or the import reports `TypeError`). This violates the brief and AC-ATT-010-1 ("existing tests pass UNCHANGED"). The AC-ATT-010-1 observation ("`slice(0,7)` spy was called once and `arrayBuffer` once") also pins an implementation that cannot coexist with those tests.
Fix: replace the peek with a rule that touches no existing call pattern:
1. If `file.size <= DEFAULT_MAX_CAPSULE_BYTES`: the existing code runs unchanged, reads the bytes with ONE `arrayBuffer()` call, and then calls `inspectCapsuleHeader(bytes.subarray(0, 7))`. Version 1 continues into the existing import body; version 2 continues into `prepareAttachmentImport` using the same already-read bytes (no second read, no `slice`).
2. If `DEFAULT_MAX_CAPSULE_BYTES < file.size <= ATTACHMENT_CAPSULE_MAX_BYTES`: only here call `file.slice(0, 7).arrayBuffer()` when `typeof file.slice === "function"`, inspect the header, and for version 2 continue into `prepareAttachmentImport`; any other result (including a file object without `slice`) is `OversizedRaw` exactly as today.
3. If `file.size > ATTACHMENT_CAPSULE_MAX_BYTES`: `OversizedRaw`, no read.
Rewrite AC-ATT-010-1's observation to: "for a version 1 file the call sequence on the file object is exactly one `arrayBuffer()` and no `slice`; the three existing tests above pass unchanged". Add to AC-ATT-010-2 and U-ATT-41 a case "version 2 capsule of 17 MiB is accepted into review" and "size 16 MiB + 1 with a file object lacking `slice` is `OversizedRaw` without any read".

### 2. MEDIUM: FieldLedger guard additions change the version 1 path, and the spec leaves the choice to a test result
Where: design 10.2 "Controller changes" (b): "refusal of `importFile`, `confirmPendingImport` and `changeIncident` while `importPending` ... if any existing FieldLedger test fails because of them, the refusals for the version 1 path are removed"; AC-ATT-010-10, AC-ATT-010-1.
Verified: FieldLedger `importFile` has no `importPending` refusal today (the guard is `busy` only for create/join paths). Adding a refusal to `importFile` changes the version 1 path, which AC-ATT-010-1 and D-ATT-9 forbid ("exact current behavior and state sequence"). The spec states a conditional ("if a test fails, remove") instead of a decision, so two implementers produce two behaviors.
Fix: decide now. Apply `importPending` refusal only to the new methods (`prepareAttachmentImport` entry from `importFile` when the file is version 2, `confirmPendingImport`, `discardPendingImport`) and to `changeIncident` only while a `review` is held or an import is in the new path. Leave the version 1 `importFile` body untouched, including its lack of a second-call refusal. Keep the generation counter (stale results discarded) for the new path only. State this in AC-ATT-010-10 and add one unit observation: a second call of version 1 `importFile` during an import behaves as today.

### 3. MEDIUM: Reference lists and the review table are unbounded for attacker-controlled input
Where: design 8 ("Merged document with more than 20 references: merged and shown in full"), D-ATT-13, design 4.7 step 5 (one review row per kept new reference), AC-ATT-008-8, AC-ATT-010-3.
The Kit update inside a capsule may be up to 8 MiB (`DEFAULT_MAX_UPDATE_BYTES`). At about 1,500 bytes per reference record (the spec's own measurement), one hostile version 1 or version 2 capsule can carry several thousand valid references to one owner. The version 2 manifest limits (20 blobs) do not bound references, because many references may share one hash. The review and the card or incident list then render thousands of rows from untrusted data, which freezes a phone and defeats the point of a review before applying. Parsing is bounded, rendering is not.
Fix: add a rendering cap, for example `MAX_RENDERED_REFERENCES = 100` per list and per review. The review shows the first 100 rows (sorted by sanitized name, then id) and a line `and N more attachments not listed here` (the counts and totals still cover all). The card and incident lists show the first 100 with the same line and the count text still reports the real number. Add the constant to section 6, one AC (`AC-ATT-010-14`: a capsule with 101 kept references renders 100 rows and the overflow line, headline count 101), and a row in the test table (U-ATT-41, U-ATT-51, U-ATT-40).

### 4. NIT: Size bound for other version bytes in `decodeAnyCapsule` is unspecified
Where: design 4.4 step 2. It defines the maximum for version 1 and version 2 only. Today `decodeCapsule` checks the raw size first for any version byte (a 20 MiB file with version 3 is `OversizedRaw`). The new step reads the version byte before choosing a maximum.
Fix: add: "for any version byte other than 2, the maximum is the version 1 maximum, so a version 0 or 3 to 255 input above it is `OversizedRaw` as today."

### 5. NIT: Review test counts a spy that the finding 1 fix makes obsolete
Where: AC-ATT-010-1 row and the "Key mechanisms" paragraph of design 12 ("before read proofs use a file-like with an `arrayBuffer` spy"). After the fix of finding 1 the version 1 sequence has no `slice` call. Update the AC row and keep the existing `arrayBuffer` spy form so the existing `import-flow.test.ts` fakes remain valid inputs for the new tests as well.

## Verified Assumptions
- Branch, HEAD and git status as stated in the design (`feat/qr-transfer`, `34165cd`, only untracked files).
- Capsule v1 layout, `HEADER_LENGTH` 11, `COVERED_OFFSET` 7, `DEFAULT_MAX_CAPSULE_BYTES` 16 MiB, `DEFAULT_MAX_UPDATE_BYTES` 8 MiB, `readHeader` accepts version 1 only and maps 2..255 to `UnsupportedVersion` and 0 to `Malformed` (`packages/capsule/src/format.ts`). A version 2 capsule therefore fails cleanly in older readers.
- `decodeCapsule`, `sha256Hex` and the import functions are asynchronous; `importCapsuleIntoPersisted` decodes, checks identity, applies, then flushes and reports a flush failure as `persisted: false` (`packages/capsule/src/import.ts`).
- Persist: `DB_VERSION = 1` constant, one store `replicas` created in `onupgradeneeded` (`packages/persist/src/idb.ts` lines 11, 43, 57); the persist harness `planter` opens version 1 (`harness/harness.ts:727`). No existing test asserts the database version or the store list beyond that planter, so version 2 is feasible with the documented harness change.
- Kit composite keys escape NUL, SOH and the unit separator, so a reference id `att-<ownerId>-<sha256>` cannot forge another address (`packages/kit/src/keys.ts`).
- PatchBoard QR import passes `maxCapsuleBytes: QR_MAX_CAPSULE_BYTES` (`session-controller.ts:484`).
- Mechanical coverage (script over the three files): 115 AC ids in `requirements.md`; every one appears in `tasks.md`; every test id used in requirements is defined in the design (the two `E2E-FL-ATT-02`/`-06` shorthands are defined in the FieldLedger list); `tasks.md` has 47 unchecked boxes and 0 checked; all tests are labelled PLANNED.
- The design correctly keeps `packages/kit` and `packages/qr-transfer` unchanged, keeps v1 bytes on the unchanged encoder path, and applies checksum, size, identity and per-blob hash checks before staging.

## Unverified / Wrong Assumptions
- Wrong: that a `file.slice(0, 7)` peek can be added to `importFile` while the existing controller tests stay unchanged (finding 1). The existing fakes have no `slice`.
- Wrong by omission: the existing pre-read `file.size > DEFAULT_MAX_CAPSULE_BYTES` check in both controllers (finding 1).
- Unspecified: whether FieldLedger's version 1 `importFile` gains a refusal (finding 2).
- Unspecified: any upper bound on rendered rows from an untrusted update (finding 3).
- Not run by design: every test in the spec is PLANNED; EV-PHYS stays NOT RUN.
