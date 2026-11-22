# Spec Review 1: file-attachments

Reviewer: independent design-review subagent. Scope: `requirements.md`, `design.md`, `tasks.md` in this spec, the task brief,
and the repository at branch `feat/qr-transfer`, HEAD `34165cd` (working tree: only untracked `.agents/`, `.review-artifacts/`
and this spec; verified with `git status --short`).

Verdict: **CHANGES_REQUESTED** (0 HIGH, 6 MEDIUM, 6 NIT).

## Findings

### 1. MEDIUM: The import review shows manifest data, not the references that will actually be applied
Where: design 4.2 (manifest names), 4.6, 10.2, D-ATT-11, L-4; requirements AC-ATT-010-3.
The review lists names, types and sizes from the capsule manifest. After Import, what the user sees comes from the CRDT
references inside the Kit update, which the capsule package cannot read. Consequences:
- A sender can make the manifest say `notes.txt` while the applied references (any number, any names, any owners) say
  something else. The review therefore does not describe what is imported.
- One blob is validated only against the manifest name (D-ATT-11). Another reference with the same hash but a different allowed
  extension (for example `x.json` over bytes validated as `a.txt`) is never content-checked on the receiving side.
- References beyond the manifest, with hashes whose bytes are absent, apply without any review, and blobs no reference uses are
  stored (L-4).
Fix: in `prepareAttachmentImport` (app side, after `decodeAnyCapsule` and the identity check) apply the decoded update to a scratch
in-memory Kit replica of the same document id, open the attachment collection, and require all of:
(a) every manifest hash is used by at least one live reference whose owner exists, otherwise reject with a new reason
`UnreferencedBlob` (this removes L-4); (b) for every reference whose hash is in the manifest, run
`validateAttachmentBytes(ref.name, ref.mime, bytes)`; any failure rejects the whole capsule; (c) the review rows list the references
(sanitized `ref.name`, type, size, owner label), grouped by hash, and the count is the number of new references; (d) references
whose hash is not in the manifest are counted and shown as `N files whose content is not included`. Add tests to U-ATT-41/51 and
extend AC-ATT-010-3 and AC-ATT-007-1 with these cases.

### 2. MEDIUM: Re-attaching the same bytes silently rewrites an existing reference
Where: design 6 (id `att-<ownerId>-<sha256>`, "one `put` writes all fields"), 8 ("same field values"), "Immutability" line; AC-ATT-004-2.
The id is deterministic, so adding the same bytes to the same owner under a new name performs a `put` that overwrites `name`,
`createdAt` and `createdBy` of the existing record. This contradicts "a reference is never edited". The claim "LWW of identical
field values" in section 8 is wrong: `createdAt`, `createdBy` and `name` differ between replicas, so one name is lost.
Fix: define `service.add`: if `att-<ownerId>-<sha256>` exists, do not call `put`, return `{ status: "alreadyAttached", id }`, and show
`<name> is already attached to this card.` beside the file. Correct section 8 to say concurrent adds of the same bytes yield one
reference whose name, `createdAt` and `createdBy` come from the LWW winner. Add the case to U-ATT-11/12 and to AC-ATT-004-2.

### 3. MEDIUM: Import rollback can delete bytes that a concurrent writer now depends on (GC safety)
Where: design 4.6 step 4, 7 (`delete(hashes)`), AC-ATT-005-6, AC-ATT-007-3.
`rollback(added)` deletes the keys "this call added". A second tab of the same origin (same database), or a second import, may call
`putMany` for the same hash between this call's stage and rollback. That call sees the key present and reports it `reused`, adds a
reference, and the rollback then deletes bytes a reference needs. The "never delete content still referenced" rule is not guaranteed.
Fix, choose one and write it down: (A) run stage, apply and rollback inside a Web Lock named `ghostsync-attachments:<dbName>` shared
with `putMany` and `delete`; or (B) remove the delete operation entirely and accept unreferenced bytes after a failed apply, as the
design already does for crashes (L-4, L-6), updating AC-ATT-007-3 to "document unchanged, bytes may remain unreferenced". Add a test
with two interleaved `putMany` calls and a rollback.

### 4. MEDIUM: DB version 2 rollout and downgrade behavior are unspecified
Where: design 7 (`DB_VERSION = 2`), L-8; `packages/persist/src/idb.ts` (`indexedDB.open(dbName, DB_VERSION)`, `db.onversionchange = () => db.close()`).
Verified: version 1 code calling `open(name, 1)` on a version 2 database fails with `VersionError`, so a rolled-back or cached older
build cannot open any board (the data is intact but unreachable), and `openDatabase` maps it to a generic `DatabaseOpenError`.
Also, the attachment store opens its own connection; when another tab upgrades the database, `onversionchange` closes that
connection and the store's later calls fail with `InvalidStateError`, which the spec does not handle.
Fix: (a) add limitation L-12 and a user-facing sentence in the app READMEs: after the update, an older build cannot open boards;
(b) map `VersionError` to a distinct `PersistenceError` code with copy asking the user to reload for the newer version; (c) specify
that `AttachmentStore` reopens its connection once on `InvalidStateError` (or surfaces a retryable error), and add a unit test with
a simulated `versionchange`; (d) add a test that a version 1 open of a version 2 database fails cleanly.

### 5. MEDIUM: FieldLedger lacks the guards the review flow depends on
Where: design 10.2 step 4 ("refuses while `importPending`"), AC-ATT-010-5, AC-ATT-010-9.
Verified in `apps/fieldledger/src/session/session-controller.ts`: there is no `importPending` getter, no `generation` counter, and
`importFile` does not refuse a second call while `importView.state === "importing"`; `changeIncident` checks only `busy`. Design
10.2 only mentions adding a `generation` counter. The "existing wait behavior" and "same guards" in AC-ATT-010-9 therefore do not
exist to be reused, and the `ImportView.state` union has no `"review"` member.
Fix: state in design 10.2 and 11 that FieldLedger gets (a) `get importPending()` (true while `importing`), (b) a refusal of
`importFile`, `confirmPendingImport` and `changeIncident` while `importPending`, (c) the generation counter bumped in `dropSession()`
and `open()`, (d) `"review"` added to the `ImportView` union with all exhaustive switches in `app-view.ts` updated. List the matching
FieldLedger tests in U-ATT-51 (double confirm, session drop, pending refusal). Keep the existing methods' behavior for version 1 files.

### 6. MEDIUM: Existing import help copy becomes false and the spec does not say what changes
Where: design 10.2/10.3; `apps/patchboard/src/ui/app-view.ts:546` ("Choosing a file imports it straight away, with no preview.") and
`apps/fieldledger/src/ui/app-view.ts:458` (same sentence).
For version 2 capsules the app now shows a review first. The spec is silent on this copy, and AC-ATT-017-1 forbids changing existing
tests. A grep of `apps/*/tests` and `apps/*/e2e` found no assertion on this sentence, but the design must still decide.
Fix: specify the exact new text in both apps, for example `Choosing a file imports it straight away, with no preview, unless it
contains attachments. Capsules with attachments show a review first. Nothing changes until you confirm.`, and add a unit test that
pins it. State that this is the only existing string edit.

### 7. NIT: Manifest order and `decodeAnyCapsule` option semantics are undefined
Where: design 4.1 ("blobs concatenated in manifest order"), 4.4 step 2, 4.5 (`opts?`).
Add: the encoder sorts manifest entries by `sha256` ascending so output is deterministic; and state whether `maxCapsuleBytes` in
`opts` caps version 2 input (it should, as `min(opts.maxCapsuleBytes, ATTACHMENT_CAPSULE_MAX_BYTES)`), because the QR import path
passes `maxCapsuleBytes: 1232` today.

### 8. NIT: AC-ATT-008-7 mentions checklist items
Where: requirements AC-ATT-008-7 "(or incident checklist item)". It conflicts with D-ATT-3 and AC-ATT-012-4 (evidence belongs to the
incident only). Remove the parenthetical.

### 9. NIT: Ambiguous observation in AC-ATT-011-4
"the same element or the next logical control" is not a pass/fail observation. State the exact expected `document.activeElement`
(file input after selection; the next row's Remove button, else the file input, after Remove).

### 10. NIT: The 2 KiB per-reference growth bound is unmeasured
AC-ATT-004-1 fixes 2,048 bytes. Seven scalar fields each keyed by `…attachment…att-<ownerId>-<64 hex>…<field>` plus values is close to
that with a UUID owner id. Measure first and set the bound from the measurement, or state it as a ceiling to confirm in task 1.4.

### 11. NIT: `packages/capsule` compiles without the DOM lib
`checksum.ts` uses a structural `SubtleLike` so that `src` needs no DOM lib. `@ghostsync/attachments` will use `DecompressionStream`,
`TextDecoder` and `Blob`. Say in design 11 that these are reached through structural types or an isolated `./browser` entry so
capsule keeps compiling without the DOM lib, and that attachments' `hash.ts` reuses that approach.

### 12. NIT: Quota-failure e2e mechanism not named
E2E-ATT-08 needs a failing `putMany`. The existing helper `armAbort` aborts the first readwrite transaction. State that the e2e uses
`armAbort(page)` immediately before Save and that the ordering (attachment store transaction first) makes it hit `putMany`; add an
assertion that no card exists afterwards.

## Verified Assumptions
- Capsule v1 layout, constants and checksum: `format.ts` (HEADER_LENGTH 11, COVERED_OFFSET 7, 16 MiB / 8 MiB defaults, version 1 only,
  2..255 `UnsupportedVersion`, 0 `Malformed`), `metadata.ts` (exactly six keys), `decode.ts` (raw size check before the snapshot, then
  framing, metadata, update length, checksum). `version.test.ts` asserts `[2, 3, 128, 255]` stay `UnsupportedVersion` through `decodeCapsule`.
- `token-scan.ts` scans only top-level members and skips nested arrays/objects structurally, so nested manifest `sha256` keys do not move
  the checksum placeholder; `parseMetadata` therefore needs a separate v2 variant, which the design provides.
- Arithmetic: `ATTACHMENT_CAPSULE_MAX_BYTES` = 11 + 65,536 + 8,388,608 + 20,971,520 = 29,425,675.
- `importCapsuleIntoPersisted` decodes, checks identity, applies, then flushes; a flush failure is `persisted: false`.
- Persist: `DB_VERSION = 1`, one `replicas` store, `onupgradeneeded` creates only missing stores; the browser harness `planter` opens version 1.
- Kit: `listResults()` exists on collections; schema meta key is written at `open()`.
- PatchBoard: `importPending` is `importView?.state === "importing"`; generation counter and `stale()` guard exist; `QrSessionPort`
  lives in `src/transfer/qr/qr-controller.ts`; QR import uses `maxCapsuleBytes: QR_MAX_CAPSULE_BYTES`; `data-save-sequence` is read by e2e helpers.
- FieldLedger: incident record id is the constant `"incident"` (`INCIDENT_RECORD_ID`); file import applies immediately.
- `packages/persist/tests/support/tx-abort-hook.ts` and the e2e `armAbort`/`setStickyAbort` helpers exist; the baseline file exists.
- No existing `.review` directory for this spec, so this record is new; no historical review file was touched.
- Every MUST in requirements section 6 has a row in section 9 naming a test and an observation (rows read in full).

## Unverified / Wrong Assumptions
- Wrong: "LWW of identical field values" for the same file added on two replicas (finding 2).
- Wrong: FieldLedger "importPending" and "existing wait behavior" exist (finding 5).
- Wrong by omission: "straight away, with no preview" copy remains true (finding 6).
- Unverified: that rollback deletion is safe with other tabs (finding 3); that a version 2 database is harmless to older builds (finding 4);
  the 2 KiB per-reference bound (finding 10); `DecompressionStream("deflate-raw")` typing under the capsule tsconfig (finding 11).
- Not run by design: no test in the spec has executed; all statuses are PLANNED, which is consistent with the pre-implementation state.
