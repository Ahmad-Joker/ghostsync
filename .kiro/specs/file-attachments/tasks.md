# File Attachments in GhostSync Capsules: Tasks
Status: PLANNED. Every box is unchecked. A task is ticked only where its evidence (command, exit code, counts) is recorded in
`docs/progress.md`. Baseline: branch `feat/qr-transfer`, HEAD `34165cd`. Requirement IDs refer to `requirements.md`; section numbers
refer to `design.md`; test IDs are defined in design section 12. EV-PHYS: NOT RUN (historical; superseded by the 2026-11-22 user-reported PASS, task 9.1). Revision 4 (spec round 4, correction only; design section 18).

Rules for the implementer:
- Allowed changes: `packages/attachments/**` (new), `packages/capsule/**`, `packages/persist/**`, `apps/patchboard/**`, `apps/fieldledger/**`,
  `pnpm-lock.yaml` (via `pnpm.cmd install`), `docs/**`, package READMEs and `.kiro/specs/file-attachments/**`. `packages/kit` and `packages/qr-transfer`
  must not change (AC-ATT-017-3). Amended 2026-11 closeout: Kit performance exception. `packages/qr-transfer` still must not change; `packages/kit` may change only by the behavior-identical internal `listResults` optimization of section 13 (AC-ATT-017-3 as amended and tightened, AC-ATT-017-6, AC-ATT-017-7, AC-ATT-017-8, D-ATT-23). The closed Kit allow-list is: `packages/kit/src/collection.ts` (only the `listResults` optimization and one private helper shared with `getResult`) plus the new files `packages/kit/tests/list-results-differential.test.ts`, `packages/kit/tests/list-results-bytes.test.ts`, `packages/kit/tests/list-results-fresh.test.ts` and `packages/kit/tests/support/reference-collection.ts`; any other `packages/kit` path change fails AC-ATT-017-3. No existing spec or `.review` file may be edited. `.agents/` and `.review-artifacts/` stay untracked.
- Task accounting (script-verified 2026-11 closeout, correction pass; counts every `- [ ]` and `- [x]` checkbox line in this file): 56 tasks in total, 55 checked, 1 unchecked (9.1, physical iPhone test, NOT RUN); recounted by script 2026-11-21 after tasks 13.7 and 13.8 closed; all 56 checkbox lines are top-level numbered tasks (including the sub-numbered tasks 1.4b, 5.3b and 13.3b). The unchecked tasks are 5.2, 5.3, 6.2, 9.1 and 13.1 to 13.8 including 13.3b. The line above, Every box is unchecked, is the original planning statement and is superseded by this count. Earlier wording of the form 55 tasks, 12 unchecked is withdrawn: 55 and 12 were the counts before 13.3b was added.
- Use `pnpm.cmd` only, with output captured as `(pnpm.cmd ... 2>&1 | Out-String)`. After editing a package, build it before running dependents (kit, attachments, capsule, persist, then apps).
- No `.only`, `.skip`, `.fixme`, retries or raised timeouts; no edits that weaken an existing assertion; new tests go in new files.
- No `git add`, `commit`, `push`, `reset`, `stash`. Leave everything unstaged.
- Free ports 4339 and 4329 before e2e (`Get-NetTCPConnection -LocalPort 4339,4329 -State Listen`); stop only servers this work started.
- Report evidence with separate labels. A fixture pass is never a physical pass.

## 0. Preflight
- [x] 0.1 Confirm `git branch --show-current` is `feat/qr-transfer`, `git rev-parse --short HEAD` is `34165cd` and `git status --short` shows only `.agents/`, `.review-artifacts/` and this spec. Record the real output.
- [x] 0.2 Re-run the baselines you will compare against (or cite `.agents/tasks/file-attachments/baseline.md` with its date): kit 112, capsule 120, persist 50 and 37 browser, qr-transfer 90, PatchBoard 273 / 14 / 80, FieldLedger 137 / 8 / 49.
- [x] 0.3 Copy the six golden capsules and their `*.input.json` into `packages/capsule/tests/fixtures/golden/` after confirming they contain no path or secret (AC-ATT-006-1).

- [x] 0.4 Before editing any source, generate from HEAD `34165cd` code (the unmodified controllers and capsule encoder, fixed clock and replica ids) the pre-feature fixtures `prefeature-board.state` / `prefeature-board.gscap` (PatchBoard) and `prefeature-incident.state` / `prefeature-incident.gscap` (FieldLedger), each under 4 KB, and check them in under each app's `tests/fixtures/`. They prove AC-ATT-017-5 (byte identity of attachment-free boards).

## 1. Package `@ghostsync/attachments` (REQ-ATT-001 to 004, 008, 013)
- [x] 1.1 Scaffold `packages/attachments` (package.json with exports `.`, `./browser`, `./testing`; tsconfigs; vitest config and setup copied from capsule; dependency `@ghostsync/kit: workspace:*`; pinned dev dependencies identical to capsule). `pnpm.cmd install`; inspect the lockfile diff (only the new importer). Verify `typecheck` and `build` exit 0.
- [x] 1.2 Tests first (U-ATT-06, 07, 08, 09): limits, sanitizer table, `formatBytes` and messages, hash. Then `limits.ts`, `sanitize.ts`, `format.ts`, `hash.ts`.
- [x] 1.3 Tests first (U-ATT-01 to 05): allow-list, rejected categories, magic bytes (PDF marker at offset 1,019 accepted and 1,020 rejected), OOXML bounded reader with the single set of Office inspection limits (2,000 entries, 262,144-byte central directory, 260-byte names, `[Content_Types].xml` 65,536 compressed and 262,144 inflated, depth 32; each at the limit accepted and one over rejected), fail-closed cases (missing, malformed, unreadable, too large content types; `DecompressionStream` stubbed out) and macro cases (`vbaProject.bin`, `xl/macrosheets/`, `macroEnabled`, `application/vnd.ms-office.vbaProject`) with the exact codes, reasons and messages of AC-ATT-001-4, 001-8 and 001-9; text rules; the `testing` fixture builders. Then `types.ts`, `sniff.ts`, `ooxml.ts`, `text.ts`, `validate.ts`.
- [x] 1.4 Tests first (U-ATT-10 to 12): reference adapter (same-family MIME rule in `fromFields`), service with in-memory store (`add` returns `alreadyAttached` and never calls `put` for an existing id), two-replica merge (same bytes under `a.txt` and `a.md`). Then `reference.ts`, `service.ts` (list, count, add, remove, availability, readBytes, exportPayloads, owner and orphan rules). Measure the Kit growth per reference with the real adapter (expected near 1,500 bytes, ceiling 2,048) and record the number in `docs/progress.md`.
- [x] 1.4b Tests first (U-ATT-27 `verify-import.test.ts`): `verifyImportReferences` and `probeReferences` with a scratch replica seeded with the live local state (merged state: `UnreferencedBlob`, per-reference validation, size mismatch, owner existing only locally kept, owner existing nowhere kept and hidden, content-not-included count, live replica untouched, local reference justifying a blob for restoration). Then `verify-import.ts`.
- [x] 1.5 `browser.ts` (and `readBytes` in the service: re-sniff the stored bytes and treat a family mismatch with the sanitized name as unavailable, like a hash mismatch, U-ATT-13): `prepareAttachment`, `prepareAttachments` (size and count before read) and `downloadAttachment` with injected URL functions (U-ATT-13), including the SHA-256 and size re-check of the stored bytes before every download (a mismatch is unavailable, no object URL).
- [x] 1.6 Property tests P-ATT-01 to 04 with four named 50-run batches, seeds 424242 to 424245 (copy `batches.ts`, `fc-report.ts`).
- [x] 1.7 Run `typecheck`, `test`, `build`; record file and test counts and each property batch line.

## 2. Capsule version 2 (REQ-ATT-006, 007, 002-5)
- [x] 2.1 Run the existing capsule suite before editing and confirm 120 passing.
- [x] 2.2 Tests first (U-ATT-21 goldens, U-ATT-25 old reader, U-ATT-26 header, U-ATT-20 round trip including a merged `a.txt` / `text/markdown` reference that exports with manifest `mime: "text/plain"`; the encoder always writes the canonical MIME of the name). Then `format.ts` constants, `manifest.ts`, `parseMetadataV2`, optional `attachments` in `encodeCapsule` (v1 path untouched), `decodeAnyCapsule`, `inspectCapsuleHeader`, `capsuleHasAttachments`, `AttachmentRejected`.
- [x] 2.3 Tests first (U-ATT-22 limits before allocation, U-ATT-23 corruption matrix incl. nested `sha256` key, U-ATT-28 manifest sort order and `maxCapsuleBytes` cap for version 2). Then the parse order of design 4.4 (duplicate-key-rejecting manifest reader; a manifest `mime` that is not exactly the canonical MIME of the name is `ManifestMalformed`).
- [x] 2.4 Tests first (U-ATT-24 import: wrong app or document with zero staging, `verifyDecoded` order and awaiting (a rejected promise gives zero `stage` and zero `applyUpdate` calls), atomic rollback inside `exclusive`, duplicate import, flush failure). Then `importCapsuleWithAttachments`, the `AttachmentSink` type (`stage`, `rollback`, `exclusive`) and `opts.verifyDecoded?(decoded): void | Promise<void>` (awaited before `sink.exclusive`). The function calls `sink.exclusive` exactly once and never a public store method; U-ATT-24 asserts the single call with a fake lock that queues nested requests behind their holder.
- [x] 2.5 Property tests P-ATT-05 to 08.
- [x] 2.5b Confirm `pnpm.cmd --filter @ghostsync/capsule typecheck` still passes without the DOM lib (design section 11).
- [x] 2.6 Confirm the original 120 tests still pass unchanged, then run `typecheck`, `test`, `build`; record counts versus 120.

## 3. Persist store and migration (REQ-ATT-005)
- [x] 3.1 Run the existing persist suites before editing (50 unit, 37 browser).
- [x] 3.2 Tests first (U-ATT-30 store incl. interleaved `putMany` and rollback, simulated `versionchange` reopen, one `InvalidStateError` retry, three-phase replacement of a stored record of the right size and wrong content (phase-order spy; phase (c) abort leaves the store unchanged); U-ATT-32 `attachment-lock.test.ts` with a fake `navigator.locks` that queues nested requests behind their holder: one import issues exactly one request and completes, a failed import issues one, a public `putMany` during an import resolves after it ends, rollback deletes exactly the keys the import added, the no-Web-Locks fallback deletes nothing, a guard fails when a public method is entered while the section is held; U-ATT-31 version 1 to 2 migration, `VersionMismatchError` mapping, version 1 open of a version 2 database). Then `DB_VERSION = 2`, upgrade creating `attachments`, the `VersionMismatchError` code, `attachment-store.ts` with the two layers (public `putMany` / `delete` acquire once; internal `putManyLocked` / `deleteLocked`; `asSink()`), exports.
- [x] 3.3 Browser harness: additive ops and `e2e/attachment-store.spec.ts` (E2E-ATT-30); if `planter` fails with `VersionError`, make the minimal additive harness fix and record it as a justified change (design R-4).
- [x] 3.4 Run persist `typecheck`, `test`, `build`, `build:harness`, `test:browser` (twice); record counts versus 50 and 37.

## 4. Stage A gate
- [x] 4.1 (historical record of the Stage A gate; amended 2026-11 closeout: Kit performance exception, the later Kit change is tracked in section 13 and does not alter this recorded result) Run kit `test` (112, untouched), qr-transfer `test` (90, untouched) and `build`, attachments, capsule, persist suites. `git diff --check`. Confirm `git diff --name-only -- packages/kit packages/qr-transfer` is empty.

## 5. PatchBoard (REQ-ATT-009 to 011, 013 to 016)
- [x] 5.1 Add the dependency and `src/model/attachments.ts`; extend `session/session-controller.ts` (lazy collection and store lifecycle: the collection is opened only on the first add, after an applied capsule with references, or when `probeReferences` finds references; never at session open for an attachment-free board; `attachmentCount`, add, remove, download, availability, orphan and delete cascade, `buildCapsule` with blobs and omitted count, export limits). Run the existing 273 unit tests unchanged.
- [x] 5.2 Tests first (U-ATT-40): attach, remove, duplicate, limits before read, unavailable, export limits, store failure, delete cascade, over-20 merge, non-mutable recovery session (probe for counts and lists, live collection never opened, writes refused), export-size line above 20 MiB (non-blocking) and absent at exactly 20 MiB, and the 100-row bound with the overflow line for 101 and 3,000 references (AC-ATT-010-14).
- [x] 5.3 Tests first (U-ATT-41): three-branch file reading (A: one `arrayBuffer`, zero `slice`; B: 16 MiB to 29,425,675 header probe, valid 17 MiB v2 reaches review; C: no read) with the three existing fake-file tests unchanged, review state, nothing applied before confirm, Discard, double confirm, session switch, `importPending`, replacement, wrong app or board, tamper, result message counts. Include the scratch-replica review rows on the merged state, `UnreferencedBlob` rejection (AC-ATT-010-12), the pinned `IMPORT_HELP_TEXT` (AC-ATT-010-11), and (U-ATT-44) the reference-only version 1 import with no review, the unavailable rows and counted announcement, reload, deduplication, restoration by a later capsule and the wrong-hash rejection (AC-ATT-010-13, 014-3, 014-4). Add the 100-row bound cases (AC-ATT-010-14; 3,000 hostile references). Then the prepare, confirm and discard methods (the branch B probe runs after the existing synchronous `importing` state).
- [x] 5.3b Tests first (U-ATT-45 `lazy-attachments.test.ts`): opening a persisted attachment-free board writes nothing and leaves `exportState()` and the exported capsule byte-equal to the task 0.4 fixtures; a board at exactly 1,232 capsule bytes is `ready` and 1,233 is rejected; the first add opens the collection once (AC-ATT-004-6, 017-5).
- [x] 5.4 Tests first (U-ATT-42): QR gate, defence in depth, scanned v2 rejected, scanned reference-only v1 imports unchanged (AC-ATT-009-7). Evidence note: a version 1 capsule with even one attachment reference is far above the 1,232-byte QR limit (each reference record adds about 1.1 KB), so no such capsule can be scanned; `qr-attachments-gate.test.ts` proves the equivalent behavior: the unchanged QR size bound refuses it with nothing applied, and the same bytes import unchanged through the shared pipeline (no review, unavailable sentence). AC-ATT-009-7 is reported as PARTIAL in `ac-evidence.md`. Then `qr-errors.ts`, `qr-controller.ts`, `qr-view.ts`.
- [x] 5.5 UI: `ui/attachments.ts` (picker, list), `ui/card-row.ts`, `ui/app-view.ts` (picker, review panel, result, transfer section, the shared `IMPORT_HELP_TEXT` first sentence with the PatchBoard second sentence `A summary of what changed appears above the board.` and the ternary branches unchanged; export-size line), CSS in `ghostsync-theme.css` (both apps, identical) and `patchboard-ui.css`. Source-safety test (U-ATT-43).
- [x] 5.6 `typecheck`, `test`, `build`, `test:dist` with `dist-attachments.test.ts` (DIST-ATT-01).
- [x] 5.7 Playwright: `attachments.spec.ts` (E2E-ATT-01 to 15, 17 to 22, including the same-size tampered record in 17, reference-only import with reload and restoration in 21, and the no-save open in 22), `attachments-layout.spec.ts` (E2E-ATT-16), `attachments-shots.spec.ts`; real fixture files; distinct contexts. Run the existing e2e suite first (80), then the full suite twice (three times for anything that failed once). Evidence note (numbering only): the implemented ids differ from the planned ones. PatchBoard `attachments.spec.ts` has E2E-ATT-01 to 26 (same-size tampered record: 17; reference-only import with offline reload and restoration: 06 and 18; no-save open: 19; export-size line: 16; focus after Remove selected: 22; unique accessible names and a 200-character name: 15; 101 hostile references: 21 and 26; request log offline: 20); FieldLedger has E2E-FL-ATT-01 to 27; `attachments-layout.spec.ts` has E2E-ATT-L-/R-(1280, 390, 320) and E2E-FL-ATT-L-/R-(1280, 390, 320). Result: all 80 and 49 existing e2e tests still pass inside full runs of 115 (PatchBoard) and 85 (FieldLedger) tests, run twice with no failure; the table is in `ac-evidence.md`.
- [x] 5.8 Open and inspect every screenshot under `.agents/tasks/file-attachments/shots/`; fix clipping, crowding, overflow and contrast; re-run.

## 6. FieldLedger (REQ-ATT-010 to 016)
- [x] 6.1 Dependency, `src/model/attachments.ts` (owner `incident`), controller extension (`importPending` getter; the version 1 `importFile` keeps every line and gets only two inserted dispatch statements; `attachmentPathBusy` refusals and the generation counter for the new path only, `"review"` in `ImportView` and all exhaustive switches, attach, remove, download, `buildCapsule` with blobs). Existing 137 unit tests unchanged; add the HEAD-trace regression for a second version 1 `importFile` call (AC-ATT-010-10). Evidence note (naming and structure only, identical behavior): the design's `attachmentPathBusy` is implemented as the private flag `attachmentRunning` (set by `startAttachmentRun` for the duration of a new-path run) plus the held-review check `pendingReview !== undefined` in `changeIncident`; the refusal rules, the generation counter and the dispatch statements are as designed, and the version 1 body also carries the D-ATT-19 reference note, which acts only when an import brings new references. Proof: `legacy-import-concurrency.test.ts` (literal HEAD 34165cd traces), the "guards apply to the new path only" tests in `attachment-import-review.test.ts`, and the line-order diff check in `ac-evidence.md` (AC-ATT-010-10).
- [x] 6.2 Tests first (U-ATT-50 to 54; U-ATT-51 covers AC-ATT-010-10 to 010-14; U-ATT-54 `lazy-attachments.test.ts` is the FieldLedger equivalent of U-ATT-45), then implementation with the same lazy-collection rule.
- [x] 6.3 UI: Evidence section, review panel, transfer help paragraph `<IMPORT_HELP_TEXT> The capsule is checked first: a damaged or wrong file is rejected and nothing is changed.`, export-size line, CSS; the create-details view-reuse behavior unchanged.
- [x] 6.4 `typecheck`, `test`, `build`, `test:dist` with `dist-attachments.test.ts` (DIST-ATT-02).
- [x] 6.5 Playwright (E2E-FL-ATT-01 to 13, layout, shots); existing suite first (49), then full suite twice; inspect screenshots.

## 7. Documentation (REQ-ATT-018)
- [x] 7.1 `packages/capsule/README.md` (append version 2 section), new `packages/attachments/README.md`, both app READMEs (types, limits, QR limitation, trust, storage, manual free-up steps, limitations, backward compatibility, and the L-12 downgrade note).
- [x] 7.2 `docs/attachments-physical-test.md` (nine steps, unverified-risk list, all results NOT RUN).
- [x] 7.3 `docs/progress.md`: append a dated section with real commands, exit codes and counts versus baselines; EV labels separate; `EV-PHYS: NOT RUN`.
- [x] 7.4 Update this file and `requirements.md` section 9 status and section 10 only for items that actually ran.

## 8. Final validation (REQ-ATT-017)
- [x] 8.1 Run every suite from the baseline table; record exit codes and counts versus baselines (R-ATT-01).
- [x] 8.2 `git diff --check`; trailing blank line scan of every new text file; theme hash equality (R-ATT-03); grep for `.only`, `.skip`, `retries`, `timeout` (R-ATT-04); amended 2026-11 closeout, review round 9 (spec review 8 finding 1; this box stays checked, it records the original pass): for the four allow-listed Kit test files the no-timeout-override check is `git grep --untracked -nE -e ',[[:space:]]*[0-9][0-9_]*[[:space:]]*\)' -e 'testTimeout' -e '(^|[^[:alnum:]_])(vi\.)?setConfig[[:space:]]*\(' -e '\{[[:space:]]*timeout[[:space:]]*:' -- packages/kit/tests/list-results-differential.test.ts packages/kit/tests/list-results-bytes.test.ts packages/kit/tests/list-results-fresh.test.ts packages/kit/tests/support/reference-collection.ts` (one line in PowerShell; one `git grep --untracked -nE -e '<pattern>' -- <paths>` per pattern is equivalent), which detects `test(name, callback, 5000)`, `it(name, callback, 5_000)`, `testTimeout`, `setConfig(` and `vi.setConfig(` and `{ timeout: 5000 }`, and MUST print nothing and exit 1 (`$LASTEXITCODE -eq 1`). `--untracked` is required because the four files are untracked and plain `git grep` skips untracked files (a vacuous pass). Before the four files exist (spec stage) it is not yet runnable (absent paths also print nothing); it is executed in 13.2, 13.4 and final verification, after confirming each of the four files exists with `Test-Path`. Patterns, seed lines and the per-pattern proof are in `.agents/tasks/file-attachments/timeout-check-proof.md`; candidate scan for staged files, ignored files, local paths, IP addresses, keys and root-level `design.md` or `tasks.md` (R-ATT-05).
- [x] 8.3 `git diff --cached --name-only` is empty; no preview or e2e server left running; ports 4339 and 4329 free.
- [x] 8.4 Independent final review writes a new record under `.kiro/specs/file-attachments/.review/`; fix blockers. Evidence: `.kiro/specs/file-attachments/.review/final-review-2.md`, verdict APPROVED, no findings.

## 9. Manual physical task (not performed by an agent)
- [x] 9.1 PHYS-ATT-01: run the checklist in `docs/attachments-physical-test.md` on an iPhone in Safari. Status: **PASS (user-reported/manual, 2026-11-22; the agent did not observe it)**, recorded in `docs/attachments-physical-test.md` ("Recorded result") and `docs/progress.md` ("File attachments physical result (iPhone Safari)"). Earlier status for this build: NOT RUN (historical; superseded by this result).

## 13. Kit performance exception (amended 2026-11 closeout: Kit performance exception; AC-ATT-017-3, 017-6, 017-7, 017-8, D-ATT-23; corrected in the correction pass after spec review 6)
Amended 2026-11 closeout, review round 8 (correction-only pass after spec review 7): allow-list verification command, 13.3b build ordering, single practicality threshold (the 5-minute build clause is withdrawn), 100-id differential cap, schema-meta cases, strict equality and the LF reference extraction were corrected in 13.1 to 13.4. Order matters: 13.1 and 13.2 run against the UNMODIFIED Kit; 13.3b runs after 13.3 and before 13.5 (the numbering 13.3b avoids renumbering). Amended 2026-11 closeout, review round 9 (correction-only pass after spec review 8): the no-timeout-override check (AC-ATT-017-2, task 8.2, `git grep --untracked` over all four allow-listed Kit test files), proof (c) of 13.3b (resolved `dist/index.js`, `dist/collection.js` beside it, path and hash chain) and the unordered-set status comparison in 13.4 were corrected; checkbox lines are unchanged. All boxes stay unchecked until the evidence (command, exit code, counts) is recorded in `docs/progress.md`. Nothing is staged or committed.
- [x] 13.1 Capture the pre-change reference before editing the Kit: build the Kit (`pnpm.cmd --filter @ghostsync/kit build`), record sha256 of every emitted `packages/kit/dist/**/*.d.ts` (8 files at the time of review round 8) and of `packages/kit/dist/collection.js` (the baseline that 13.3b must see change), record sha256 constants of `exportState()` and exported update bytes for the fixed documents used by U-ATT-61, record the Kit baseline (112 tests passing), and record the git blob id of the pre-change source (`git rev-parse 34165cd:packages/kit/src/collection.ts`, expected `100c596c1b8ba0b6f83af0c57c4554566c879a67`) with the sha256 of `git show 34165cd:packages/kit/src/collection.ts` as extracted. Also record diagnostic Kit-level `listResults` timings at N = 100 and 400 on the unmodified Kit (same diagnostic script as 13.3b) as the before-change curve. (AC-ATT-017-6, 017-8)
- [x] 13.2 Tests first, passing on the unmodified Kit. (a) Create the test-local reference `packages/kit/tests/support/reference-collection.ts`: a VERBATIM copy of the pre-change `Collection` class (with `CollectionHost`, `GetResult`, `IncompleteRecordError`) from `git show 34165cd:packages/kit/src/collection.ts`; only the four import specifiers and a header comment recording the git blob id and the sha256 of the normalized extracted text differ. The four changed import lines are `} from "./adapter.js";` to `} from "../../src/adapter.js";`, `} from "./keys.js";` to `} from "../../src/keys.js";`, `import { assertScalar } from "./scalars.js";` to `import { assertScalar } from "../../src/scalars.js";` and `import type { Scalar } from "./types.js";` to `import type { Scalar } from "../../src/types.js";`; `import type * as Y from "yjs";` is unchanged. The copied class is `CollectionImpl<T>`. Reproducibility (review round 8): write the file with an explicit LF-only writer (the `fs_write` tool or `[IO.File]::WriteAllText` with LF text; confirm no CR byte), so the committed content does not depend on `core.autocrlf` (true on this machine); the repository has no `.gitattributes` and none is added or changed (if one proves necessary, record it as a finding instead of editing). Extract with `git show 34165cd:packages/kit/src/collection.ts` redirected through `cmd /c` to a temp file, normalize CRLF to LF, and record the SHA-256 of the NORMALIZED text (expected `73b5628718e857406697c667493dc1fee45fed90ac3defcb3993caa42d4bdac9`, 14,561 bytes). The reference-copy check is this documented command (chosen over a unit test, so no git subprocess runs at test time): `git diff --no-index --ignore-cr-at-eol <normalized-extracted-copy> packages/kit/tests/support/reference-collection.ts`; record the full output, which must show ONLY (i) the explanatory header comment and (ii) the four import lines above. ANY algorithmic difference fails the reference-copy criterion (AC-ATT-017-6). Allowed imports are those four leaf modules and `yjs` types only; nothing from `src/collection.ts`. (b) U-ATT-60 `packages/kit/tests/list-results-differential.test.ts`: the reference class versus the `Collection` class over the SAME `CollectionHost` and adapter, across normal, malformed (unparsable and foreign keys, invalid records), incomplete, recovered, large and remote-merged states, plus a THROWING `fromFields` adapter case and a THROWING `validate` adapter case (the validation assumption of design 6.1): equal result variants, equal `invalidRecord` id, fields and cause (identity for a fixed thrown object, name and message otherwise), equal order of the following ids, equal adapter call counts and order per id, and equal sha256 of the exported update bytes before and after each call. SIZE BOUND: every differential case has at most 100 entity ids (the verbatim reference is quadratic, about 0.5 s at 100 ids); every differential `it` passes under the default 5 s vitest timeout with NO timeout override of any kind (no per-test or per-file timeout argument, no configuration change); N = 3,000 is used ONLY in 13.3b and 13.5. STRICT EQUALITY: compare the COMPLETE result tuples with `toStrictEqual`; assert `Object.getPrototypeOf(fields) === null` on both sides for every `fields` object; assert the `Object.keys(fields)` arrays are equal in order; assert identical record ordering, identical incomplete and invalid results (same variant, same `invalidRecord` payload, same cause identity or message) and identical error behavior. SCHEMA-META CASES (reference versus optimized on the same host, with `metaKey(collection)` written directly into the records map): meta ABSENT (identical results, no throw); meta NON-STRING (for example the number `5`); meta UNPARSEABLE (for example the string `{`); meta NULL (both the stored value `null` and the stored string `"null"`); WRONG `schemaVersion` (valid identity JSON with another version); EMPTY collection with incompatible meta. For every throwing case assert the same error class (`constructor`, which is `Error` in `#assertSchemaCompatible`; `IncompleteRecordError` is compared by `name` since each file declares its own) and the same `message`, and the same `cause` name and message where `cause` is set (unparseable and parsed-corrupt meta); the messages are `GhostSync Kit: schema mismatch for collection <app>/<entityType> (corrupt meta)`, `... (unparseable meta)` and `... : stored <json> != adapter <json>`. (c) U-ATT-61 `list-results-bytes.test.ts` (sha256 constants from 13.1), U-ATT-62 `list-results-fresh.test.ts` (no stale results after put, field edit, delete, remote update and recovery between calls). New files only. NO-TIMEOUT CHECK (review round 9): once the four files exist, run the `git grep --untracked` command of task 8.2 over all four paths; it must print nothing and exit 1. GATE: run the full differential corpus on the UNMODIFIED Kit and record that the reference and the current `Collection` give IDENTICAL results (run command, exit code, counts); only then may 13.3 start. (AC-ATT-017-6, AC-ATT-017-7)
- [x] 13.3 Implement the single-pass `listResults` in `packages/kit/src/collection.ts` per design section 6.1: `for (const [key, value] of map.entries())` taking `value` at that point; one pass grouping fields per entity id into per-call `Map` and null-prototype objects (`Object.defineProperty`, as `#storedFields` does), first-seen id order and map key field order preserved; per-call locals only, no caching or memoization; one private helper shared with `getResult` (the `absent` check, `fromFields`, `validate`, the `invalidRecord` result); `#assertSchemaCompatible()` called once at the start and once per id before that id's adapter calls (N + 1 calls as in the old code); `getResult` behavior unchanged. The alternative of keys followed by reads is not used. No other Kit file changes (allow-list). (AC-ATT-017-3, 017-6, 017-7)
- [x] 13.3b Performance checkpoint, after 13.3 and BEFORE 13.5. FIRST STEP: run `pnpm.cmd --filter @ghostsync/kit build`. Then prove, before any measurement: (a) the sha256 of `packages/kit/dist/collection.js` differs from the value recorded in 13.1; record this post-build hash as H_build immediately after the build step; (b) the sha256 of EVERY emitted `packages/kit/dist/**/*.d.ts` is identical to its 13.1 value; (c) the checkpoint script imports the freshly built optimized output, proved by this exact chain (amended 2026-11 closeout, review round 9, spec review 8 finding 2): (i) the script lives at `.agents/tasks/file-attachments/checkpoint-13-3b.mjs` (outside `packages/kit`) and resolves `@ghostsync/kit` to its built `dist/index.js`; `import.meta.resolve` cannot be used from that location because no ancestor `node_modules` holds the pnpm workspace link (the link is in each consuming package, for example `packages/attachments/node_modules/@ghostsync/kit`), and plain `createRequire(...).resolve("@ghostsync/kit")` throws `ERR_PACKAGE_PATH_NOT_EXPORTED` because the Kit `exports` has only `types` and `import` conditions; so the script uses `createRequire(<repo>/packages/attachments/package.json).resolve.paths("@ghostsync/kit")` to find the directory holding `@ghostsync/kit`, `fs.realpathSync` on that link, and the `exports["."].import` value of the Kit `package.json` (`./dist/index.js`; `type` is `module`, so `dist` is ESM); (ii) it REPORTS the resolved ABSOLUTE path of that `dist/index.js`; (iii) it locates `dist/collection.js` BESIDE that entry point (same directory; `dist/index.js` re-exports `CollectionImpl` and `IncompleteRecordError` from `./collection.js`) and REPORTS its absolute path; (iv) it computes the sha256 of that exact `dist/collection.js`; (v) it compares the hash with the pre-optimization hash recorded in 13.1 (must DIFFER) and with H_build (must be EQUAL); (vi) it imports the Kit from the resolved `dist/index.js` file URL and also imports the `dist/collection.js` file URL, and asserts that `CollectionImpl` from the entry is the identical object (`===`) to `CollectionImpl` from the hashed `collection.js` URL, which proves the module the Kit entry executes is the hashed file (ESM caches modules by URL); a behavioral probe is not required, the path and hash chain is the proof. A hash of the SOURCE file `packages/kit/src/collection.ts` is NOT accepted as proof, and neither is a hash of any file the script did not resolve and load through this chain. Only then measure Kit-level `listResults` on documents of N = 100, 400, 800 and 3,000 attachment-shaped records built through the real Kit `Collection` API (the attachments adapter or an equivalent seven-field adapter) with a diagnostic script outside `packages/kit` that imports the built Kit; median of three runs after one discarded warm-up; the timers surround the `listResults` calls ONLY, never fixture construction. Record the runtimes as DIAGNOSTIC evidence in `docs/progress.md` and `.agents/tasks/file-attachments/ac-evidence.md`, next to the 13.1 before-change numbers, together with the fixture-construction and build times as DIAGNOSTICS only (never a criterion); no timing assertion in any vitest test and never the only correctness evidence. Constructing 3,000 records through `put` is itself quadratic (each `put` scans the map) and may take several minutes, so run the checkpoint command with an explicit long command timeout of 1,800,000 ms. Impractical means ONLY: (i) Kit `listResults` takes more than 30 seconds at N = 3,000 (median of three after one warm-up); or (ii) the measured N = 3,000 / N = 800 runtime ratio exceeds 8 when the N = 800 time is at least 50 ms (exactly AC-ATT-017-8). If impractical, STOP and report; do NOT widen the permitted Kit scope and do not start 13.5. (AC-ATT-017-8)
- [x] 13.4 Kit verification: `typecheck`, `test` (112 existing unchanged plus the new tests, 0 failures), `build`; every Kit `dist/**/*.d.ts` sha256 equal to 13.1; U-ATT-61 constants equal; the differential corpus passes again against the optimized Kit; allow-list check (R-ATT-02b; amended 2026-11 closeout, review round 9, spec review 8 finding 3): the output of `git status --short --untracked-files=all -- packages/kit` is compared as an UNORDERED SET of exact lines, so the order in which this document lists them does not matter. The set contains exactly ONE tracked line ` M packages/kit/src/collection.ts`, exactly FOUR untracked lines `?? packages/kit/tests/list-results-differential.test.ts`, `?? packages/kit/tests/list-results-bytes.test.ts`, `?? packages/kit/tests/list-results-fresh.test.ts` and `?? packages/kit/tests/support/reference-collection.ts`, and no other `packages/kit` path. PowerShell one-liner, which prints `True` only on an exact set match (`Compare-Object` is order-insensitive; the count and non-empty guards make an empty or short `$actual` fail): `$expected = @(' M packages/kit/src/collection.ts','?? packages/kit/tests/list-results-bytes.test.ts','?? packages/kit/tests/list-results-differential.test.ts','?? packages/kit/tests/list-results-fresh.test.ts','?? packages/kit/tests/support/reference-collection.ts'); $actual = @(git status --short --untracked-files=all -- packages/kit); ($actual.Count -eq $expected.Count) -and ($actual.Count -gt 0) -and ((Compare-Object -ReferenceObject $expected -DifferenceObject $actual).Count -eq 0)`. On the spec-stage tree (none of the files exist) it prints `False` with five `<=` differences, which proves the check is not vacuous. Also run the task 8.2 `git grep --untracked` timeout check over the four files (prints nothing, exit 1). (ignored files such as `dist` do not appear in this command; without `--untracked-files=all` the new `tests/support/` directory would collapse to one `?? packages/kit/tests/support/` line), `git diff --name-only -- packages/kit` lists only `packages/kit/src/collection.ts`, and `git diff --name-only -- packages/qr-transfer` is empty; any other `packages/kit` path fails; diff review shows only the `listResults` optimization and the shared private helper, with no cache, memo or module state (R-ATT-08); then rebuild and run attachments, capsule, persist and qr-transfer suites. (AC-ATT-017-3, 017-6, 017-7)
- [x] 13.5 Real AC-ATT-010-14 tests in new test files for PatchBoard (U-ATT-40, U-ATT-41) and FieldLedger (U-ATT-51): import a hostile capsule with 3,000 references for one owner, complete review preparation, assert at most 100 rendered rows, the line `and 2900 more attachments not listed here`, totals and counts over all 3,000, usable controls. Runs only after 13.3b has recorded a practical Kit-level result. No timing assertion; record observed runtime as diagnostic evidence. Tick 5.2, 5.3 and 6.2 only after this passes and the evidence is recorded. (AC-ATT-010-14)
- [x] 13.6 Close AC-ATT-009-7: add a focused test (new file) for a version 1 capsule that contains attachment references and no bytes, covering the QR import path as far as the existing QR size bound allows, if the current `qr-attachments-gate.test.ts` evidence does not prove the literal text; otherwise cite the exact existing test and say why it suffices. (AC-ATT-009-7)
- [x] 13.7 Re-verify: both apps typecheck, unit tests, build and dist checks; both Chromium suites twice; version 1 golden fixtures and QR eligibility (1,232 ready, 1,233 rejected); `git diff --check`; hygiene scans (R-ATT-04, R-ATT-05). (AC-ATT-017-1, 017-2, 017-4, 017-5)
- [x] 13.8 Update `.agents/tasks/file-attachments/ac-evidence.md`, `docs/progress.md` and the AC totals in `requirements.md` section 10 with real results. EV-PHYS stays NOT RUN and task 9.1 stays unchecked (historical wording at the time of task 13.8; superseded by the 2026-11-22 user-reported PASS recorded in task 9.1). (AC-ATT-018-2)
## 10. Known limitations (honest list; also in requirements 8.1)
Integrity only, no authentication or encryption (L-1); no malware scanning (L-2); the 20-reference limit can be exceeded by merging and then blocks export (L-3);
unreferenced bytes can remain after crashes, after removal, after a local owner delete between verification and apply, or after a failed import without Web Locks (L-4); about 29 MiB capsules in memory on small phones (L-5); no previews, GC or Free up space (L-6); shared store per origin
database (L-7); older builds reject v2 capsules and reference-only v1 capsules import with unavailable files (L-8); database version 2 blocks older builds on a device that already upgraded (L-12); evidence is incident-level (L-9); iOS Safari picker, download and memory behavior unverified (L-11).

## 11. Evidence (labels kept separate; EV-PHYS: PASS user-reported 2026-11-22, earlier "has not run" wording is historical)
| Label | Status | Record |
| --- | --- | --- |
| EV-UNIT | RAN, all suites exit 0 (2026-11-20) | `docs/progress.md` section "File attachments in capsules" |
| EV-FIXTURE | RAN in Chromium emulation, two full runs per app and harness, exit 0 | `docs/progress.md` |
| EV-DIST | RAN, both apps exit 0 | `docs/progress.md` |
| EV-REVIEW | NOT RUN | `.kiro/specs/file-attachments/.review/` |
| EV-PHYS | PASS (user-reported/manual, 2026-11-22; not observed by the agent) | PHYS-ATT-01 performed by the user; `docs/attachments-physical-test.md` and `docs/progress.md`. Earlier "NOT RUN" rows are historical and superseded |

## 12. Acceptance criteria to tasks
Every acceptance criterion of `requirements.md` section 6 appears once. Task ids refer to the checkboxes above.

| AC | Tasks |
| --- | --- |
| AC-ATT-001-1 | 1.3 |
| AC-ATT-001-2 | 1.3 |
| AC-ATT-001-3 | 1.3 |
| AC-ATT-001-4 | 1.3 |
| AC-ATT-001-8 | 1.3 |
| AC-ATT-001-9 | 1.3 |
| AC-ATT-001-5 | 1.3 |
| AC-ATT-001-6 | 1.3, 1.5 |
| AC-ATT-001-7 | 1.3, 1.5, 5.5, 6.3 |
| AC-ATT-002-1 | 1.2, 1.5 |
| AC-ATT-002-2 | 1.2, 1.4, 5.2 |
| AC-ATT-002-3 | 1.4, 5.1, 5.2 |
| AC-ATT-002-4 | 1.2 |
| AC-ATT-002-5 | 2.3 |
| AC-ATT-003-1 | 1.2 |
| AC-ATT-003-2 | 1.2 |
| AC-ATT-003-3 | 1.2, 1.4 |
| AC-ATT-004-1 | 1.4 |
| AC-ATT-004-2 | 1.4 |
| AC-ATT-004-3 | 1.4 |
| AC-ATT-004-4 | 5.1, 6.1, 8.1 |
| AC-ATT-004-5 | 1.4, 5.2 |
| AC-ATT-004-6 | 5.1, 5.3b, 6.2 |
| AC-ATT-005-1 | 3.2 |
| AC-ATT-005-2 | 3.2, 3.3 |
| AC-ATT-005-3 | 3.2 |
| AC-ATT-005-4 | 3.2, 3.3, 5.7 |
| AC-ATT-005-5 | 3.2, 5.2, 5.7 |
| AC-ATT-005-6 | 3.2 |
| AC-ATT-005-7 | 3.2 |
| AC-ATT-005-9 | 2.4, 3.2 |
| AC-ATT-005-10 | 3.2 |
| AC-ATT-005-11 | 2.4, 3.2 |
| AC-ATT-005-8 | 3.2 |
| AC-ATT-006-1 | 0.3, 2.2 |
| AC-ATT-006-2 | 2.2 |
| AC-ATT-006-3 | 2.2 |
| AC-ATT-006-4 | 2.3 |
| AC-ATT-006-5 | 2.2 |
| AC-ATT-006-6 | 2.2 |
| AC-ATT-007-1 | 2.3 |
| AC-ATT-007-2 | 2.4 |
| AC-ATT-007-3 | 2.4 |
| AC-ATT-007-4 | 2.4 |
| AC-ATT-007-5 | 2.4 |
| AC-ATT-007-7 | 2.3 |
| AC-ATT-007-8 | 1.4b, 2.4 |
| AC-ATT-007-6 | 2.5 |
| AC-ATT-008-1 | 1.4, 5.2 |
| AC-ATT-008-2 | 1.4, 5.2 |
| AC-ATT-008-3 | 1.4, 5.2 |
| AC-ATT-008-4 | 1.4, 5.2 |
| AC-ATT-008-5 | 1.4, 2.5 |
| AC-ATT-008-6 | 1.4, 5.1 |
| AC-ATT-008-7 | 5.2, 6.2 |
| AC-ATT-008-8 | 5.2, 6.2 |
| AC-ATT-008-9 | 1.4b, 5.3 |
| AC-ATT-009-1 | 5.4 |
| AC-ATT-009-2 | 5.4 |
| AC-ATT-009-3 | 5.4 |
| AC-ATT-009-4 | 5.4 |
| AC-ATT-009-5 | 5.4, 5.7 |
| AC-ATT-009-6 | 4.1, 8.2 |
| AC-ATT-009-7 | 5.3, 5.4, 13.6 |
| AC-ATT-010-1 | 5.3, 6.2 |
| AC-ATT-010-2 | 5.3, 6.2 |
| AC-ATT-010-3 | 5.3, 6.2 |
| AC-ATT-010-4 | 5.3, 6.2 |
| AC-ATT-010-5 | 5.3, 6.2 |
| AC-ATT-010-6 | 5.3, 6.2 |
| AC-ATT-010-7 | 5.3, 6.2 |
| AC-ATT-010-8 | 5.3, 6.2 |
| AC-ATT-010-9 | 6.1, 6.2, 6.3 |
| AC-ATT-010-10 | 6.1, 6.2 |
| AC-ATT-010-11 | 5.3, 5.5, 6.3 |
| AC-ATT-010-12 | 5.3, 6.2 |
| AC-ATT-010-13 | 5.3, 6.2 |
| AC-ATT-010-14 | 5.2, 5.3, 6.2, 13.5 |
| AC-ATT-011-1 | 5.5, 5.7 |
| AC-ATT-011-2 | 5.5, 5.7 |
| AC-ATT-011-3 | 5.5, 5.7 |
| AC-ATT-011-4 | 5.5, 5.7 |
| AC-ATT-011-5 | 5.5, 5.7 |
| AC-ATT-011-6 | 5.5, 5.7 |
| AC-ATT-011-7 | 5.5, 5.7 |
| AC-ATT-011-8 | 5.5, 5.7 |
| AC-ATT-011-9 | 5.2, 5.7 |
| AC-ATT-011-10 | 5.2, 5.7 |
| AC-ATT-012-1 | 6.1, 6.3, 6.5 |
| AC-ATT-012-2 | 6.1, 6.3, 6.5 |
| AC-ATT-012-3 | 6.1, 6.3, 6.5 |
| AC-ATT-012-4 | 6.1, 6.3, 6.5 |
| AC-ATT-013-1 | 5.5, 6.3, 8.2 |
| AC-ATT-013-2 | 1.5, 5.5, 6.3 |
| AC-ATT-013-3 | 5.5, 5.6, 6.3, 6.4 |
| AC-ATT-013-4 | 7.1, 8.2 |
| AC-ATT-014-1 | 5.2, 6.2 |
| AC-ATT-014-2 | 5.2, 6.2 |
| AC-ATT-014-3 | 5.3, 6.2 |
| AC-ATT-014-4 | 5.3, 5.7, 6.5 |
| AC-ATT-015-1 | 5.5, 5.7, 6.3, 6.5 |
| AC-ATT-015-2 | 5.5, 5.7, 6.3, 6.5 |
| AC-ATT-015-3 | 5.5, 5.7, 6.3, 6.5 |
| AC-ATT-015-4 | 5.5, 5.7, 6.3, 6.5 |
| AC-ATT-015-5 | 5.5, 6.3, 8.2 |
| AC-ATT-016-1 | 5.7, 6.5 |
| AC-ATT-016-2 | 5.6, 6.4 |
| AC-ATT-016-3 | 5.6, 6.4 |
| AC-ATT-017-1 | 0.2, 8.1 |
| AC-ATT-017-2 | 8.2 |
| AC-ATT-017-3 | 4.1, 8.2, 13.2, 13.3, 13.4 |
| AC-ATT-017-4 | 8.2, 8.3 |
| AC-ATT-017-5 | 0.4, 5.3b, 6.2, 13.7 |
| AC-ATT-017-6 | 13.1, 13.2, 13.3, 13.4 |
| AC-ATT-017-7 | 13.2, 13.3, 13.4 |
| AC-ATT-017-8 | 13.1, 13.3b, 13.5 |
| AC-ATT-018-1 | 7.1 |
| AC-ATT-018-2 | 7.3 |
| AC-ATT-018-3 | 7.2 |

Task accounting update 2026-11-22: task 9.1 is now ticked on the user's manual result (verified counts: docs/progress.md, section File attachments physical result (iPhone Safari)). The earlier counts above (55 checked, 1 unchecked) are historical.
