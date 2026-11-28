# File attachments: physical iPhone test guide

Evidence label: **EV-PHYS: PASS (user-reported/manual, 2026-11-22; the agent did not observe it)**. See "Recorded result" at the end of this guide. The earlier "EV-PHYS: NOT RUN" wording and the NOT RUN table below are the guide as prepared and are historical, superseded by that result. Nothing else in this guide, and no fixture or unit check, is a physical result. EV-UNIT, EV-FIXTURE (Chromium emulation) and EV-DIST results are recorded separately in `docs/progress.md`. Only a table filled in by a person on a real phone counts as EV-PHYS.

Spec: `.kiro/specs/file-attachments/`. Server and HTTPS setup (mkcert or tunnel, certificate trust, offline-ready check) follows `docs/qr-physical-test.md` sections 1 to 6; no address, key or token belongs in the repository.

Use two devices: device A (the iPhone, Safari tab) and device B (any other browser, or a second iPhone). Use PatchBoard board `sprint-board` on both. Prepare a small PNG or PDF (under 1 MB) and, for step 9, no attachment at all.

## Checklist (as prepared; the NOT RUN marks are historical, superseded by the recorded result below)

| # | Step | Expected | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | On device A, add a card and attach a small image or PDF with "Attach files". | The file is listed with its name and size before saving. After saving, the card shows "1 attachment". | NOT RUN | |
| 2 | Turn networking off, reload the page. | The app loads offline and the card still lists the attachment. | NOT RUN | |
| 3 | Export the capsule ("Export capsule (.gscap)"). | A `.gscap` file is saved (note where Safari put it). | NOT RUN | |
| 4 | Move the file to device B (AirDrop, Files, cable) and open it there in the app. | Device B can choose the file in "Import capsule file (.gscap)". | NOT RUN | |
| 5 | Read the import review before importing. | It shows file name, type, size, the number of attachments, total size, the destination board and the warning that the sender is not authenticated. Nothing is applied yet. | NOT RUN | |
| 6 | Choose Import. | A status line reports the card and attachments added and "Saved on this device". | NOT RUN | |
| 7 | Download the attachment and open it yourself. | The downloaded file has the same content as the original. | NOT RUN | |
| 8 | On the board with the attachment, look at the QR area. | A reason text says the update contains attachments and must be shared as a `.gscap` file. No QR code is drawn. | NOT RUN | |
| 9 | Repeat with a card and no attachments anywhere on the board. | QR sharing still works as before. | NOT RUN | |

## Unverified iOS risks

These have not been tested on a real iPhone. Treat each as a risk until you have run the steps above.

- The Safari file picker (photo library versus Files, the `multiple` attribute, and the type filter).
- Large camera photos: the 5 MB limit may reject a photo, and the picker may hand Safari a converted file with a different name or type.
- Blob download behavior: whether the downloaded file lands in Files, is previewed in place, or opens a new tab. Behavior of the anchor `download` attribute differs between iOS versions.
- Memory use when building or importing a capsule of up to about 29 MiB on a small phone.
- IndexedDB storage quota and eviction of site data for a site that is not added to the Home Screen.
- Saving a `.gscap` file: iOS may rename it or append an extension.
- Offline reload with attachments after a long idle period.

## Record the result

Fill the Result column with PASS or FAIL per step, with the device, iOS version, Safari version, date and build. Add the result to `docs/progress.md` under its own EV-PHYS label. A pass on a desktop browser or Chromium emulation is not an EV-PHYS pass.

## Recorded result (2026-11-22, user-reported/manual; the agent did not observe it)
**EV-PHYS: PASS.** The user ran the checklist by hand on a real iPhone 14 Pro Max in Safari with a real Windows laptop, using local trusted HTTPS over the same Wi-Fi (PatchBoard and FieldLedger were served through separate local trusted-HTTPS endpoints; addresses omitted). Steps 1 to 9 map to the PatchBoard results below. Only what the user reported is recorded; file names, sizes, durations, iOS and Safari versions, the laptop browser and the build identifier were not reported and are not recorded here.

| # | Step (PatchBoard) | Reported result |
| --- | --- | --- |
| 1 | Attach a small file on the iPhone | PASS |
| 2 | Reload offline in Safari; the attachment stays listed | PASS |
| 3 | Export the capsule and save it through iOS Files | PASS |
| 4 | Transfer the capsule to the laptop through iCloud Drive | PASS |
| 5 | Import review shows the correct metadata and the sender-trust warning before applying | PASS |
| 6 | Import the capsule | PASS |
| 7 | Download the attachment, open it, and it matches the original | PASS |
| 8 | QR sharing is unavailable when the capsule contains attachments, with a clear explanation | PASS |
| 9 | An attachment-free capsule transfers successfully by QR | PASS |

| FieldLedger step | Reported result |
| --- | --- |
| Small evidence attachment selected on the iPhone | PASS |
| Evidence stays listed after an offline Safari reload | PASS |
| Capsule exported and saved through iOS Files | PASS |
| Capsule transferred to the laptop through iCloud Drive | PASS |
| Import review appears before changes are applied | PASS |
| Capsule imported | PASS |
| Evidence downloaded, opened and matches the original | PASS |

Not shown by this result: one iPhone and one laptop only; large files, photo-library pickers, memory use on very large capsules and long-idle offline reloads were not reported and stay unverified. The record in `docs/progress.md` carries the same result under its own EV-PHYS label.
