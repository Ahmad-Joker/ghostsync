/**
 * File attachments in PatchBoard (EV-FIXTURE: Chromium emulation, real fixture files through setInputFiles,
 * one browser context per simulated device). Nothing here is a physical-device result.
 */
import { expect, test } from "@playwright/test";
import { attachmentRefId, formatBytes, sha256Hex, typeLabelOfName } from "@ghostsync/attachments";
import { textBytes } from "@ghostsync/attachments/testing";
import { encodeCapsule } from "@ghostsync/capsule";
import { createKit } from "@ghostsync/kit";
import { cardAdapter } from "../src/model/adapters.js";
import { attachmentAdapter } from "../src/model/attachments.js";
import {
  DOCX,
  EXE_NAMED,
  HTML,
  NOTES,
  OVERSIZE,
  PDF,
  PNG,
  SPOOFED_PNG,
  SVG,
  TINY,
  addCardWithFiles,
  attachInput,
  bigText,
  corruptStoredBytes,
  noHorizontalOverflow,
  chooseCapsule,
  chooseFiles,
  deleteStoredHash,
  downloadAttachment,
  exportCapsule,
  importInput,
  importResult,
  reviewPanel,
  sha256,
  storedHashes,
} from "./attachment-helpers.js";
import {
  BASE,
  BOARD,
  armAbort,
  awaitSaved,
  btn,
  buildCapsule,
  join,
  loadUntilOfflineReady,
  newProfile,
  offlineProfileOnBoard,
  press,
  readStoredRecords,
  readUiBoard,
} from "./helpers.js";
import { peerCapsule, showPanel } from "./qr-fixtures.js";

const QR_COPY =
  "This update contains attachments, so it must be shared as a .gscap file. QR sharing is available for updates without attachments.";
const UNSAFE =
  "Attachments can contain unsafe content. GhostSync checked that the capsule was not corrupted, but it cannot prove who created it. Import only files you expected.";

test("E2E-ATT-01: attach while creating a card; typed text and focus survive; Remove selected; count and list appear", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  const title = page.getByLabel("New card title");
  await title.click();
  await title.pressSequentially("Pump leak");
  const notes = page.locator("#new-notes");
  await notes.fill("Check the gasket");
  await title.focus();
  await expect(page.getByLabel("Attach files")).toBeVisible();
  await expect(page.getByText("Attachments stay on this device until you export a .gscap file.")).toBeVisible();
  const pdf = PDF();
  await chooseFiles(page, pdf, PNG());
  await expect(title).toHaveValue("Pump leak");
  await expect(notes).toHaveValue("Check the gasket");
  await expect(title).toBeFocused();
  const rows = page.getByTestId("attach-selected-row");
  await expect(rows.first()).toContainText("report.pdf");
  await expect(rows.first()).toContainText(formatBytes(pdf.buffer.length));
  await expect(rows.first()).toContainText(typeLabelOfName("report.pdf"));
  await btn(page, "Remove selected file: photo.png").click();
  await expect(rows).toHaveCount(1);
  await expect(title).toHaveValue("Pump leak");
  await press(page, btn(page, "Add card"));
  const card = page.locator("li[data-card-id]", { has: page.getByTestId("card-title").filter({ hasText: "Pump leak" }) });
  await expect(card.getByTestId("card-attachment-count")).toHaveText("1 attachment");
  await expect(card.getByTestId("attachment-name")).toHaveText("report.pdf");
  await expect(btn(page, "Download attachment: report.pdf")).toBeEnabled();
  await expect(btn(page, "Remove attachment: report.pdf")).toBeEnabled();
  await expect(title).toHaveValue("");
  await expect(rows).toHaveCount(0);
  await awaitSaved(page);
  expect(await storedHashes(page)).toEqual([sha256(pdf.buffer)]);
  await context.close();
});

test("E2E-ATT-02: attachments survive an offline reload and download byte for byte", async ({ browser }) => {
  const { context, page } = await offlineProfileOnBoard(browser);
  const pdf = PDF();
  const card = await addCardWithFiles(page, "Pump leak", [pdf, NOTES()]);
  await expect(card.getByTestId("card-attachment-count")).toHaveText("2 attachments");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-session", "ready");
  const again = page.locator("li[data-card-id]", { has: page.getByTestId("card-title").filter({ hasText: "Pump leak" }) });
  await expect(again.getByTestId("card-attachment-count")).toHaveText("2 attachments");
  await expect(again.getByTestId("attachment-name")).toHaveText(["notes.txt", "report.pdf"]);
  const saved = await downloadAttachment(page, "report.pdf");
  expect(saved.suggested).toBe("report.pdf");
  expect(saved.bytes.equals(pdf.buffer)).toBe(true);
  await context.close();
});

test("E2E-ATT-03: export, then review on a second device before anything is applied, then import and download", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  const pdf = PDF();
  const png = PNG();
  await addCardWithFiles(a.page, "Pump leak", [pdf, png], "Check the gasket");
  const capsule = await exportCapsule(a.page);

  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, BOARD);
  await chooseCapsule(b.page, capsule);
  const review = reviewPanel(b.page);
  await expect(review).toBeVisible();
  const heading = b.page.getByRole("heading", { name: "Review attachments before importing" });
  await expect(heading).toBeFocused();
  await expect(review).toContainText("report.pdf");
  await expect(review).toContainText("photo.png");
  await expect(review).toContainText(typeLabelOfName("report.pdf"));
  await expect(review).toContainText(formatBytes(pdf.buffer.length));
  await expect(b.page.getByTestId("review-count")).toHaveText("2 attachments");
  await expect(b.page.getByTestId("review-total")).toHaveText(formatBytes(pdf.buffer.length + png.buffer.length));
  await expect(b.page.getByTestId("review-destination")).toHaveText(BOARD);
  await expect(b.page.getByTestId("review-unsafe-warning")).toHaveText(UNSAFE);
  await expect(b.page.getByTestId("review-sender-warning")).toContainText("not authenticated");
  // Nothing is applied before the user confirms.
  expect((await readUiBoard(b.page)).todo).toHaveLength(0);
  expect(await storedHashes(b.page)).toEqual([]);
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("Imported 1 card and 2 attachments. Saved on this device.");
  await expect(reviewPanel(b.page)).toHaveCount(0);
  const card = b.page.locator("li[data-card-id]", { has: b.page.getByTestId("card-title").filter({ hasText: "Pump leak" }) });
  await expect(card.getByTestId("card-attachment-count")).toHaveText("2 attachments");
  const saved = await downloadAttachment(b.page, "report.pdf");
  expect(saved.bytes.equals(pdf.buffer)).toBe(true);
  expect(sha256(saved.bytes)).toBe(sha256(pdf.buffer));
  const savedPng = await downloadAttachment(b.page, "photo.png");
  expect(savedPng.bytes.equals(png.buffer)).toBe(true);
  expect(await storedHashes(b.page)).toEqual([sha256(pdf.buffer), sha256(png.buffer)].sort());
  // Importing the same capsule again is safe: nothing is duplicated.
  await chooseCapsule(b.page, capsule);
  await expect(reviewPanel(b.page)).toBeVisible();
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("(2 already on this device)");
  await expect(card.getByTestId("card-attachment-count")).toHaveText("2 attachments");
  expect((await readUiBoard(b.page)).todo).toHaveLength(1);
  await a.context.close();
  await b.context.close();
});

test("E2E-ATT-04: Discard applies nothing and returns focus to the file chooser", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  await addCardWithFiles(a.page, "Pump leak", [PDF()]);
  const capsule = await exportCapsule(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, BOARD);
  await chooseCapsule(b.page, capsule);
  await expect(reviewPanel(b.page)).toBeVisible();
  await press(b.page, btn(b.page, "Discard capsule"));
  await expect(reviewPanel(b.page)).toHaveCount(0);
  await expect(importInput(b.page)).toBeFocused();
  expect((await readUiBoard(b.page)).todo).toHaveLength(0);
  expect(await storedHashes(b.page)).toEqual([]);
  await a.context.close();
  await b.context.close();
});

test("E2E-ATT-05: a board with attachments explains QR instead of drawing one, even for a tiny file; QR returns without attachments", async ({ browser }) => {
  const { context, page } = await newProfile(browser, { viewport: { width: 1280, height: 900 } });
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  await addCardWithFiles(page, "Pump leak", [TINY()]);
  const reason = page.getByTestId("qr-attachments-reason");
  await expect(reason).toHaveText(QR_COPY);
  await expect(page.getByRole("button", { name: "Show QR code", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Scan QR code (camera)", exact: true })).toBeVisible();
  await expect(btn(page, "Export capsule (.gscap)")).toBeVisible();
  await expect(page.getByLabel("Import capsule file (.gscap)")).toBeVisible();
  await press(page, page.getByTestId("qr-show-btn"));
  await expect(showPanel(page)).toHaveAttribute("data-qr-state", "attachments");
  await expect(page.getByTestId("qr-canvas")).toBeHidden();
  await expect(reason).toHaveText(QR_COPY);
  // Remove the only reference: the file stays on the device, and QR works again.
  await btn(page, "Remove attachment: tiny.txt").click();
  await btn(page, "Confirm remove attachment: tiny.txt").click();
  await expect(reason).toBeHidden();
  expect((await storedHashes(page)).length).toBe(1);
  // The board is attachment-free again, so QR is judged by size alone (the removed reference still adds CRDT history).
  await press(page, page.getByTestId("qr-show-btn"));
  await expect(showPanel(page)).not.toHaveAttribute("data-qr-state", "attachments");
  await expect(showPanel(page)).toHaveAttribute("data-qr-state", /^(ready|too-large)$/);
  await context.close();
  // A board that never had attachments still draws its code (the existing QR suite covers the full flow).
  const fresh = await newProfile(browser, { viewport: { width: 1280, height: 900 } });
  await loadUntilOfflineReady(fresh.page);
  await join(fresh.page, "qr-plain-board");
  await addCardWithFiles(fresh.page, "Plain card", []);
  await expect(fresh.page.getByTestId("qr-attachments-reason")).toBeHidden();
  await press(fresh.page, fresh.page.getByTestId("qr-show-btn"));
  await expect(showPanel(fresh.page)).toHaveAttribute("data-qr-state", "ready");
  await expect(fresh.page.getByTestId("qr-canvas")).toBeVisible();
  await fresh.context.close();
});

test("E2E-ATT-06: missing content shows as unavailable, never crashes, and travels as a reference without its file", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  const pdf = PDF();
  await addCardWithFiles(a.page, "Pump leak", [pdf]);
  const full = await exportCapsule(a.page);
  await deleteStoredHash(a.page, sha256(pdf.buffer));
  await a.page.reload();
  await expect(a.page.locator("html")).toHaveAttribute("data-session", "ready");
  const row = a.page.getByTestId("attachment-row");
  await expect(row).toHaveAttribute("data-available", "false");
  await expect(row).toContainText("Unavailable on this device.");
  await expect(row).toContainText("This device does not have the file's content. Ask the sender to export the capsule again, then import it here.");
  await expect(btn(a.page, "Download attachment: report.pdf")).toBeDisabled();
  await expect(btn(a.page, "Remove attachment: report.pdf")).toBeEnabled();
  const capsule = await exportCapsule(a.page);
  await expect(a.page.getByTestId("export-message")).toHaveText("1 file could not be included because its content is not on this device.");
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, BOARD);
  await chooseCapsule(b.page, capsule);
  await expect(importResult(b.page)).toHaveAttribute("data-import-state", "applied-saved");
  await expect(b.page.getByTestId("import-attachment-note")).toHaveText("1 attachment reference arrived without its file; it shows as unavailable.");
  await expect(b.page.getByTestId("attachment-row")).toHaveAttribute("data-available", "false");
  // Restoration: the sender's full capsule later brings the file; the same reference becomes available.
  await chooseCapsule(b.page, full);
  await expect(reviewPanel(b.page)).toBeVisible();
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("Imported 1 attachment.");
  await expect(b.page.getByTestId("attachment-row")).toHaveAttribute("data-available", "true");
  const saved = await downloadAttachment(b.page, "report.pdf");
  expect(saved.bytes.equals(pdf.buffer)).toBe(true);
  expect((await readUiBoard(b.page)).todo).toHaveLength(1);
  await a.context.close();
  await b.context.close();
});

test("E2E-ATT-07: rejected files are never dropped silently; the error sits beside each file; accepted files still save", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  await page.getByLabel("New card title").fill("Mixed files");
  const pdf = PDF();
  await attachInput(page).setInputFiles([OVERSIZE(), HTML(), SVG(), SPOOFED_PNG(), EXE_NAMED(), pdf]);
  const rows = page.getByTestId("attach-selected-row");
  await expect(rows).toHaveCount(6);
  const rowOf = (name: string) => rows.filter({ has: page.getByText(name, { exact: true }) });
  await expect(rowOf("huge.pdf")).toContainText("This file is 7.2 MB; the limit is 5 MB.");
  await expect(rowOf("page.html")).toContainText("this file type is not supported");
  await expect(rowOf("logo.svg")).toContainText("this file type is not supported");
  await expect(rowOf("setup.exe")).toContainText("this file type is not supported");
  await expect(rowOf("fake.png")).toContainText("the file content does not match its type");
  await expect(rowOf("report.pdf")).toHaveAttribute("data-state", "ready");
  await press(page, btn(page, "Add card"));
  const card = page.locator("li[data-card-id]", { has: page.getByTestId("card-title").filter({ hasText: "Mixed files" }) });
  await expect(card.getByTestId("card-attachment-count")).toHaveText("1 attachment");
  // The rejected files stay listed (with their reasons) until the user dismisses them.
  await expect(rows).toHaveCount(5);
  await expect(rowOf("huge.pdf")).toContainText("limit is 5 MB");
  await btn(page, "Remove selected file: huge.pdf").click();
  await expect(rows).toHaveCount(4);
  expect(await storedHashes(page)).toEqual([sha256(pdf.buffer)]);
  await context.close();
});

test("E2E-ATT-08: a tampered, truncated or wrong-board capsule is rejected and the board is unchanged", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  await addCardWithFiles(a.page, "Pump leak", [PDF()]);
  const good = await exportCapsule(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, BOARD);
  const result = importResult(b.page);

  const flipped = Buffer.from(good);
  flipped[flipped.length - 7] = (flipped[flipped.length - 7] as number) ^ 0xff;
  await chooseCapsule(b.page, flipped);
  await expect(result).toHaveAttribute("data-import-state", "rejected");
  await expect(result).toContainText("looks damaged");
  await expect(result).toContainText("Nothing was changed.");
  await expect(reviewPanel(b.page)).toHaveCount(0);

  await chooseCapsule(b.page, good.subarray(0, good.length - 5), "cut.gscap");
  await expect(result).toHaveAttribute("data-import-state", "rejected");
  await expect(reviewPanel(b.page)).toHaveCount(0);

  expect((await readUiBoard(b.page)).todo).toHaveLength(0);
  expect(await storedHashes(b.page)).toEqual([]);

  // A capsule for another board is refused before anything is staged.
  const other = await newProfile(browser);
  await loadUntilOfflineReady(other.page);
  await join(other.page, "other-board");
  await addCardWithFiles(other.page, "Elsewhere", [PNG()]);
  const wrong = await exportCapsule(other.page);
  await chooseCapsule(b.page, wrong, "wrong.gscap");
  await expect(result).toHaveAttribute("data-import-state", "rejected");
  await expect(result).toContainText("different board");
  await expect(reviewPanel(b.page)).toHaveCount(0);
  expect(await storedHashes(b.page)).toEqual([]);
  for (const p of [a, b, other]) await p.context.close();
});

test("E2E-ATT-09: removing a reference needs a confirm and never touches another card or the stored file", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  const pdf = PDF();
  const one = await addCardWithFiles(page, "Card one", [pdf]);
  const two = await addCardWithFiles(page, "Card two", [pdf]);
  expect(await storedHashes(page)).toEqual([sha256(pdf.buffer)]);
  await btn(page, "Remove attachment: report.pdf").first().click();
  await expect(one.getByText("Remove this reference from the card? The file stays on this device.")).toBeVisible();
  await press(page, btn(page, "Keep attachment: report.pdf").first());
  await expect(one.getByTestId("card-attachment-count")).toHaveText("1 attachment");
  await one.getByRole("button", { name: "Remove attachment: report.pdf" }).click();
  await one.getByRole("button", { name: "Confirm remove attachment: report.pdf" }).click();
  await expect(one.getByTestId("card-attachment-count")).toHaveCount(1);
  await expect(one.getByTestId("card-attachment-count")).toBeHidden();
  await expect(two.getByTestId("card-attachment-count")).toHaveText("1 attachment");
  await expect(two.getByTestId("attachment-name")).toHaveText("report.pdf");
  expect(await storedHashes(page)).toEqual([sha256(pdf.buffer)]);
  await awaitSaved(page);
  await context.close();
});

test("E2E-ATT-10: keyboard-only attach, remove, download, review and import", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  const pdf = PDF();
  await a.page.getByLabel("New card title").fill("Pump leak");
  await chooseFiles(a.page, pdf, PNG());
  await press(a.page, btn(a.page, "Remove selected file: photo.png"));
  await expect(a.page.getByTestId("attach-selected-row")).toHaveCount(1);
  await press(a.page, btn(a.page, "Add card"));
  await awaitSaved(a.page);
  const saved = await downloadAttachment(a.page, "report.pdf", true);
  expect(saved.bytes.equals(pdf.buffer)).toBe(true);
  const capsule = await exportCapsule(a.page);

  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, BOARD);
  await chooseCapsule(b.page, capsule);
  await expect(b.page.getByRole("heading", { name: "Review attachments before importing" })).toBeFocused();
  await b.page.keyboard.press("Tab");
  await expect(btn(b.page, "Import capsule")).toBeFocused();
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("Imported 1 card and 1 attachment.");
  const card = b.page.locator("li[data-card-id]", { has: b.page.getByTestId("card-title").filter({ hasText: "Pump leak" }) });
  await press(b.page, btn(b.page, "Remove attachment: report.pdf"));
  await expect(btn(b.page, "Keep attachment: report.pdf")).toBeFocused();
  await press(b.page, btn(b.page, "Confirm remove attachment: report.pdf"));
  await expect(card.getByTestId("card-attachment-count")).toBeHidden();
  await a.context.close();
  await b.context.close();
});

test("E2E-ATT-11: reduced motion leaves no running animation on the attachment surfaces", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  await addCardWithFiles(a.page, "Pump leak", [PDF()]);
  const capsule = await exportCapsule(a.page);
  const b = await newProfile(browser);
  await b.page.emulateMedia({ reducedMotion: "reduce" });
  await loadUntilOfflineReady(b.page);
  await join(b.page, BOARD);
  await chooseCapsule(b.page, capsule);
  await expect(reviewPanel(b.page)).toBeVisible();
  expect(await b.page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
  expect(await b.page.evaluate(() => document.getAnimations().filter((x) => x.playState === "running").length)).toBe(0);
  const moving = await reviewPanel(b.page).evaluate(
    (el) =>
      [el, ...el.querySelectorAll("*")].filter((n) => {
        const cs = getComputedStyle(n);
        return cs.transitionDuration.split(",").some((d) => d.trim() !== "0s") || cs.animationName !== "none";
      }).length,
  );
  expect(moving).toBe(0);
  await a.context.close();
  await b.context.close();
});

test("E2E-ATT-12: a capsule without attachments still imports straight away, with no review", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  await chooseCapsule(page, Buffer.from(await peerCapsule()));
  await expect(importResult(page)).toHaveAttribute("data-import-state", "applied-saved");
  await expect(reviewPanel(page)).toHaveCount(0);
  await expect(page.getByText("Added: Draft spec v1 in To do")).toBeVisible();
  expect(await storedHashes(page)).toEqual([]);
  await expect(page.locator("#import-help")).toHaveText(
    "Choosing a file imports it straight away, with no preview, unless it contains attachments. Capsules with attachments show a review first. Nothing changes until you confirm. A summary of what changed appears above the board.",
  );
  await context.close();
});

test("E2E-ATT-13: two devices attach different files to the same card; after exchanging capsules both keep both", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  const pdf = PDF();
  await addCardWithFiles(a.page, "Pump leak", [pdf]);
  const first = await exportCapsule(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, BOARD);
  await chooseCapsule(b.page, first);
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("Imported 1 card and 1 attachment.");

  // Both devices now add a different file to the same card while apart.
  const png = PNG();
  const notes = NOTES();
  for (const [p, f] of [[a, png], [b, notes]] as const) {
    await press(p.page, btn(p.page, "Edit card: Pump leak"));
    const form = p.page.getByTestId("card-edit-form");
    await form.getByTestId("edit-attach-input").setInputFiles([f]);
    await expect(form.getByTestId("attach-selected-row")).toHaveCount(1);
    await press(p.page, btn(p.page, "Save card: Pump leak"));
    await expect(p.page.getByTestId("card-edit-form")).toHaveCount(0);
  }
  const fromA = await exportCapsule(a.page);
  const fromB = await exportCapsule(b.page);
  await chooseCapsule(a.page, fromB);
  await press(a.page, btn(a.page, "Import capsule"));
  await expect(importResult(a.page)).toContainText("Imported 2 attachments (1 already on this device)");
  await chooseCapsule(b.page, fromA);
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("Imported 2 attachments (1 already on this device)");
  for (const p of [a, b]) {
    const card = p.page.locator("li[data-card-id]", { has: p.page.getByTestId("card-title").filter({ hasText: "Pump leak" }) });
    await expect(card.getByTestId("card-attachment-count")).toHaveText("3 attachments");
    await expect(card.getByTestId("attachment-name")).toHaveText(["notes.txt", "photo.png", "report.pdf"]);
    expect(await storedHashes(p.page)).toEqual([sha256(pdf.buffer), sha256(png.buffer), sha256(notes.buffer)].sort());
  }
  await a.context.close();
  await b.context.close();
});

test("E2E-ATT-14: an Office document attaches, exports and downloads with its exact bytes", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  const docx = DOCX();
  await addCardWithFiles(a.page, "Plan", [docx]);
  const capsule = await exportCapsule(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, BOARD);
  await chooseCapsule(b.page, capsule);
  await expect(reviewPanel(b.page)).toContainText(typeLabelOfName("plan.docx"));
  await press(b.page, btn(b.page, "Import capsule"));
  const saved = await downloadAttachment(b.page, "plan.docx");
  expect(saved.bytes.equals(docx.buffer)).toBe(true);
  await a.context.close();
  await b.context.close();
});
test("E2E-ATT-15: every Download, Remove and Remove selected button has a unique accessible name; a 200-character name stays inside its row at 320 px", async ({ browser }) => {
  const { context, page } = await newProfile(browser, { viewport: { width: 320, height: 640 } });
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  const longName = `${"y".repeat(196)}.png`;
  await page.getByLabel("New card title").fill("Names");
  await attachInput(page).setInputFiles([
    { name: longName, mimeType: "image/png", buffer: PNG().buffer },
    PDF(),
    NOTES(),
  ]);
  const selected = page.getByTestId("attach-selected-row");
  await expect(selected).toHaveCount(3);
  const removeSelected = await page.locator('[data-testid="attach-selected-row"] button').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent ?? ""));
  expect(new Set(removeSelected).size).toBe(3);
  expect(await selected.first().evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await press(page, btn(page, "Add card"));
  const rows = page.getByTestId("attachment-row");
  await expect(rows).toHaveCount(3);
  const names = await page.locator('[data-testid="attachment-row"] button').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent ?? ""));
  // Four buttons per row (Download, Remove, Confirm remove, Keep): all twelve names are different.
  expect(names).toHaveLength(12);
  expect(new Set(names).size).toBe(12);
  for (const prefix of ["Download attachment: ", "Remove attachment: "]) expect(names.filter((n) => n.startsWith(prefix))).toHaveLength(3);
  await expect(page.getByTestId("attachment-name").filter({ hasText: "y".repeat(100) })).toHaveCount(1);
  for (let i = 0; i < 3; i += 1) expect(await rows.nth(i).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await context.close();
});

test("E2E-ATT-16: the export-size line shows above 20 MiB, is absent at exactly 20 MiB, and never blocks saving", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  const MIB = 1024 * 1024;
  const line = page.getByTestId("attachment-export-size");
  await addCardWithFiles(page, "Exactly 20 MiB", [
    bigText("a.txt", 5 * MIB, "a"),
    bigText("b.txt", 5 * MIB, "b"),
    bigText("c.txt", 5 * MIB, "c"),
    bigText("d.txt", 5 * MIB, "d"),
  ]);
  await expect(line).toBeHidden();
  await page.getByLabel("New card title").fill("Over");
  await expect(btn(page, "Add card")).toBeEnabled();
  await addCardWithFiles(page, "Over", [bigText("e.txt", 1024, "e")]);
  await expect(line).toBeVisible();
  await expect(line).toHaveText("These files total 20.0 MB; one exported .gscap holds at most 20 MB.");
  await expect(btn(page, "Add card")).toBeEnabled();
  await context.close();
});

test("E2E-ATT-17: stored bytes replaced by different bytes of the same size read as unavailable and download nothing; importing the capsule restores them", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  const pdf = PDF();
  await addCardWithFiles(page, "Pump leak", [pdf]);
  const capsule = await exportCapsule(page);
  await corruptStoredBytes(page, sha256(pdf.buffer));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-session", "ready");
  let downloads = 0;
  page.on("download", () => (downloads += 1));
  await btn(page, "Download attachment: report.pdf").click();
  await expect(page.getByTestId("attachment-row")).toHaveAttribute("data-available", "false");
  await expect(page.getByTestId("attachment-row")).toContainText("Unavailable on this device.");
  expect(downloads).toBe(0);
  await chooseCapsule(page, capsule);
  await expect(reviewPanel(page)).toBeVisible();
  await press(page, btn(page, "Import capsule"));
  await expect(importResult(page)).toContainText("attachment");
  await expect(page.getByTestId("attachment-row")).toHaveAttribute("data-available", "true");
  const saved = await downloadAttachment(page, "report.pdf");
  expect(saved.bytes.equals(pdf.buffer)).toBe(true);
  await context.close();
});

test("E2E-ATT-18: a reference-only import stays unavailable after an offline reload; the sender's full capsule later restores the same reference", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  const pdf = PDF();
  await addCardWithFiles(a.page, "Pump leak", [pdf]);
  const full = await exportCapsule(a.page);
  await deleteStoredHash(a.page, sha256(pdf.buffer));
  await a.page.reload();
  const refOnly = await exportCapsule(a.page);
  const b = await offlineProfileOnBoard(browser);
  await chooseCapsule(b.page, refOnly);
  await expect(importResult(b.page)).toHaveAttribute("data-import-state", "applied-saved");
  await expect(reviewPanel(b.page)).toHaveCount(0);
  await b.page.reload();
  await expect(b.page.locator("html")).toHaveAttribute("data-session", "ready");
  await expect(b.page.getByTestId("attachment-row")).toHaveCount(1);
  await expect(b.page.getByTestId("attachment-row")).toHaveAttribute("data-available", "false");
  await expect(b.page.getByTestId("attachment-name")).toHaveText("report.pdf");
  await chooseCapsule(b.page, full);
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(b.page.getByTestId("attachment-row")).toHaveCount(1);
  await expect(b.page.getByTestId("attachment-row")).toHaveAttribute("data-available", "true");
  expect(await storedHashes(b.page)).toEqual([sha256(pdf.buffer)]);
  await a.context.close();
  await b.context.close();
});

test("E2E-ATT-19: opening an attachment-free board writes no attachment schema and no new save; the first attachment does", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  await addCardWithFiles(page, "Plain", []);
  const stored = async (): Promise<{ bytes: number[]; hasSchema: boolean }> => {
    const records = await readStoredRecords(page);
    expect(records).toHaveLength(1);
    const bytes = Array.from(records[0]?.bytes ?? []);
    return { bytes, hasSchema: Buffer.from(bytes).includes("attachment") };
  };
  const before = await stored();
  expect(before.hasSchema).toBe(false);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-session", "ready");
  await expect(page.getByTestId("save-indicator")).toHaveAttribute("data-save-sequence", "0");
  const after = await stored();
  expect(after.bytes).toEqual(before.bytes);
  await addCardWithFiles(page, "With file", [PDF()]);
  expect((await stored()).hasSchema).toBe(true);
  await context.close();
});

test("E2E-ATT-20: offline, every request is a same-origin GET, and attach, export, import and download all work", async ({ browser }) => {
  const { context, page } = await offlineProfileOnBoard(browser);
  const requests: Array<{ url: string; method: string }> = [];
  page.on("request", (r) => requests.push({ url: r.url(), method: r.method() }));
  const pdf = PDF();
  await addCardWithFiles(page, "Offline card", [pdf]);
  const capsule = await exportCapsule(page);
  await chooseCapsule(page, capsule);
  await expect(reviewPanel(page)).toBeVisible();
  await press(page, btn(page, "Import capsule"));
  await expect(importResult(page)).toHaveAttribute("data-import-state", "applied-saved");
  const saved = await downloadAttachment(page, "report.pdf");
  expect(saved.bytes.equals(pdf.buffer)).toBe(true);
  const network = requests.filter((r) => /^https?:/.test(r.url));
  expect(network.filter((r) => r.method !== "GET" || !r.url.startsWith(BASE))).toEqual([]);
  await context.close();
});

test("E2E-ATT-21: 101 hostile references list 100 rows and one overflow line, with no horizontal overflow at 320 px", async ({ browser }) => {
  const bytes = await buildCapsule(BOARD, "patchboard", (r) => {
    r.collection(cardAdapter).put("card-hostile", { title: "Hostile card", notes: "", placement: "todo|00001024" });
    const refs = r.collection(attachmentAdapter);
    for (let i = 0; i < 101; i += 1) {
      const sha = i.toString(16).padStart(64, "0");
      refs.put(attachmentRefId("card-hostile", sha), {
        ownerId: "card-hostile",
        sha256: sha,
        name: `file-${String(i).padStart(4, "0")}.txt`,
        mime: "text/plain",
        size: 10,
        createdAt: 1,
        createdBy: "peer",
      });
    }
  });
  const { context, page } = await newProfile(browser, { viewport: { width: 320, height: 640 } });
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  await chooseCapsule(page, Buffer.from(bytes));
  await expect(importResult(page)).toHaveAttribute("data-import-state", "applied-saved");
  const card = page.locator('li[data-card-id="card-hostile"]');
  await expect(card.getByTestId("card-attachment-count")).toHaveText("101 attachments");
  await expect(card.getByTestId("attachment-row")).toHaveCount(100);
  await expect(card.getByTestId("attachment-overflow")).toHaveText("and 1 more attachment not listed here");
  await expect(importResult(page).getByTestId("import-attachment-note")).toHaveText("101 attachment references arrived without their files; they show as unavailable.");
  expect(await noHorizontalOverflow(page)).toBe(true);
  await context.close();
});
test("E2E-ATT-22: focus stays on the file input after choosing; Remove selected moves it to the next Remove button, then back to the input", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  const title = page.getByLabel("New card title");
  const notes = page.locator("#new-notes");
  await title.fill("Pump leak");
  await notes.fill("Check the gasket");
  await attachInput(page).focus();
  await attachInput(page).setInputFiles([PDF(), PNG()]);
  await expect(page.getByTestId("attach-selected-row")).toHaveCount(2);
  await expect(title).toHaveValue("Pump leak");
  await expect(notes).toHaveValue("Check the gasket");
  await expect(attachInput(page)).toBeFocused();
  await press(page, btn(page, "Remove selected file: report.pdf"));
  await expect(btn(page, "Remove selected file: photo.png")).toBeFocused();
  await press(page, btn(page, "Remove selected file: photo.png"));
  await expect(page.getByTestId("attach-selected-row")).toHaveCount(0);
  await expect(attachInput(page)).toBeFocused();
  await expect(title).toHaveValue("Pump leak");
  await context.close();
});

test("E2E-ATT-23: a failed store write keeps the draft: no card, the title stays, the error is shown", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  await page.getByLabel("New card title").fill("Pump leak");
  await chooseFiles(page, PDF());
  await armAbort(page);
  await press(page, btn(page, "Add card"));
  await expect(page.getByTestId("attach-problem")).toBeVisible();
  await expect(page.getByTestId("attach-problem")).toContainText("Nothing was added");
  await expect(page.getByLabel("New card title")).toHaveValue("Pump leak");
  expect((await readUiBoard(page)).todo).toHaveLength(0);
  expect(await storedHashes(page)).toEqual([]);
  await context.close();
});

test("E2E-ATT-24: a capsule that carries a file no reference uses is rejected with the board unchanged", async ({ browser }) => {
  const r = createKit().createReplica(BOARD);
  r.collection(cardAdapter).put("card-peer", { title: "From peer", notes: "", placement: "todo|00001024" });
  const orphan = textBytes("orphan\n");
  const bytes = await encodeCapsule({
    app: "patchboard",
    documentId: BOARD,
    update: r.exportState(),
    attachments: [{ sha256: await sha256Hex(orphan), name: "orphan.txt", mime: "text/plain", bytes: orphan }],
  });
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  await chooseCapsule(page, Buffer.from(bytes));
  await expect(importResult(page)).toHaveAttribute("data-import-state", "rejected");
  await expect(importResult(page)).toHaveAttribute("data-import-code", "AttachmentRejected");
  await expect(importResult(page)).toContainText("Nothing was changed.");
  await expect(reviewPanel(page)).toHaveCount(0);
  expect((await readUiBoard(page)).todo).toHaveLength(0);
  expect(await storedHashes(page)).toEqual([]);
  await context.close();
});

test("E2E-ATT-25: when saving fails after Import, the result says applied but NOT saved and offers Retry save", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, BOARD);
  const pdf = PDF();
  await addCardWithFiles(a.page, "One", [pdf]);
  const first = await exportCapsule(a.page);
  await addCardWithFiles(a.page, "Two", [pdf]);
  const second = await exportCapsule(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, BOARD);
  await chooseCapsule(b.page, first);
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toHaveAttribute("data-import-state", "applied-saved");
  await awaitSaved(b.page);
  // The file is already stored here, so staging writes nothing; the only write left is the save, which the injector fails.
  await chooseCapsule(b.page, second);
  await expect(reviewPanel(b.page)).toBeVisible();
  await armAbort(b.page);
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toHaveAttribute("data-import-state", "applied-unsaved");
  const alert = b.page.getByTestId("save-error-alert");
  await expect(alert).toContainText("Capsule applied, but NOT saved to this device");
  await expect(alert.getByRole("button", { name: "Retry save", exact: true })).toBeVisible();
  await a.context.close();
  await b.context.close();
});

test("E2E-ATT-26: the review of 105 references lists 100 rows and one overflow line, with no horizontal overflow at 320 px", async ({ browser }) => {
  const r = createKit().createReplica(BOARD);
  const blobs = await Promise.all(
    ["a", "b", "c", "d", "e"].map(async (ch) => {
      const bytes = textBytes(`${ch.repeat(40)}\n`);
      return { sha256: await sha256Hex(bytes), name: `${ch}.txt`, mime: "text/plain", bytes };
    }),
  );
  const refs = r.collection(attachmentAdapter);
  for (let c = 0; c < 21; c += 1) {
    const owner = `card-${String(c).padStart(2, "0")}`;
    r.collection(cardAdapter).put(owner, { title: `Card ${c}`, notes: "", placement: `todo|0000${1024 + c}` });
    for (const b of blobs) {
      refs.put(attachmentRefId(owner, b.sha256), { ownerId: owner, sha256: b.sha256, name: b.name, mime: b.mime, size: b.bytes.length, createdAt: 1, createdBy: "peer" });
    }
  }
  const bytes = await encodeCapsule({ app: "patchboard", documentId: BOARD, update: r.exportState(), attachments: blobs });
  const { context, page } = await newProfile(browser, { viewport: { width: 320, height: 640 } });
  await loadUntilOfflineReady(page);
  await join(page, BOARD);
  await chooseCapsule(page, Buffer.from(bytes));
  await expect(reviewPanel(page)).toBeVisible();
  await expect(page.getByTestId("review-count")).toHaveText("105 attachments");
  await expect(page.getByTestId("review-row")).toHaveCount(100);
  await expect(reviewPanel(page).getByText("and 5 more attachments not listed here")).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
  await press(page, page.getByTestId("attachment-import-btn"));
  await expect(importResult(page)).toContainText("Imported 21 cards and 5 attachments");
  await context.close();
});
