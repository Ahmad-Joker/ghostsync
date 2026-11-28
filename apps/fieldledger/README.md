# FieldLedger

Offline incident reporting built on the GhostSync Kit, Persist and Capsule packages. One incident
workspace: incident details plus a checklist where every item is its own mergeable record.

## Commands (run from the repo root, use `pnpm.cmd` on Windows PowerShell)

```
pnpm -F @ghostsync/kit build
pnpm -F @ghostsync/capsule build
pnpm -F @ghostsync/persist build
pnpm -F @ghostsync/fieldledger typecheck
pnpm -F @ghostsync/fieldledger test          # unit + property tests (Vitest)
pnpm -F @ghostsync/fieldledger build         # production build into apps/fieldledger/dist
pnpm -F @ghostsync/fieldledger test:dist     # scan dist (after build)
pnpm -F @ghostsync/fieldledger test:e2e      # real Chromium, serves dist on port 4329
```

## How it works

- Join an incident by ID (trimmed, lowercased, 3 to 64 chars of `[a-z0-9._-]`). Each browser
  profile generates a replica ID once per (profile, document), stored in `localStorage`.
- Data is saved to IndexedDB through `@ghostsync/persist`. The save indicator reflects the real
  session state; "Saved locally" appears only when the session is `saved` with a confirmed sequence.
- Share work as `.gscap` files (Export / Import). Capsules are integrity-checked: a checksum
  detects corruption but does NOT authenticate the sender.
- If a capsule merges but saving fails, the app says so and offers Retry save and Download backup capsule.

## Offline

A service worker (adapted copy of the Persist harness plugin, cache prefix
`ghostsync-fieldledger-`) precaches the shell. The app shows "Ready to work offline" only when the
worker controls the page and the precache is complete. The first visit must be online.
A new worker waits until the user chooses "Update now" (pending edits are flushed first).
Service workers need HTTPS or `localhost`.

## Hosting

The MVP contract requires hosting at the origin root (`/`). The build uses `base: "./"`, so all
URLs are relative and the worker scope is relative; sub-path hosting also works and has an optional
extra test, but it is not required.

## Not in this milestone

QR transfer, PatchBoard, GhostSync Studio, schema editor.

## Evidence attachments

Attach supporting files to the incident in the Evidence section ("Attach files"; create the incident details first). Evidence is attached at incident level, not per checklist item. The count and list show each file with Download and a confirmed Remove (reference only). FieldLedger shares by `.gscap` file only, so attachments travel inside the exported file; there is no QR here.

Importing a capsule that contains attachments opens a review first. Attachment-free capsules import straight away, as before.
### Supported types and limits

Allowed: PNG, JPEG, WebP, PDF, plain text, Markdown, CSV, JSON, DOCX, XLSX, PPTX. Rejected: executables, scripts, HTML, SVG, JavaScript, shell files, installers, macro-enabled Office files, archives (ZIP, RAR, 7z) and files whose content does not match their extension. Each file is checked by content, not only by name.

Limits: 5 MB per file, 20 attachments per incident, 20 MB of attachment data in one exported capsule. In the app, "MB" means 1,048,576 bytes. Limits are checked before the file is read. A rejected file shows its reason next to it and is never dropped silently.

### Trust and security

Attachments can contain unsafe content. A capsule's checksum shows it was not corrupted; it does not prove who created it, and capsules are not encrypted. GhostSync does not scan files for malware. Before a capsule with attachments is applied, the app shows a review (each file name, type and size, the number of files, the total size and the destination incident) with Import and Discard. Nothing is applied until you choose Import. Import only files you expected. Imported files are never opened automatically and are never executed. Names are sanitized, text is shown as text, HTML and SVG are not rendered, and there are no previews in this version. Downloads use a temporary Blob URL that is revoked afterwards.

### Storage and removal

Attachments stay on this device, in IndexedDB, until you export a `.gscap` file. File bytes are stored once per SHA-256 and the board data keeps only a small reference. Removing an attachment in the app removes the reference only; the stored bytes stay on the device, because another record may use the same file. This version has no "Free up space" action. To free the space, clear this site's data in the browser (Safari: Settings > Safari > Advanced > Website Data; Chrome and Edge: site settings > Clear data). That deletes every board, incident and attachment stored by this site on this browser, so export a `.gscap` file first.

### Backward compatibility

Capsules without attachments are unchanged: same bytes, same import, same eligibility. A capsule with attachments uses a newer format (version 2) that older builds reject as unsupported. After a device has opened the new build, its database is at version 2 and an older cached build cannot open it until the page is reloaded to the new version. If a capsule arrives with references but without the files, the attachments show as unavailable until the full capsule is imported.

### Known limitations

No encryption or sender authentication. No malware scanning. No image previews. No automatic cleanup of unreferenced files. A board can pass 20 references by merging; export then asks you to remove some. Capsules with attachments can reach about 29 MiB in memory, which may be heavy on small phones. iOS Safari behavior for the file picker, downloads to Files and memory is not verified (EV-PHYS: NOT RUN; see `docs/attachments-physical-test.md`).
