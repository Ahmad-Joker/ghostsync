# PatchBoard

Offline kanban board built on GhostSync Kit. One shared board, three fixed columns (To do, Doing, Done), and
cards with a title and optional notes. Cards can be added, edited, moved between columns, reordered and
deleted. Every control works from the keyboard (native buttons). Drag-and-drop is not part of the MVP.

## Build and run

The app consumes the BUILT public entries of the shared packages, so build them first (from the repo root):

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd -F @ghostsync/kit build
pnpm.cmd -F @ghostsync/capsule build
pnpm.cmd -F @ghostsync/persist build
pnpm.cmd -F @ghostsync/patchboard build
pnpm.cmd -F @ghostsync/patchboard preview   # http://localhost:4339
```

Checks: `typecheck`, `test` (unit and property tests), `test:dist` (after `build`), `test:e2e` (real Chromium,
serves the built `dist`).

## Data model

- The board ID is the document ID used by the Kit, Persist and Capsule. Each browser profile keeps its own
  stable replica ID per board in `localStorage`.
- Each card is its own record with three string fields: `title` (1 to 120 characters), `notes` (0 to 2000,
  `""` when empty) and `placement`.
- `placement` holds the column and the position together: `<column>|<8-digit position>`, for example
  `doing|00001024`. Columns are `todo`, `doing`, `done`; positions run from `00000001` to `99999999`.
  Within a column, cards sort by position, then by card ID.
- A move or reorder reads the current stored card by ID and changes only `placement`. A title or notes edit
  changes only the fields that were edited and keeps the current placement.
- Stored fields PatchBoard does not know are ignored when reading and removed by the next write to that card.

## Merging

The Kit merges per field. Changes to different fields of a card, or to different cards, are both kept. If two
people change the same field of a card while offline, one of the two values is kept; which one is not decided
by clock time. Two concurrent moves of the same card give one placement and never a duplicate card.

Observed Kit behavior (characterization, 2026-11-14, baseline `690cffd`): a card that was deleted on one device
and edited or moved on another came back on both devices as a "Conflicted or incomplete card" holding only the
edited field. Use "Restore card" or "Discard card" to repair it. Nothing is repaired automatically.

## Offline use

- The first visit must be online. The app reports "Ready to work offline." only after the service worker
  controls the page and its precache is complete.
- Offline use needs HTTPS or localhost. Root hosting is the supported layout.
- Edits save to this device (IndexedDB). The save indicator shows the real save state.

## File transfer

"Export capsule (.gscap)" downloads the whole board. "Import capsule file (.gscap)" merges a capsule into the
open board. Capsules for another board or another app are rejected and nothing is changed.

Capsule files are integrity-checked: a checksum detects corruption. They are not authenticated: a checksum does
not prove who sent a file.

## Out of scope

Drag-and-drop, QR transfer, conflict history, card archiving, multiple boards per view, accounts and
authentication.

## Attachments

Attach files to a card while adding or editing it ("Attach files", a real file picker). Each card shows "1 attachment" or "N attachments" and lists them with "Download attachment: <name>" and "Remove attachment: <name>" (confirmed; removes the reference only). Attachments move between devices inside the exported `.gscap` file.

QR does not carry attachments. If a board has any attachment, however small, the QR control is replaced by this explanation next to the file export: "This update contains attachments, so it must be shared as a .gscap file. QR sharing is available for updates without attachments." Boards without attachments keep the existing QR behavior (limit 1,232 capsule bytes).

Importing a capsule that contains attachments opens a review first. Attachment-free capsules import straight away, as before.
### Supported types and limits

Allowed: PNG, JPEG, WebP, PDF, plain text, Markdown, CSV, JSON, DOCX, XLSX, PPTX. Rejected: executables, scripts, HTML, SVG, JavaScript, shell files, installers, macro-enabled Office files, archives (ZIP, RAR, 7z) and files whose content does not match their extension. Each file is checked by content, not only by name.

Limits: 5 MB per file, 20 attachments per board, 20 MB of attachment data in one exported capsule. In the app, "MB" means 1,048,576 bytes. Limits are checked before the file is read. A rejected file shows its reason next to it and is never dropped silently.

### Trust and security

Attachments can contain unsafe content. A capsule's checksum shows it was not corrupted; it does not prove who created it, and capsules are not encrypted. GhostSync does not scan files for malware. Before a capsule with attachments is applied, the app shows a review (each file name, type and size, the number of files, the total size and the destination board) with Import and Discard. Nothing is applied until you choose Import. Import only files you expected. Imported files are never opened automatically and are never executed. Names are sanitized, text is shown as text, HTML and SVG are not rendered, and there are no previews in this version. Downloads use a temporary Blob URL that is revoked afterwards.

### Storage and removal

Attachments stay on this device, in IndexedDB, until you export a `.gscap` file. File bytes are stored once per SHA-256 and the board data keeps only a small reference. Removing an attachment in the app removes the reference only; the stored bytes stay on the device, because another record may use the same file. This version has no "Free up space" action. To free the space, clear this site's data in the browser (Safari: Settings > Safari > Advanced > Website Data; Chrome and Edge: site settings > Clear data). That deletes every board, incident and attachment stored by this site on this browser, so export a `.gscap` file first.

### Backward compatibility

Capsules without attachments are unchanged: same bytes, same import, same eligibility. A capsule with attachments uses a newer format (version 2) that older builds reject as unsupported. After a device has opened the new build, its database is at version 2 and an older cached build cannot open it until the page is reloaded to the new version. If a capsule arrives with references but without the files, the attachments show as unavailable until the full capsule is imported.

### Known limitations

No encryption or sender authentication. No malware scanning. No image previews. No automatic cleanup of unreferenced files. A board can pass 20 references by merging; export then asks you to remove some. Capsules with attachments can reach about 29 MiB in memory, which may be heavy on small phones. iOS Safari behavior for the file picker, downloads to Files and memory is not verified (EV-PHYS: NOT RUN; see `docs/attachments-physical-test.md`).
