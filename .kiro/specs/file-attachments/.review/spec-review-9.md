VERDICT: APPROVED

# Spec review 9: file-attachments, correction round 9

Branch is `feat/qr-transfer`. HEAD is `34165cd3fd73b71359f04af1270076235813b206`. I edited no files and created none under `packages/kit`. Every temp artifact lived under `$env:TEMP` and was deleted.

## Review-8 findings

| Review-8 finding | Status |
| --- | --- |
| 1. `git grep` ran without `--untracked` and missed timeout forms (MEDIUM) | **Closed.** Details under check 1. |
| 2. Proof (c) did not say which file to hash (LOW) | **Closed.** Details under check 2. |
| 3. "Exactly" wording depended on the order of the listed lines (LOW) | **Closed.** Details under check 3. |

## Check 1: the timeout-override grep

I extracted the command text from task 8.2 and ran it with `Invoke-Expression` in PowerShell. The run was in a throwaway git repo under `$env:TEMP` that had the four exact allow-listed paths.

- **Exit codes:**
  - With the four paths absent, it printed nothing and exited 1.
  - With the four clean files present, it printed nothing and exited 1.
  - A path outside the repo exited 128.
- **`--untracked`:** The command found seeds in the untracked files. Plain `git grep` on the same files returned exit 1 with no output.
- **Detection classes:** All of these were hit: `test('x', () => {}, 5000)`, `it('y', () => {}, 5_000)`, `{ testTimeout: 1 }`, bare `setConfig(`, `vi.setConfig(`, `{ timeout: 5000 }` and `}, 10_000 );`.
- **Verbatim reference file:** I ran the same four patterns on `git show 34165cd:packages/kit/src/collection.ts`. It had no hits (exit 1). So the check cannot fail on the verbatim reference copy.
- **Path spelling:** The four allow-listed paths are spelled identically in requirements.md, design.md, tasks.md, the proof file and `docs/progress.md`.
- **Proof file:** It is accurate. Its patterns, seed lines and exit codes match what I observed.

## Check 2: the 13.3b proof (c) chain

I ran the described chain in a temp script outside the repo.

- `packages/kit/package.json` has `type: module`, `main` and `module` set to `./dist/index.js`, and `exports["."]` with only `types` and `import`.
- `dist/index.js` line 10 has `export { CollectionImpl, IncompleteRecordError } from "./collection.js"`.
- Plain `createRequire(...).resolve("@ghostsync/kit")` threw `ERR_PACKAGE_PATH_NOT_EXPORTED`, as the spec says.
- `createRequire(<repo>/packages/attachments/package.json).resolve.paths("@ghostsync/kit")` listed `packages/attachments/node_modules` first, and the pnpm link exists there. The repo root has no `node_modules/@ghostsync`, so `import.meta.resolve` from `.agents/` would not work.
- `realpathSync` followed by `exports["."].import` gave the absolute `dist\index.js`. `dist\collection.js` sits beside it and I hashed it.
- Importing both file URLs gave `CollectionImpl` from the entry `===` `CollectionImpl` from `collection.js`, which printed `true`.
- Task 13.3b, design 6.1 (line 310) and AC-ATT-017-8 all state the same chain. All three explicitly reject a hash of `src/collection.ts`.

## Check 3: the status check as an unordered set

I ran the 13.4 one-liner and variants against it.

| Input | Result |
| --- | --- |
| Current tree (0 lines) | `False` |
| The five expected lines, shuffled | `True` |
| One line duplicated | `False` |
| One extra `??` line | `False` |
| One line replaced by a different path | `False` |
| `MM` instead of ` M` | `False` |
| Empty or `$null` actual | `False` |

Task 13.4, design 6.1 item (6), AC-ATT-017-3 and the R-ATT-02b row all say the same thing.

## Check 5: counts and unchanged items

- **Tasks:** 56 total, 43 checked, 13 unchecked, recounted from `tasks.md`.
- **ACs:** 119 are defined in requirements.md. 0 are unmapped in tasks.md and 0 are used in tasks.md without being defined.
- **Spec reviews:** The SHA-256 of `spec-review-1.md` to `spec-review-8.md` equals the eight saved values in `spec-review-hashes-before-round9.txt`.
- **AC-ATT-010-14:** It is unchanged at 100 rendered rows (`MAX_RENDERED_REFERENCES = 100`). The 3,000-reference hostile capsule is still in place.
- **Task 9.1** is still `[ ]` and **NOT RUN**. EV-PHYS is still NOT RUN.
- **`packages/kit`:** `git status --short --untracked-files=all -- packages/kit` returned 0 lines.

## New findings

All three are NITs and do not block. Per the verdict rule, 0 HIGH plus 0 MEDIUM gives APPROVED.

1. **NIT, newly discovered. Affected section: tasks.md 13.4.**
   - **Problem:** After "Also run the task 8.2 `git grep --untracked` timeout check…", a leftover fragment follows: "(ignored files such as `dist` … collapse to one `?? packages/kit/tests/support/` line), `git diff --name-only -- packages/kit` lists only…". The parenthesis is orphaned, and the sentence's meaning changes mid-clause.
   - **Classification:** Wording defect, non-blocking.
   - **Correction:** End the sentence after "(prints nothing, exit 1)." Then start a new one: "Ignored files such as `dist` do not appear in this command. `git diff --name-only -- packages/kit` lists only `packages/kit/src/collection.ts`, and `git diff --name-only -- packages/qr-transfer` is empty."

2. **NIT, newly discovered. Affected sections: tasks.md 13.3b, AC-ATT-017-8, design 6.1.**
   - **Problem:** The text says `resolve.paths(...)` is used "to find the directory holding `@ghostsync/kit`". But `resolve.paths` returns candidate `node_modules` directories, not the one holding the link.
   - **Classification:** Wording imprecision, non-blocking.
   - **Correction:** Add "iterate the returned paths and take the first `p` for which `fs.existsSync(path.join(p, '@ghostsync', 'kit'))` is true, then call `fs.realpathSync` on it". My probe used exactly this and it worked.

3. **NIT, newly discovered. Affected section: the timeout pattern set (task 8.2, AC-ATT-017-2, timeout-check-proof.md).**
   - **Problem:** The user-mandated pattern `\{[[:space:]]*timeout[[:space:]]*:` detects only an object whose first key is `timeout`. Two forms are not detected: `{ retry: 0, timeout: 5000 }` and a third argument written as an expression such as `5 * 1000`. I confirmed both pass the check with no hit. Limits that mixed-case or multiline forms cannot be caught are already documented for the line-based command.
   - **Classification:** Optional hardening, no scope change.
   - **Correction:** Add `-e 'timeout[[:space:]]*:'` and `-e ',[[:space:]]*[0-9][0-9_]*[[:space:]]*[*+/-]'`, and rerun the seed proof. Alternatively, record "any non-first-key `timeout:` is covered by the R-ATT-04 diff review" in `timeout-check-proof.md`. The mandated patterns stay as the minimum.

## Verified assumptions

- `--untracked` is required, and it works in PowerShell with single-quoted patterns and no escaping.
- Exit codes are as documented: 1 for no match, 0 for a hit and 128 for an error.
- The Kit is ESM, with `exports` limited to `types` and `import`, and `dist` is built.
- The chain from `dist/index.js` to `dist/collection.js` is real, feasible and unambiguous apart from NIT 2.
- The set check is order-insensitive, and an empty output fails it.
- No file under `packages/kit` exists. Nothing is staged.

## Unverified assumptions

- The four test files and `checkpoint-13-3b.mjs` do not exist yet. So the 13.2, 13.4 and 13.3b commands are proven only on seeded stand-ins. They are not yet proven on the real files, which is expected for a spec-only stage.
- The `H_build` equality and the 13.1 hash difference cannot be checked until 13.1 and the Kit change exist.
