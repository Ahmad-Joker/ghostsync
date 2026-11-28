# Spec Review 8: file-attachments Kit performance amendment

Verdict: NOT APPROVED (1 MEDIUM, 2 LOW).

Of the eight review-7 corrections, seven are fully closed. The eighth, the bounded-test rule (finding 4), is closed in the text but cannot be verified (new finding 1).

No files were edited and no builds or tests were run. Only read-only git, hash and search commands were used.

## Review-7 findings

| # | Correction | Status |
|---|---|---|
| 1 | Kit path verification | Closed |
| 2 | Checkpoint build ordering | Closed |
| 3 | Single practicality threshold | Closed |
| 4 | 100-id differential cap, no timeout overrides | Closed in text, but see new finding 1 |
| 5 | Six schema-meta cases | Closed |
| 6 | Strict equality | Closed |
| 7 | Stale task reference | Closed |
| 8 | LF reference copy and diff check | Closed |

- **1 (Kit path verification):** The `git status --short --untracked-files=all -- packages/kit` command and its expected output are the same in requirements, design, tasks and `docs/progress.md`. The `dist` folder is git-ignored.
- **2 (Build ordering):** Task 13.3b starts with `pnpm.cmd --filter @ghostsync/kit build`. It then proves the `dist/collection.js` hash differs, every `.d.ts` hash is unchanged, and the freshly built file was loaded. The 8 `.d.ts` files in `dist` match the spec.
- **3 (Threshold):** There is one threshold, identical in AC-ATT-017-8, design 6.1 and task 13.3b. The put-construction stop rule is withdrawn, and the command timeout is 1,800,000 ms.
- **4 (Differential bounds):** Every case is capped at 100 ids on the default 5 s timeout. The Kit `vitest` config sets no timeout.
- **5 (Schema-meta cases):** The six case descriptions match the real `#assertSchemaCompatible` messages, `cause` presence and plain `Error` class in `collection.ts`.
- **7 (Task references):** The old "task 10.5" is gone. The AC-ATT-009-7 reference now says task 13.6, and every `task N.N` citation in the three spec files points to a real task.
- **8 (Reference copy):** The extracted source is 14,561 bytes. Its normalized SHA-256 is `73b5628718e857406697c667493dc1fee45fed90ac3defcb3993caa42d4bdac9`, and the blob id is `100c596c1b8ba0b6f83af0c57c4554566c879a67`. Both equal the spec values, and the four import specifiers match the source.

## Other checks

- **Task counts:** 56 tasks, 43 checked, 13 unchecked, recounted from `tasks.md`.
- **AC mapping:** 119 of 119 acceptance criteria are mapped, with none missing or extra.
- **Unchanged items:** Task 9.1 is open and EV-PHYS is NOT RUN. AC-ATT-010-14 is unrelaxed at 3,000 references and at most 100 rows. The Kit allow-list is not widened.
- **Review records:** The hashes of `spec-review-1.md` through `spec-review-7.md` match the baseline file.

## New findings

### Finding 1: MEDIUM (previously unresolved, affects correction 4)

- **Affected sections:** requirements.md line 759 (AC-ATT-017-2); tasks.md task 8.2.
- **Classification:** Verification command defect. The no-timeout-override check can pass vacuously.
- **Problem:** The AC-ATT-017-2 check uses plain `git grep` over added test files. That command skips untracked files, so it passes for the new Kit tests even if they override timeouts. Confirmed in the repo: tracked-only returns 0 files and `--untracked` returns 5. The pattern also misses numeric third-argument timeouts and `testTimeout`/`setConfig`.
- **Exact correction:** Use `git grep --untracked` on the four named files with a broader pattern covering numeric third-argument timeouts, `testTimeout`, `setConfig`, `vi.setConfig` and `{ timeout` options, and require it to print nothing.

### Finding 2: LOW (caused by the latest correction)

- **Affected sections:** tasks.md task 13.3b proof (c).
- **Classification:** Ambiguous verification step.
- **Problem:** Proof (c) says to re-hash "the file it actually loaded". That does not say which file, because `dist/collection.js` is loaded transitively from `dist/index.js`.
- **Exact correction:** Name the resolution path. For example, resolve `@ghostsync/kit` to `dist/index.js` and hash `dist/collection.js` next to it.

### Finding 3: LOW (newly discovered)

- **Affected sections:** tasks.md task 13.4; design.md section 6.1.
- **Classification:** Inconsistent ordering with "exactly" wording.
- **Problem:** Task 13.4 and design 6.1 list the four `??` paths in a different order from what git prints and from requirements. The text says "exactly".
- **Exact correction:** State the sorted order that git prints, or say the lines are compared as a set.

VERDICT: NOT APPROVED
