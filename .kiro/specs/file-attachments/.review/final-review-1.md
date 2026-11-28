# Final review 1: file-attachments

Verdict: APPROVED. No blockers. Based on the recorded evidence in `.agents/tasks/file-attachments/final-record.md` and spot greps. The suites were not re-run.

## Checks (brief FINAL REVIEW STEP)
- Git state: branch `feat/qr-transfer`, HEAD `34165cd`. `git diff --cached --name-only` is empty. Nothing is committed.
- Changed files: every modified file belongs to capsule, persist, attachments, PatchBoard, FieldLedger, `docs/progress.md` or `pnpm-lock.yaml`. None is unrelated.
- Generated output: the candidate set (untracked files excluding `.agents/` and `.review-artifacts/`) has no dist, test-results, playwright-report or screenshots. The only `.gscap` files are the six checked-in goldens in `packages/capsule/tests/fixtures/golden/`.
- Local-only directories: `.agents/` (including screenshots) and `.review-artifacts/` show as untracked and are not gitignored. They must stay out of any commit. Do not use `git add -A`.
- Secrets, paths, IPs: the recorded scan found none in candidate files. A spot grep of untracked files for `192.168.` and `C:\Users` found nothing.
- QR and existing tests: the recorded runs are all exit 0. The qr-transfer package is unchanged at 10 files / 90 tests. Every baseline count is contained in its new count (PatchBoard 273 to 312, FieldLedger 137 to 174, capsule 120 to 235, e2e 80 to 101 and 49 to 72).
- Golden byte identity: `packages/capsule/tests/golden-compat.test.ts` checks six goldens, their recorded length and SHA-256, and byte-identical re-encoding. `manifest.json` records headCommit 34165cd and "generated from pre-change code".
- Theme copies: both `ghostsync-theme.css` files have SHA-256 `E857935357385902936546EDBD6AE23660236AF01BE6BB4F80183E46FF973008`. I re-hashed them.
- Test weakening: the added diff lines contain no `.only`, `.skip`, `.fixme`, retries or raised timeouts. The only removed assertion is in `no-node-imports.test.ts`. It is replaced by the same check with `@ghostsync/attachments` added to the allowed runtime dependencies. This follows from the intended new dependency and does not weaken the test. The vitest config changes only exclude the new dist test from the unit run, which matches how the existing dist tests are handled.
- Atomic import: `attachments-import.test.ts` covers sink rollback and rollback failure. `attachment-import-review.test.ts` in both apps covers a tampered capsule (board or incident and store unchanged) and a held review with nothing applied.
- Missing blob: `attachment-controller.test.ts` in both apps covers missing and corrupted content. Download returns "unavailable", no download happens, and the view marks the attachment unavailable.
- Security greps:
  - `innerHTML` appears in source only in `ui/icon.ts` (static SVG icon markup) and in comments. No imported data reaches it.
  - HTML and SVG rejection tests exist in `packages/attachments/tests/types-rejected.test.ts`.
  - Blob URLs are created only in `packages/attachments/src/browser.ts` and the existing export helpers. All of them are revoked, and `download.test.ts` asserts one revoke per create.
  - `attachment-source-safety.test.ts` in both apps forbids img and createObjectURL in the UI.
- EV-PHYS: NOT RUN. `docs/attachments-physical-test.md` lists the steps as NOT RUN and `tasks.md` 9.1 is unticked.

## Non-blocking notes
- `tasks.md` leaves unticked 0.4 and 5.3b (pre-feature board and incident fixtures, `lazy-attachments.test.ts`) and 5.2, 5.3, 5.4, 5.7, 6.1, 6.2, 7.4. The final record states these are partly covered or not done. The brief's byte-identity requirement is met by the checked-in goldens, so this does not block. Record it honestly as a known gap. The "opening an attachment-free doc writes nothing" check is not proven by a dedicated test.
- `docs/progress.md` already had local paths in older sections, before this work. The new section has none.
