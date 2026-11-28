# Spec review 7: file-attachments Kit performance amendment (correction pass after review 6)

I modified no file other than this record and `.agents/tasks/file-attachments/kit-gate.json`. I ran no tests. I read `packages/kit/src/collection.ts` (390 lines, working tree equals blob `100c596c...` of `34165cd`), `packages/kit/tsconfig*.json`, `vitest.config.ts`, `no-node-imports.test.ts`, `schema-recheck-all-ops.test.ts`, and the three spec files plus `docs/progress.md`. `git status --short -- packages/kit packages/qr-transfer` is empty now.

## Status of spec-review-6 findings

| # | Review 6 finding | Status | Evidence |
| --- | --- | --- | --- |
| 1 | MEDIUM, "strictly necessary" parenthetical | **Closed** | The phrase is gone. The allow-list (`collection.ts` + `list-results-differential/bytes/fresh.test.ts` + `tests/support/reference-collection.ts`) is word-for-word the same in requirements AC-ATT-017-3, D-ATT-23, the R-ATT-02b row, design 6.1 and design test list, tasks scope line and task 13.4, and `docs/progress.md` 2516. |
| 2 | MEDIUM, reference not buildable | **Closed** (feasible) | A verbatim copy compiles: the class has its `#` members inside it, imports are only `yjs` (type), `./adapter.js`, `./keys.js`, `./scalars.js`, `./types.js`, all leaf modules. `CollectionHost` is a two-method interface. `tsconfig.json` includes `tests/**/*.ts` (strict, `verbatimModuleSyntax`), the copy passes the same flags as `src`. `tsconfig.build.json` excludes `tests`, and `vitest` only collects `*.test.ts`, so the support file is neither built nor run. `no-node-imports.test.ts` scans only `src`. Blob hash `100c596c1b8ba0b6f83af0c57c4554566c879a67` is correct. Identical-on-unmodified-Kit gate is in AC-ATT-017-6, design 6.1 and task 13.2. |
| 3 | LOW, traversal | **Closed** | `for (const [key, value] of map.entries())`, one pass, per-call `Map`, `Object.defineProperty` null-prototype objects, no caching, "keys then reads" rejected. Yjs `keys()` and `entries()` iterate the same `_map` in insertion order and `entries()` yields the same value as `get()`, so record and field order are preserved. |
| 4 | LOW, validation assumption | **Closed** | Old code made 1 + N `#assertSchemaCompatible` calls (once in `listResults`, once per id inside `getResult`). The new design keeps N + 1, placed before each id's adapter calls. The assumption, the throwing `fromFields` and throwing `validate` cases, adapter call order and before/after update sha256 are in AC-ATT-017-6, design 6.1 and 13.2. |
| 5 | LOW, unproven practicality | **Closed in principle, defects in the checkpoint** | Task 13.3b and AC-ATT-017-8 exist, but see new findings 2 and 3. |
| - | "55 tasks, 12 unchecked" | **Closed** | I recounted `tasks.md`: 56 checkbox lines, 43 `[x]`, 13 `[ ]` (5.2, 5.3, 6.2, 9.1, 13.1, 13.2, 13.3, 13.3b, 13.4 to 13.8). Matches the text in `tasks.md` line 10 and `progress.md` 2518. |

## Findings

**1. MEDIUM. Allow-list verification command cannot show the stated result. (Caused by the latest correction.)**
- **Where:** `requirements.md` AC-ATT-017-3 "Verification" and the R-ATT-02b row; `design.md` 6.1 Verification (6); `tasks.md` 13.4.
- **Problem:** `tests/support/` is a new directory. Plain `git status --short -- packages/kit` collapses a wholly untracked directory to one line, `?? packages/kit/tests/support/`. The documents require "four untracked paths" including `packages/kit/tests/support/reference-collection.ts`. The check as written either reports the directory (a path not on the allow-list) or a reviewer must guess.
- **Correction:** In all four places replace the command with `git status --short --untracked-files=all -- packages/kit` and state the expected output exactly: one ` M packages/kit/src/collection.ts` line and four `?? ` lines for `tests/list-results-differential.test.ts`, `tests/list-results-bytes.test.ts`, `tests/list-results-fresh.test.ts` and `tests/support/reference-collection.ts`, and nothing else.

**2. MEDIUM. The performance checkpoint can measure the unmodified Kit. (Newly discovered; the checkpoint itself was added by the correction.)**
- **Where:** `tasks.md` 13.3b and 13.4; `design.md` 6.1 "Performance checkpoint"; AC-ATT-017-8.
- **Problem:** The diagnostic script "imports the built Kit". Task 13.1 builds the Kit before the edit, and the next `build` is in 13.4, after 13.3b. Unless 13.3b rebuilds, it measures the old `dist` and reports a quadratic result, which stops the work for a false reason (or, if a stale dist from another state is present, records meaningless numbers).
- **Correction:** Add to 13.3b, as its first step: "Run `pnpm.cmd --filter @ghostsync/kit build`, record sha256 of `packages/kit/dist/collection.js`, and show it differs from the 13.1 value while every `dist/*.d.ts` hash still equals 13.1. Measure only after this." Add the same sentence to design 6.1 Performance checkpoint.

**3. MEDIUM. "Impractical" is defined differently in the requirement and in design/tasks, and the extra clause is likely to fire. (Caused by the latest correction.)**
- **Where:** `requirements.md` AC-ATT-017-8 (30 s at N = 3,000, or ratio above 8 when N = 800 is at least 50 ms); `design.md` 6.1 and `tasks.md` 13.3b add "or building the 3,000-record document through `put` takes more than 5 minutes".
- **Problem:** The criterion and its implementation disagree, which is the conflict the correction was meant to remove. The extra clause also measures something the amendment does not change: `put` calls `#storedFields`, a full-map scan per call, so building 3,000 records through `put` is itself quadratic. From `progress.md` 2510 (about 8 s for 400 ids at about 2,800 keys, roughly 7 microseconds per visited key), 3,000 puts over an average of about 10,500 keys is about 220 s, close to the 300 s limit, so a stop that has nothing to do with `listResults` is plausible. The hostile capsule in 13.5 is imported, not built by `put`, so the build time does not bound the real scenario.
- **Correction:** Make the build time diagnostic only. Delete the 5-minute stop clause from design 6.1 and task 13.3b. Keep the definition exactly as in AC-ATT-017-8: impractical if N = 3,000 takes more than 30 s (median of three after one warm-up) or the 3,000/800 ratio exceeds 8 when the N = 800 time is at least 50 ms. State that the build may take several minutes, that the script is run with an explicit long command timeout, and that its build time is recorded next to the results.

**4. MEDIUM. "Large" differential case has no size bound, and the reference is quadratic. (Newly discovered.)**
- **Where:** `tasks.md` 13.2(b); `design.md` 6.1 Verification (1); AC-ATT-017-6.
- **Problem:** The reference copy keeps the old quadratic behavior (about 8 s at 400 ids per `progress.md` 2510). The default vitest timeout is 5 s and `tasks.md` and AC-ATT-017-2 forbid raised timeouts. A coder who sizes "large" at a few hundred ids hits the timeout and has no sanctioned fix.
- **Correction:** Add to 13.2(b): "The large case has at most 100 entity ids (reference runtime about 0.5 s). Each differential `it` must finish under the default 5 s timeout with no timeout override. The 3,000-record scale is covered only by the 13.3b diagnostic and 13.5."

**5. NIT. Schema-meta states are not in the named differential corpus. (Newly discovered.)**
- **Where:** `tasks.md` 13.2(b); AC-ATT-017-6.
- **Problem:** The corpus lists normal, malformed, incomplete, recovered, large, remote-merged, throwing adapters. The old code also throws for absent-but-incompatible, corrupt (non-string, unparseable, `null`) and mismatched meta, and for an empty incompatible collection. Existing `schema-recheck-all-ops.test.ts` (lines 79, 141) covers `listResults` mismatch against the new code, so behavior is protected, but the differential does not show reference-versus-new identity there.
- **Correction:** Add cases to 13.2(b): meta absent, meta non-string, unparseable, `null`, wrong schemaVersion, and an empty collection with incompatible meta; assert both classes throw the same message.

**6. NIT. Result equality for `fields` objects is unspecified. (Newly discovered.)**
- **Where:** `tasks.md` 13.2(b).
- **Problem:** `toEqual` ignores prototypes. The contract is a null-prototype object with definition-order keys.
- **Correction:** Add: "assert `Object.getPrototypeOf(fields) === null` on both sides, `Object.keys` arrays equal in order, and `toStrictEqual` on the result tuples."

**7. NIT. Stale cross-reference. (Previously unresolved, outside the six corrections.)**
- **Where:** `design.md` line 563, "a version 1 reference-carrying capsule test for AC-ATT-009-7 (task 10.5)".
- **Problem:** `tasks.md` has no task 10.5; this work is task 13.6, which is also what the AC mapping table says. `design.md` section 10.5 is an unrelated heading.
- **Correction:** Change "(task 10.5)" to "(task 13.6)".

**8. NIT. Line endings of the reference copy. (Newly discovered.)**
- **Where:** `tasks.md` 13.2(a).
- **Problem:** `core.autocrlf=true` on this machine. The sha256 of `git show` output (LF) and the written file may differ if the file is saved with CRLF, which would make the recorded "extracted text" hash and the `git diff --no-index` output noisy.
- **Correction:** Add: "Write the file with LF endings and record the sha256 of the extracted text and `git diff --no-index --ignore-cr-at-eol` output; the diff must show only the header comment and the four import specifiers."

## Verified assumptions
- `listResults` cost is O(ids x entries): `#entityIds()` scan, then `getResult` per id calls `#storedFields`, a whole-map scan.
- Equivalence of the planned single pass: same key filter (`startsWith(prefix)`, `parseFieldKey` defined, `parsed.collection`), first-seen id order, field definition order, null-prototype `defineProperty` objects. Differences in host `recordsMap()` call counts have no observable effect when adapters do not mutate the document, which is the stated and tested assumption.
- `dist/*.d.ts` remains unchanged with a private `#` helper (a single `#private` marker is emitted).
- Callers use only the public signature: `attachments/src/service.ts:89`, `verify-import.ts:48`, `persist/src/session.ts:346`, both apps' read-models and write modules. No path in the 3,000-reference scenario calls Kit `list()`.
- AC count: 119 defined, 119 mapped in `tasks.md`, none missing, none extra, no mapping to a nonexistent task. AC-ATT-017-6 maps 13.1 to 13.4, 017-7 maps 13.2 to 13.4, 017-8 maps 13.1, 13.3b, 13.5, 009-7 maps 13.6.
- AC-ATT-010-14 still states 100 rows and 3,000 references; tasks 5.2, 5.3, 6.2, 9.1 are `[ ]`; EV-PHYS is NOT RUN; no existing test is edited; `qr-transfer` unchanged.

## Unverified or wrong assumptions
- The estimate that building 3,000 records through `put` takes about 220 s is derived from a 400-record figure, not measured (finding 3).
- That `fromFields` and `validate` do not mutate the document is stated and tested only through throwing adapters; no case exercises a mutating adapter. This is acceptable because the assumption is declared.
- The practical outcome of the optimization at N = 3,000 is unmeasured by design and is gated by 13.3b.

## Verdict
Four MEDIUM findings (1 to 4) and four NIT findings. `kit-gate.json` verdict: NOT_APPROVED.
