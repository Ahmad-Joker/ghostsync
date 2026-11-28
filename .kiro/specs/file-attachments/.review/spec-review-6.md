# Spec review: file-attachments Kit performance amendment

I changed no files. `git diff --name-only -- packages/kit packages/qr-transfer` is empty. I ran no tests, so the Kit source claims below come from reading the code.

## Findings

**1. MEDIUM. `requirements.md`, AC-ATT-017-3 (amended text).**
- **Problem:** The criterion allows "a behavior-identical internal optimization of `Collection.listResults` in `packages/kit/src/collection.ts` (plus only what is strictly necessary inside the Kit to remove its repeated traversal of the records map)". That parenthetical lets any other Kit file change on the author's judgment of "strictly necessary".
- **Conflict:** Design 6.1 says only `collection.ts` plus three new tests may change. Task 13.4 and R-ATT-02b check exactly that list.
- **Why it matters:** The same criterion says "any other diff fails", so the two statements contradict each other.
- **Fix:** Delete the parenthetical and name the allowed file set. Suggested wording: "The ONLY permitted `packages/kit` diff is `src/collection.ts` (the `listResults` optimization and a private helper shared with `getResult`) plus new files `tests/list-results-differential.test.ts`, `tests/list-results-bytes.test.ts` and `tests/list-results-fresh.test.ts`. Any other `packages/kit` path fails this criterion."

**2. MEDIUM. `design.md` 6.1 Verification (1), `tasks.md` 13.2, `requirements.md` AC-ATT-017-6.**
- **Problem:** The differential reference is "the verbatim pre-change algorithm kept in the test". In `collection.ts` that algorithm uses `#entityIds`, `#storedFields` and `#assertSchemaCompatible`, which are private `#` members. A test cannot call them, and after 13.3 the original `listResults` no longer exists.
- **Why it matters:** The spec doesn't say how the reference is built. A reference that calls the already-optimized shared helper would be vacuous.
- **Fix:** Add this sentence to 6.1 and 13.2: "The reference is a verbatim copy of the pre-change `Collection` class, taken from `git show 34165cd:packages/kit/src/collection.ts`. It is stored as a test-local file and constructed over the same `CollectionHost` and adapter as the optimized class. It must not call any code shared with the optimized path. 13.2 must show the differential test passing with both copies on the unmodified Kit, where they are identical."

**3. LOW. `design.md` 6.1 Change; `tasks.md` 13.3.**
- **Problem:** The plan reads `map.entries()` "or keys then reads". The two forms are equivalent for a Y.Map, but the spec should pick one.
- **Fix:** Use `for (const [key, value] of map.entries())`, with `value` taken at that point. In the old code, `#storedFields` read `map.get(key)` during its own scan, and the two give the same values in a synchronous call.

**4. LOW. `design.md` 6.1 Constraints.**
- **Problem:** The old `listResults` called `getResult` per id, which called `#assertSchemaCompatible` again each time. The plan calls it once.
- **Assessment:** This is equivalent only if `adapter.fromFields` and `adapter.validate` cannot mutate the document. The Kit's adapters are pure, so the risk is theoretical.
- **Fix:** State the assumption explicitly, and cover it with one differential case using a throwing `fromFields` adapter.

**5. LOW. `tasks.md` 13.3 to 13.5.**
- **Problem:** The claim that this change makes the 3,000-reference case practical is unproven. Other paths could dominate the runtime, such as `list()`, `#storedFields` on `put`, or the `verify-import` and `AttachmentService.list` sorting. The amendment forbids any further Kit change.
- **Fix:** Add a step to 13.3: "Before 13.5, record the Kit-level `listResults` runtime on a 3,000-reference document. If it is still not practical, stop and report instead of widening the Kit change."

## Verified Assumptions
- **Cause confirmed.** In `collection.ts`, `listResults` (line 331) iterates `#entityIds()` and calls `getResult(id)` for each id. `getResult` calls `#storedFields(id)`, which scans the whole map, so the cost is O(ids × entries).
- **Ordering preserved.** `#entityIds()` returns a `Set` in first-seen order, and a single pass grouped by `Map` keeps the same order.
- **Field order within a record preserved.** `#storedFields` builds a null-prototype object with `defineProperty` in map key order, and a grouped pass in the same order gives identical objects.
- **Behavior details the helper must keep:**
  - the `absent` branch, which is unreachable from `listResults` but must stay in `getResult`
  - the `try/catch` that turns a failure into the `invalidRecord` result with `id`, `fields` and `cause`
  - `fromFields` followed by `validate`
- **Serialization unaffected.** `listResults` is read-only, and `keys.ts`, `replica.ts` and `index.ts` are not touched.
- **Declaration file unchanged.** A private `#` helper adds no declaration entry beyond the existing `#private` marker, so `dist/*.d.ts` can stay byte-identical.
- **Callers unaffected.** Every `listResults` caller in `attachments`, `persist` and both apps goes through the public signature.
- **No stale caching.** The plan uses per-call locals only, and AC-ATT-017-7 has a freshness test and a diff review (U-ATT-62, R-ATT-08).
- **Test access.** `fieldKeyPrefix`, `parseFieldKey` and `collectionId` are exported from `keys.ts`. `CollectionHost` is an interface a test can implement.
- **AC count and mapping.** `requirements.md` has 118 unique AC ids. Every one appears in a `tasks.md` mapping row, with none missing.
- **Mapping rows.** `AC-ATT-017-6` maps to 13.1 to 13.4 and `AC-ATT-017-7` maps to 13.2 to 13.4.
- **Task state.** Tasks 5.2, 5.3, 6.2 and 9.1 are still `[ ]`, and 13.1 to 13.8 are all `[ ]`. 5.3b is `[x]` from the earlier audit.
- **AC-ATT-010-14 not relaxed.**
  - The requirement text and the traceability row still say 100 rows and 3,000 references.
  - The design Non-goals line and the tasks 13.5 text say the same.
  - The status stays PARTIAL until 13.5 passes.
- **Historical text preserved.**
  - The amendment adds dated notes ("Amended 2026-11 closeout: Kit performance exception") rather than overwriting.
  - They appear in the original AC-ATT-017-3 wording, D-ATT-8, the design Overview and section 6 and its Kit row, the D-ATT-18 text, and the tasks Scope line.
  - The old R-ATT-02 PASS row is kept and a separate R-ATT-02b row is added.
  - Traceability is annotated with the PARTIAL status.
- **IDs.** AC-ATT-017-6, AC-ATT-017-7 and D-ATT-23 avoid renumbering the existing 017-4, 017-5 and D-ATT-22.
- **Scope.** `qr-transfer` stays unchanged, there is no new dependency, and runtime is diagnostic only with no timing assertion.

## Unverified or wrong assumptions
- The claim that the optimization makes 3,000 references practical is untested (finding 5).
- "Verbatim reference in the test" is not feasible as written because of private members (finding 2).
- The tasks note says "55 tasks, 12 unchecked" with muddled arithmetic ("11 audited earlier plus 9.1 and the 8 new, minus the 4 already open"). I did not recount it. The count is not load-bearing, but the author should correct it when the spec is revised.

## Verdict
Two MEDIUM findings (1 and 2) and three LOW findings.

VERDICT: NOT APPROVED
