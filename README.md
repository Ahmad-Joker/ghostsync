# GhostSync Kit

**When the signal dies, the work goes on.** GhostSync Kit lets two devices keep working offline and merge their changes when they exchange a QR code or file. The same TypeScript toolkit powers two different apps for **Kiroween 2026 · Skeleton Crew**.

| Try it | What to test | Source |
| --- | --- | --- |
| [PatchBoard](https://ghostsync-patchboard.vercel.app) | Merge edits from two offline kanban boards over QR. | [`apps/patchboard`](apps/patchboard/) |
| [FieldLedger](https://ghostsync-fieldledger.vercel.app) | Transfer an offline incident report and its evidence in one file. | [`apps/fieldledger`](apps/fieldledger/) |

[Watch the demo on YouTube](https://www.youtube.com/watch?v=Ejh1nefD3dc)

## Test it as a judge

Open each app online once and wait for **Ready to work offline** before disconnecting. No account is needed.

### PatchBoard: merge two offline edits

1. Open PatchBoard on a laptop and a phone. Enter the same new Board ID on both.
2. Take both devices offline and add a different card on each. Keep both cards attachment-free for this test.
3. On the laptop, show the share QR code. On the phone, scan it from PatchBoard, review the incoming update, and confirm the import.
4. While the phone is still offline, its board should show both cards.

### FieldLedger: transfer an incident with evidence

1. Open FieldLedger on two devices with the same new Incident ID. On the first device, create the incident and attach a small sample JPG or PDF.
2. Reload the first device offline. The incident and its attachment should still be there.
3. Export a `.gscap` file, move it to the second device, and import it in FieldLedger. Review the listed attachment before confirming, then download it to check that it arrived intact.

**One device?** Create a card or incident after the app is ready, disconnect, and reload to check that your work persists.

## What the apps share

- [`packages/kit`](packages/kit/) merges document changes with Yjs. PatchBoard uses it for cards; FieldLedger uses it for incident details and checklist items.
- [`packages/persist`](packages/persist/) stores changes in IndexedDB. A service worker lets each app reopen offline after its first visit.
- [`packages/capsule`](packages/capsule/) and [`packages/attachments`](packages/attachments/) package updates and supporting files for transfer. PatchBoard uses [`packages/qr-transfer`](packages/qr-transfer/) for small updates without attachments. Updates with attachments travel as `.gscap` files.

Capsule checksums detect corruption. They don’t verify who sent a file, and capsules aren’t encrypted. Only import files you expect.

## Run locally

From the repository root, use Node.js 24 and pnpm 10.34.9:

```sh
pnpm install --frozen-lockfile
pnpm -F @ghostsync/kit build
pnpm -F @ghostsync/attachments build
pnpm -F @ghostsync/capsule build
pnpm -F @ghostsync/persist build
pnpm -F @ghostsync/qr-transfer build
pnpm -F @ghostsync/patchboard build
pnpm -F @ghostsync/fieldledger build
```

Run the previews in separate terminals:

```sh
pnpm -F @ghostsync/patchboard preview   # http://localhost:4339
pnpm -F @ghostsync/fieldledger preview  # http://localhost:4329
```

On Windows PowerShell, use `pnpm.cmd` if `pnpm` is blocked. See the [PatchBoard](apps/patchboard/README.md) and [FieldLedger](apps/fieldledger/README.md) docs for app-specific details.

## How Kiro was used

[Kiro steering](.kiro/steering/) defined the shared architecture and testing rules. [Kiro specs](.kiro/specs/) broke features into requirements, design decisions, and implementation tasks. The [attachment spec](.kiro/specs/file-attachments/) covers two key decisions: the recipient reviews files before import, and adding attachments preserves compatibility with the existing attachment-free capsule format.

## License

[MIT](LICENSE)
