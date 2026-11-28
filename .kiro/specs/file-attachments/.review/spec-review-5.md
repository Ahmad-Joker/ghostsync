# Spec Review 5: file-attachments

Reviewer: independent design-review subagent. Scope: `requirements.md`, `design.md` (revision 5, sections 1 to 19), `tasks.md`, the task brief and the repository at branch `feat/qr-transfer`, HEAD `34165cd` (`git status --short`: only untracked `.agents/`, `.review-artifacts/`, `.kiro/specs/file-attachments/`).
Revision review: the round 4 findings (`spec-review-4.md`, read only) are re-checked first. No existing review file was edited.

Verdict: **APPROVED** (0 HIGH, 0 MEDIUM, 1 NIT).

## Status of findings from spec-review-4
| # | Finding | Status | Evidence |
| --- | --- | --- | --- |
| 1 | HIGH: `slice(0,7)` peek breaks existing fakes and the 16 MiB pre-read check | Closed | design 10.2 now has three branches. A (size at most 16,777,216): one `arrayBuffer()`, zero `slice()`, header read from those bytes. B (16 MiB to 29,425,675): `typeof file.slice` checked first, absent gives `OversizedRaw` with no read, else only `slice(0,7)` and only a version 2 header continues. C: no read. This matches the repository: PatchBoard `session-controller.ts:424` and FieldLedger `session-controller.ts:322` run `file.size > DEFAULT_MAX_CAPSULE_BYTES` before `arrayBuffer()`, and the existing fakes provide only `size` and `arrayBuffer`. AC-ATT-010-1 and 010-2 observations and tasks 5.3 are rewritten accordingly. |
| 2 | MEDIUM: FieldLedger guards changed the version 1 path conditionally | Closed | design 10.2 decides it: the legacy `importFile` body is untouched, two dispatch statements are inserted, and refusals and generation checks use a private `attachmentPathBusy` for the new path only. AC-ATT-010-10 adds a HEAD-trace regression test. Matches the repository (FieldLedger has no `importPending` or generation counter; PatchBoard has both at lines 105, 463 and 535). |
| 3 | MEDIUM: unbounded rendering of untrusted references | Closed | `MAX_RENDERED_REFERENCES = 100`, `boundReferences`, overflow line, counts and validation unaffected; new AC-ATT-010-14 with a 3,000-reference case (U-ATT-40/41/51, E2E-ATT-16). |
| 4 | NIT: size bound for other version bytes | Closed | design 4.4 step 2. |
| 5 | NIT: obsolete `slice` spy | Closed | design 12 and AC-ATT-010-1. |

## Findings

### 1. NIT: Two test ids are used as shorthand
Where: requirements and tasks use `E2E-FL-ATT-02` and `E2E-FL-ATT-06`; design 12 defines them only as `-02` and `-06` in the FieldLedger list.
Fix: write the full ids in design 12 when the spec is next touched. No behavior impact.

## Checks performed
- Mechanical (script): 116 AC ids in `requirements.md`, every one present in `tasks.md`; every test id used in requirements and tasks is defined in the design except the shorthand above; `tasks.md` has 47 unchecked and 0 checked boxes; no local path, LAN address, TODO or TBD in the three files; all files end with exactly one newline.
- Byte layout and parse order (design 4.1 to 4.4): checks the 29,425,675 bound (11 + 65,536 + 8,388,608 + 20,971,520), size and manifest shape and length equality before the checksum, checksum before per-blob hashing, hashing before type validation, identity before any staging. Sizes are validated before payload allocation. Old readers get `UnsupportedVersion` because `readHeader` accepts version 1 only. Consistent.
- Atomicity: stage inside one lock, apply, rollback of only the added keys, flush after the lock; failure paths are tabulated (design 14). GC safety: no GC in v1, reference removal never deletes bytes, so shared content cannot be lost (D-ATT-7).
- Repository claims re-verified: `DB_VERSION = 1` in `packages/persist/src/idb.ts`; `PersistSession.collection()` asserts mutability and the Kit writes a schema meta key on first open (justifying the lazy-open rule); `decodeCapsule` checks `maxCapsuleBytes` first; both controllers' pre-read size check as above.
- Every MUST maps to a named PLANNED test with an exact observation (AC table in `tasks.md` and `requirements.md`).

## Verified Assumptions
Branch, HEAD, git status; capsule v1 envelope and limits; persist version and store layout; Kit meta key on open; PersistSession mutability assertion; controller pre-read size checks and guard inventory in both apps.

## Unverified / Wrong Assumptions
None found. All tests remain PLANNED; EV-PHYS stays NOT RUN.
