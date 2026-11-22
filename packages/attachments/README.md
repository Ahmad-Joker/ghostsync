# @ghostsync/attachments

Shared attachment subsystem for GhostSync apps: allow-list, limits, content validation, filename sanitizing, the Kit reference adapter, the attachment service and browser helpers. PatchBoard and FieldLedger both use it. Nothing here uploads anything; files stay on the device until a `.gscap` file is exported.

## Supported types (allow-list)

PNG, JPEG, WebP, PDF, plain text (`.txt`), Markdown (`.md`), CSV, JSON, DOCX, XLSX, PPTX.

Rejected: executables, scripts, HTML, SVG, JavaScript, shell files, installers, macro-enabled Office files (`.docm`, `.xlsm`, `.pptm`, or any Office file with macro parts), archives such as ZIP, RAR and 7z, and any file whose content does not match its extension. The extension is never trusted alone: PNG, JPEG, WebP and PDF are checked by magic bytes; DOCX, XLSX and PPTX by a bounded ZIP central-directory read that requires the expected parts and rejects macro parts; text types must be valid UTF-8 without NUL bytes, and JSON must parse. Text is only ever shown as text and downloaded as `text/plain` or `application/octet-stream`.

## Limits

| Limit | Value |
| --- | --- |
| One file | 5 MiB (5,242,880 bytes; shown as "5 MB" with MB meaning MiB) |
| Attachments per board or incident | 20 |
| Attachment payload in one exported capsule | 20 MiB |
| Display name | 120 characters after sanitizing |

Limits are checked before a file is read or a buffer is allocated. Error text is shown next to the affected file, for example "This file is 7.2 MB; the limit is 5 MB."

## Data model

The CRDT document holds only a small reference: SHA-256, sanitized name, type, size and the owner record. File bytes live in the `attachments` IndexedDB store (see `@ghostsync/persist`), keyed by SHA-256 and deduplicated. Removing a reference never deletes bytes. Merge: the same bytes dedupe by hash, different files with the same name stay distinct, concurrent additions are both kept.

## Security notes

Display names are sanitized (separators, control and bidi characters, reserved Windows names, leading dots and spaces, length). Names are never used as paths. Downloads use a Blob URL that is revoked afterwards and a conservative type. Stored bytes are re-hashed before every download; a mismatch is shown as unavailable. A SHA-256 detects corruption; it does not authenticate the sender. This package does not scan for malware and does not encrypt anything.

## Commands

`pnpm.cmd -F @ghostsync/attachments typecheck`, `test`, `build`. Entries: `.`, `./browser`, `./testing` (fixture builders for tests).
