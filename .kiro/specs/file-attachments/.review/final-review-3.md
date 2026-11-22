# final-review-3

Verdict: APPROVED. No blockers.

Checked against requirements, design and tasks (file-attachments), using the recorded evidence plus spot checks.

- **Kit behavior:** `git diff packages/kit/src/collection.ts` shows `listResults` doing the same schema check up front and per id as before. `#resolve` is the unchanged tail of `getResult`. Fields use null-prototype objects, with first-seen id order and map key order. There is no cache or memo, and no API change. The `.d.ts` hashes are identical and the byte constants pass. The differential tests passed (149/149).
- **Allow-list:** `git status --short --untracked-files=all -- packages/kit` printed exactly `M collection.ts` and four `??` files (`list-results-bytes`, `-differential`, `-fresh`, `support/reference-collection`). The qr-transfer package is unchanged.
- **Timeouts and focus:** I ran the AC-ATT-017-2 git-grep patterns, plus `.only` and `.skip`, over the four Kit test files. The output was empty. I ran the same patterns over the six new app test files. The only match was `files.reduce((n, f) => ...)` in `hostile-review-fixture.ts` line 99, which is not a timeout.
- **App-level changes:** The owner-existence dedupe in `readKept` (`verify-import.ts`) and `AttachmentService.list` (`service.ts`) is per distinct owner within a synchronous read of an unchanged document. It gives results identical to the per-reference check.
- **AC-ATT-010-14:** The tests keep 3,000 references and at most 100 rendered rows, plus the `and 2900 more attachments not listed here` line, in both apps (unit and Chromium).
- **Tasks:** `tasks.md` has 56 checkbox lines, 53 checked. The open tasks are 9.1, 13.7 and 13.8. Tasks 5.2, 5.3, 6.2 and 13.1 to 13.6 are ticked, and 13.5 explicitly authorizes ticking 5.2, 5.3 and 6.2. 13.7 stays open because the Chromium suites ran once, not twice. 13.8 stays open because the requirements section 10 totals are not updated. 9.1 is open and EV-PHYS is NOT RUN in `docs/progress.md`.
- **Evidence:** All suites in the recorded run have exit code 0. AC-ATT-009-7 is honestly recorded as partial.
- **Not independently verified:** I did not rerun the suites. I also did not check `ac-evidence.md` line by line, and I did not compare the spec-review files byte for byte.
