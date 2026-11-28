/**
 * Evidence attachments in FieldLedger (EV-FIXTURE: Chromium emulation, real fixture files through setInputFiles,
 * one browser context per simulated device). Nothing here is a physical-device result.
 */
import { expect, test } from "@playwright/test";
import { attachmentRefId, formatBytes, sha256Hex, typeLabelOfName } from "@ghostsync/attachments";
import { textBytes } from "@ghostsync/attachments/testing";
import { encodeCapsule } from "@ghostsync/capsule";
import { createKit } from "@ghostsync/kit";
import { incidentAdapter } from "../src/model/adapters.js";
import { EVIDENCE_OWNER_ID, attachmentAdapter } from "../src/model/attachments.js";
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
  attachEvidence,
  attachInput,
  bigText,
  btn,
  chooseCapsule,
  chooseFiles,
  corruptStoredBytes,
  deleteStoredHash,
  downloadAttachment,
  exportBytes,
  importInput,
  importResult,
  incidentWithEvidence,
  noHorizontalOverflow,
  press,
  reviewPanel,
  sha256,
  storedHashes,
} from "./attachment-helpers.js";
import { BASE, DOC, addItemUi, armAbort, awaitSaved, buildCapsule, createDetails, itemTexts, join, loadUntilOfflineReady, newProfile, offlineProfileInIncident, readStoredRecords, saveSequence } from "./helpers.js";

const UNSAFE =
  "Attachments can contain unsafe content. GhostSync checked that the capsule was not corrupted, but it cannot prove who created it. Import only files you expected.";
const FILE_ONLY = "FieldLedger shares by .gscap file only; attachments travel inside the file.";

test("E2E-FL-ATT-01: attach evidence; typed incident fields and checklist input survive; Remove selected; count and list appear", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await createDetails(page, "Burst water main");
  const notes = page.locator("#f-notes");
  await notes.fill("Water over the road");
  await notes.blur();
  const item = page.getByLabel("New checklist item");
  await item.click();
  await item.pressSequentially("Isolate the valve");
  await expect(page.getByLabel("Attach evidence files")).toBeVisible();
  await expect(page.getByText("Attachments stay on this device until you export a .gscap file.")).toBeVisible();
  const pdf = PDF();
  await chooseFiles(page, pdf, PNG());
  // Choosing files neither clears typed text nor steals focus from the field being edited.
  await expect(item).toHaveValue("Isolate the valve");
  await expect(notes).toHaveValue("Water over the road");
  const rows = page.getByTestId("attach-selected-row");
  await expect(rows.first()).toContainText("report.pdf");
  await expect(rows.first()).toContainText(formatBytes(pdf.buffer.length));
  await expect(rows.first()).toContainText(typeLabelOfName("report.pdf"));
  await btn(page, "Remove selected file: photo.png").click();
  await expect(rows).toHaveCount(1);
  await press(page, btn(page, "Attach selected files"));
  await expect(page.getByTestId("evidence-count")).toHaveText("1 attachment");
  await expect(page.getByTestId("attachment-name")).toHaveText("report.pdf");
  await expect(btn(page, "Download attachment: report.pdf")).toBeEnabled();
  await expect(btn(page, "Remove attachment: report.pdf")).toBeEnabled();
  await expect(rows).toHaveCount(0);
  await expect(item).toHaveValue("Isolate the valve");
  await expect(notes).toHaveValue("Water over the road");
  await awaitSaved(page);
  expect(await storedHashes(page)).toEqual([sha256(pdf.buffer)]);
  await context.close();
});

test("E2E-FL-ATT-02: evidence needs the incident details first, then works", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await expect(page.getByTestId("evidence-needs-details")).toHaveText("Create the incident details above first. Evidence is attached to the incident record.");
  await expect(attachInput(page)).toBeDisabled();
  await createDetails(page, "Burst water main");
  await expect(page.getByTestId("evidence-needs-details")).toBeHidden();
  await expect(attachInput(page)).toBeEnabled();
  await context.close();
});

test("E2E-FL-ATT-03: evidence survives an offline reload and downloads byte for byte", async ({ browser }) => {
  const { context, page } = await offlineProfileInIncident(browser);
  const pdf = PDF();
  await incidentWithEvidence(page, "Burst water main", [pdf, NOTES()]);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-session", "ready");
  await expect(page.getByTestId("evidence-count")).toHaveText("2 attachments");
  await expect(page.getByTestId("attachment-name")).toHaveText(["notes.txt", "report.pdf"]);
  const saved = await downloadAttachment(page, "report.pdf");
  expect(saved.suggested).toBe("report.pdf");
  expect(saved.bytes.equals(pdf.buffer)).toBe(true);
  await context.close();
});

test("E2E-FL-ATT-04: export, review on a second device before anything is applied, then import and download", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  const pdf = PDF();
  const png = PNG();
  await incidentWithEvidence(a.page, "Burst water main", [pdf, png]);
  const capsule = await exportBytes(a.page);

  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, DOC);
  await chooseCapsule(b.page, capsule);
  const review = reviewPanel(b.page);
  await expect(review).toBeVisible();
  await expect(b.page.getByRole("heading", { name: "Review attachments before importing" })).toBeFocused();
  await expect(review).toContainText("report.pdf");
  await expect(review).toContainText("photo.png");
  await expect(review).toContainText(typeLabelOfName("report.pdf"));
  await expect(review).toContainText(formatBytes(pdf.buffer.length));
  await expect(b.page.getByTestId("review-count")).toHaveText("2 attachments");
  await expect(b.page.getByTestId("review-total")).toHaveText(formatBytes(pdf.buffer.length + png.buffer.length));
  await expect(b.page.getByTestId("review-destination")).toHaveText(DOC);
  await expect(b.page.getByTestId("review-unsafe-warning")).toHaveText(UNSAFE);
  await expect(b.page.getByTestId("review-sender-warning")).toContainText("not authenticated");
  // Nothing is applied before the user confirms.
  expect(await itemTexts(b.page)).toEqual([]);
  await expect(b.page.getByTestId("evidence-count")).toBeHidden();
  expect(await storedHashes(b.page)).toEqual([]);
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("Imported 1 checklist item and 2 attachments. Saved on this device.");
  await expect(reviewPanel(b.page)).toHaveCount(0);
  await expect(b.page.getByTestId("evidence-count")).toHaveText("2 attachments");
  expect(await itemTexts(b.page)).toEqual(["Isolate the valve"]);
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
  await expect(b.page.getByTestId("evidence-count")).toHaveText("2 attachments");
  expect(await itemTexts(b.page)).toEqual(["Isolate the valve"]);
  await a.context.close();
  await b.context.close();
});

test("E2E-FL-ATT-05: Discard applies nothing and returns focus to the file chooser", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  await incidentWithEvidence(a.page, "Burst water main", [PDF()]);
  const capsule = await exportBytes(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, DOC);
  await chooseCapsule(b.page, capsule);
  await expect(reviewPanel(b.page)).toBeVisible();
  await press(b.page, btn(b.page, "Discard capsule"));
  await expect(reviewPanel(b.page)).toHaveCount(0);
  await expect(importInput(b.page)).toBeFocused();
  expect(await itemTexts(b.page)).toEqual([]);
  expect(await storedHashes(b.page)).toEqual([]);
  await a.context.close();
  await b.context.close();
});

test("E2E-FL-ATT-06: FieldLedger shares by file only; even a tiny attachment never gets a QR control", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await incidentWithEvidence(page, "Burst water main", [TINY()]);
  await expect(page.getByTestId("transfer-file-only")).toHaveText(FILE_ONLY);
  await expect(page.getByRole("button", { name: /QR/i })).toHaveCount(0);
  await expect(page.getByTestId("transfer-mode")).toHaveText("Transfer: file (.gscap)");
  await expect(btn(page, "Export capsule (.gscap)")).toBeVisible();
  await expect(page.getByLabel("Import capsule (.gscap)")).toBeVisible();
  const bytes = await exportBytes(page);
  // The exported file is a version 2 capsule (byte 6 is the version), never a QR frame.
  expect(bytes[6]).toBe(2);
  await context.close();
});

test("E2E-FL-ATT-07: missing content shows as unavailable, never crashes, and travels as a reference without its file", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  const pdf = PDF();
  await incidentWithEvidence(a.page, "Burst water main", [pdf]);
  const full = await exportBytes(a.page);
  await deleteStoredHash(a.page, sha256(pdf.buffer));
  await a.page.reload();
  await expect(a.page.locator("html")).toHaveAttribute("data-session", "ready");
  const row = a.page.getByTestId("attachment-row");
  await expect(row).toHaveAttribute("data-available", "false");
  await expect(row).toContainText("Unavailable on this device.");
  await expect(row).toContainText("This device does not have the file's content. Ask the sender to export the capsule again, then import it here.");
  await expect(btn(a.page, "Download attachment: report.pdf")).toBeDisabled();
  await expect(btn(a.page, "Remove attachment: report.pdf")).toBeEnabled();
  const capsule = await exportBytes(a.page);
  await expect(a.page.getByTestId("export-message")).toHaveText("1 file could not be included because its content is not on this device.");
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, DOC);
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
  await a.context.close();
  await b.context.close();
});

test("E2E-FL-ATT-08: rejected files are never dropped silently; the error sits beside each file; accepted files still attach", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await createDetails(page, "Burst water main");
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
  await press(page, btn(page, "Attach selected files"));
  await expect(page.getByTestId("evidence-count")).toHaveText("1 attachment");
  // The rejected files stay listed (with their reasons) until the user dismisses them.
  await expect(rows).toHaveCount(5);
  await expect(rowOf("huge.pdf")).toContainText("limit is 5 MB");
  await btn(page, "Remove selected file: huge.pdf").click();
  await expect(rows).toHaveCount(4);
  expect(await storedHashes(page)).toEqual([sha256(pdf.buffer)]);
  await context.close();
});

test("E2E-FL-ATT-09: a tampered, truncated or wrong-incident capsule is rejected and the incident is unchanged", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  await incidentWithEvidence(a.page, "Burst water main", [PDF()]);
  const good = await exportBytes(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, DOC);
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

  expect(await itemTexts(b.page)).toEqual([]);
  expect(await storedHashes(b.page)).toEqual([]);
  await expect(b.page.getByTestId("evidence-count")).toBeHidden();

  // A capsule for another incident is refused before anything is staged.
  const other = await newProfile(browser);
  await loadUntilOfflineReady(other.page);
  await join(other.page, "other-incident");
  await incidentWithEvidence(other.page, "Elsewhere", [PNG()]);
  const wrong = await exportBytes(other.page);
  await chooseCapsule(b.page, wrong, "wrong.gscap");
  await expect(result).toHaveAttribute("data-import-state", "rejected");
  await expect(result).toContainText("different incident");
  await expect(reviewPanel(b.page)).toHaveCount(0);
  expect(await storedHashes(b.page)).toEqual([]);
  for (const p of [a, b, other]) await p.context.close();
});

test("E2E-FL-ATT-10: removing a reference needs a confirm and never touches the stored file or the checklist", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  const pdf = PDF();
  await incidentWithEvidence(page, "Burst water main", [pdf, PNG()]);
  await btn(page, "Remove attachment: report.pdf").click();
  await expect(page.getByTestId("attachment-row").filter({ hasText: "report.pdf" }).getByText("Remove this reference from the incident? The file stays on this device.")).toBeVisible();
  await press(page, btn(page, "Keep attachment: report.pdf"));
  await expect(page.getByTestId("evidence-count")).toHaveText("2 attachments");
  await btn(page, "Remove attachment: report.pdf").click();
  await btn(page, "Confirm remove attachment: report.pdf").click();
  await expect(page.getByTestId("evidence-count")).toHaveText("1 attachment");
  await expect(page.getByTestId("attachment-name")).toHaveText("photo.png");
  expect(await itemTexts(page)).toEqual(["Isolate the valve"]);
  expect((await storedHashes(page)).length).toBe(2);
  await awaitSaved(page);
  await context.close();
});

test("E2E-FL-ATT-11: keyboard-only attach, remove, download, review and import", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  const pdf = PDF();
  await createDetails(a.page, "Burst water main");
  await chooseFiles(a.page, pdf, PNG());
  await press(a.page, btn(a.page, "Remove selected file: photo.png"));
  await expect(a.page.getByTestId("attach-selected-row")).toHaveCount(1);
  await press(a.page, btn(a.page, "Attach selected files"));
  await expect(a.page.getByTestId("evidence-count")).toHaveText("1 attachment");
  await awaitSaved(a.page);
  const saved = await downloadAttachment(a.page, "report.pdf", true);
  expect(saved.bytes.equals(pdf.buffer)).toBe(true);
  const capsule = await exportBytes(a.page);

  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, DOC);
  await chooseCapsule(b.page, capsule);
  await expect(b.page.getByRole("heading", { name: "Review attachments before importing" })).toBeFocused();
  await b.page.keyboard.press("Tab");
  await expect(btn(b.page, "Import capsule")).toBeFocused();
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("Imported 1 attachment.");
  await press(b.page, btn(b.page, "Remove attachment: report.pdf"));
  await expect(btn(b.page, "Keep attachment: report.pdf")).toBeFocused();
  await press(b.page, btn(b.page, "Confirm remove attachment: report.pdf"));
  await expect(b.page.getByTestId("evidence-count")).toBeHidden();
  await a.context.close();
  await b.context.close();
});

test("E2E-FL-ATT-12: reduced motion leaves no running animation on the evidence surfaces", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  await incidentWithEvidence(a.page, "Burst water main", [PDF()]);
  const capsule = await exportBytes(a.page);
  const b = await newProfile(browser);
  await b.page.emulateMedia({ reducedMotion: "reduce" });
  await loadUntilOfflineReady(b.page);
  await join(b.page, DOC);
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

test("E2E-FL-ATT-13: a capsule without attachments still imports straight away, with no review; opening it writes nothing new", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  const before = await saveSequence(page);
  const bytes = await buildCapsule(DOC, "fieldledger", (r) => {
    r.collection(incidentAdapter).put("incident", { title: "From peer", location: "", severity: "high", status: "open", notes: "" });
  });
  await chooseCapsule(page, Buffer.from(bytes));
  await expect(importResult(page)).toHaveAttribute("data-import-state", "applied-saved");
  await expect(importResult(page)).toContainText("Capsule applied and saved locally.");
  await expect(reviewPanel(page)).toHaveCount(0);
  await expect(page.locator("#f-title")).toHaveValue("From peer");
  expect(await storedHashes(page)).toEqual([]);
  expect(await saveSequence(page)).toBeGreaterThan(before);
  await expect(page.locator("#import-help")).toHaveText(
    "Choosing a file imports it straight away, with no preview, unless it contains attachments. Capsules with attachments show a review first. Nothing changes until you confirm. The capsule is checked first: a damaged or wrong file is rejected and nothing is changed.",
  );
  await context.close();
});

test("E2E-FL-ATT-14: opening an attachment-free incident writes no attachment schema; the first evidence does", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await createDetails(page, "Burst water main");
  await awaitSaved(page);
  const stored = async (): Promise<boolean> => {
    const records = await readStoredRecords(page);
    expect(records).toHaveLength(1);
    return Buffer.from(records[0]?.bytes ?? []).includes("attachment");
  };
  expect(await stored()).toBe(false);
  await attachEvidence(page, PDF());
  await awaitSaved(page);
  expect(await stored()).toBe(true);
  await context.close();
});

test("E2E-FL-ATT-15: two devices attach different evidence to the same incident; after exchanging capsules both keep both", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  const pdf = PDF();
  await incidentWithEvidence(a.page, "Burst water main", [pdf]);
  const first = await exportBytes(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, DOC);
  await chooseCapsule(b.page, first);
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("Imported 1 checklist item and 1 attachment.");

  // Both devices now add a different file while apart.
  const png = PNG();
  const notes = NOTES();
  await attachEvidenceMore(a.page, png, 2);
  await attachEvidenceMore(b.page, notes, 2);
  const fromA = await exportBytes(a.page);
  const fromB = await exportBytes(b.page);
  await chooseCapsule(a.page, fromB);
  await press(a.page, btn(a.page, "Import capsule"));
  await expect(importResult(a.page)).toContainText("Imported 2 attachments (1 already on this device)");
  await chooseCapsule(b.page, fromA);
  await press(b.page, btn(b.page, "Import capsule"));
  await expect(importResult(b.page)).toContainText("Imported 2 attachments (1 already on this device)");
  for (const p of [a, b]) {
    await expect(p.page.getByTestId("evidence-count")).toHaveText("3 attachments");
    await expect(p.page.getByTestId("attachment-name")).toHaveText(["notes.txt", "photo.png", "report.pdf"]);
    expect(await storedHashes(p.page)).toEqual([sha256(pdf.buffer), sha256(png.buffer), sha256(notes.buffer)].sort());
  }
  await a.context.close();
  await b.context.close();
});

test("E2E-FL-ATT-16: an Office document attaches, exports and downloads with its exact bytes", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  const docx = DOCX();
  await incidentWithEvidence(a.page, "Burst water main", [docx]);
  const capsule = await exportBytes(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, DOC);
  await chooseCapsule(b.page, capsule);
  await expect(reviewPanel(b.page)).toContainText(typeLabelOfName("plan.docx"));
  await press(b.page, btn(b.page, "Import capsule"));
  const saved = await downloadAttachment(b.page, "plan.docx");
  expect(saved.bytes.equals(docx.buffer)).toBe(true);
  await a.context.close();
  await b.context.close();
});

/** Attach one more file to an incident that already lists some, and wait for the new count. */
async function attachEvidenceMore(page: import("@playwright/test").Page, file: ReturnType<typeof NOTES>, expected: number): Promise<void> {
  await chooseFiles(page, file);
  await press(page, btn(page, "Attach selected files"));
  await expect(page.getByTestId("evidence-count")).toHaveText(`${expected} attachments`);
  await awaitSaved(page);
}
test("E2E-FL-ATT-17: every Download, Remove and Remove selected button has a unique accessible name; a 200-character name stays inside its row at 320 px", async ({ browser }) => {
  const { context, page } = await newProfile(browser, { viewport: { width: 320, height: 640 } });
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await createDetails(page, "Names");
  const longName = `${"y".repeat(196)}.png`;
  await attachInput(page).setInputFiles([{ name: longName, mimeType: "image/png", buffer: PNG().buffer }, PDF(), NOTES()]);
  const selected = page.getByTestId("attach-selected-row");
  await expect(selected).toHaveCount(3);
  const removeSelected = await page.locator('[data-testid="attach-selected-row"] button').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent ?? ""));
  expect(new Set(removeSelected).size).toBe(3);
  expect(await selected.first().evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await press(page, btn(page, "Attach selected files"));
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

test("E2E-FL-ATT-18: the export-size line shows above 20 MiB, is absent at exactly 20 MiB, and never blocks saving", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await createDetails(page, "Big evidence");
  const MIB = 1024 * 1024;
  const line = page.getByTestId("attachment-export-size");
  await chooseFiles(page, bigText("a.txt", 5 * MIB, "a"), bigText("b.txt", 5 * MIB, "b"), bigText("c.txt", 5 * MIB, "c"), bigText("d.txt", 5 * MIB, "d"));
  await press(page, btn(page, "Attach selected files"));
  await expect(page.getByTestId("evidence-count")).toHaveText("4 attachments");
  await expect(line).toBeHidden();
  await chooseFiles(page, bigText("e.txt", 1024, "e"));
  await press(page, btn(page, "Attach selected files"));
  await expect(page.getByTestId("evidence-count")).toHaveText("5 attachments");
  await expect(line).toBeVisible();
  await expect(line).toHaveText("These files total 20.0 MB; one exported .gscap holds at most 20 MB.");
  await expect(attachInput(page)).toBeEnabled();
  await context.close();
});

test("E2E-FL-ATT-19: stored bytes replaced by different bytes of the same size read as unavailable and download nothing; importing the capsule restores them", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  const pdf = PDF();
  await incidentWithEvidence(page, "Burst water main", [pdf]);
  const capsule = await exportBytes(page);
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

test("E2E-FL-ATT-20: a reference-only import stays unavailable after an offline reload; the sender's full capsule later restores the same reference", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  const pdf = PDF();
  await incidentWithEvidence(a.page, "Burst water main", [pdf]);
  const full = await exportBytes(a.page);
  await deleteStoredHash(a.page, sha256(pdf.buffer));
  await a.page.reload();
  const refOnly = await exportBytes(a.page);
  const b = await offlineProfileInIncident(browser);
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

test("E2E-FL-ATT-21: reopening an attachment-free incident rewrites nothing: the stored record is byte-identical and no save runs", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await createDetails(page, "Burst water main");
  await awaitSaved(page);
  const stored = async (): Promise<number[]> => {
    const records = await readStoredRecords(page);
    expect(records).toHaveLength(1);
    return Array.from(records[0]?.bytes ?? []);
  };
  const before = await stored();
  expect(Buffer.from(before).includes("attachment")).toBe(false);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-session", "ready");
  await expect(page.getByTestId("save-indicator")).toHaveAttribute("data-save-sequence", "0");
  expect(await stored()).toEqual(before);
  await context.close();
});

test("E2E-FL-ATT-22: offline, every request is a same-origin GET, and attach, export, import and download all work", async ({ browser }) => {
  const { context, page } = await offlineProfileInIncident(browser);
  const requests: Array<{ url: string; method: string }> = [];
  page.on("request", (r) => requests.push({ url: r.url(), method: r.method() }));
  const pdf = PDF();
  await incidentWithEvidence(page, "Offline incident", [pdf]);
  const capsule = await exportBytes(page);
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

test("E2E-FL-ATT-23: 101 hostile evidence references list 100 rows and one overflow line, with no horizontal overflow at 320 px", async ({ browser }) => {
  const bytes = await buildCapsule(DOC, "fieldledger", (r) => {
    r.collection(incidentAdapter).put("incident", { title: "Hostile", location: "", severity: "high", status: "open", notes: "" });
    const refs = r.collection(attachmentAdapter);
    for (let i = 0; i < 101; i += 1) {
      const sha = i.toString(16).padStart(64, "0");
      refs.put(attachmentRefId(EVIDENCE_OWNER_ID, sha), {
        ownerId: EVIDENCE_OWNER_ID,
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
  await join(page, DOC);
  await chooseCapsule(page, Buffer.from(bytes));
  await expect(importResult(page)).toHaveAttribute("data-import-state", "applied-saved");
  await expect(page.getByTestId("evidence-count")).toHaveText("101 attachments");
  await expect(page.getByTestId("attachment-row")).toHaveCount(100);
  await expect(page.getByTestId("attachment-overflow")).toHaveText("and 1 more attachment not listed here");
  await expect(importResult(page).getByTestId("import-attachment-note")).toHaveText("101 attachment references arrived without their files; they show as unavailable.");
  expect(await noHorizontalOverflow(page)).toBe(true);
  await context.close();
});
test("E2E-FL-ATT-24: focus stays on the file input after choosing; Remove selected moves it to the next Remove button, then back to the input", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await createDetails(page, "Burst water main");
  const item = page.getByLabel("New checklist item");
  await item.fill("Isolate the valve");
  await attachInput(page).focus();
  await attachInput(page).setInputFiles([PDF(), PNG()]);
  await expect(page.getByTestId("attach-selected-row")).toHaveCount(2);
  await expect(item).toHaveValue("Isolate the valve");
  await expect(attachInput(page)).toBeFocused();
  await press(page, btn(page, "Remove selected file: report.pdf"));
  await expect(btn(page, "Remove selected file: photo.png")).toBeFocused();
  await press(page, btn(page, "Remove selected file: photo.png"));
  await expect(page.getByTestId("attach-selected-row")).toHaveCount(0);
  await expect(attachInput(page)).toBeFocused();
  await expect(item).toHaveValue("Isolate the valve");
  await context.close();
});

test("E2E-FL-ATT-25: a failed store write keeps the selection: nothing is attached and the error is shown", async ({ browser }) => {
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await createDetails(page, "Burst water main");
  await chooseFiles(page, PDF());
  await armAbort(page);
  await press(page, btn(page, "Attach selected files"));
  await expect(page.getByTestId("attach-problem")).toBeVisible();
  await expect(page.getByTestId("attach-problem")).toContainText("Nothing was added");
  await expect(page.getByTestId("evidence-count")).toBeHidden();
  expect(await storedHashes(page)).toEqual([]);
  await context.close();
});

test("E2E-FL-ATT-26: a capsule that carries a file no reference uses is rejected with the incident unchanged", async ({ browser }) => {
  const r = createKit().createReplica(DOC);
  r.collection(incidentAdapter).put("incident", { title: "From peer", location: "", severity: "high", status: "open", notes: "" });
  const orphan = textBytes("orphan\n");
  const bytes = await encodeCapsule({
    app: "fieldledger",
    documentId: DOC,
    update: r.exportState(),
    attachments: [{ sha256: await sha256Hex(orphan), name: "orphan.txt", mime: "text/plain", bytes: orphan }],
  });
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, DOC);
  await chooseCapsule(page, Buffer.from(bytes));
  await expect(importResult(page)).toHaveAttribute("data-import-state", "rejected");
  await expect(importResult(page)).toHaveAttribute("data-import-code", "AttachmentRejected");
  await expect(importResult(page)).toContainText("Nothing was changed.");
  await expect(reviewPanel(page)).toHaveCount(0);
  await expect(page.getByTestId("evidence-needs-details")).toBeVisible();
  expect(await storedHashes(page)).toEqual([]);
  await context.close();
});

test("E2E-FL-ATT-27: when saving fails after Import, the result says applied but NOT saved and offers Retry save", async ({ browser }) => {
  const a = await newProfile(browser);
  await loadUntilOfflineReady(a.page);
  await join(a.page, DOC);
  const pdf = PDF();
  await incidentWithEvidence(a.page, "Burst water main", [pdf]);
  const first = await exportBytes(a.page);
  await addItemUi(a.page, "Second step");
  await awaitSaved(a.page);
  const second = await exportBytes(a.page);
  const b = await newProfile(browser);
  await loadUntilOfflineReady(b.page);
  await join(b.page, DOC);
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
  await expect(alert.getByRole("button", { name: "Retry save" })).toBeVisible();
  await a.context.close();
  await b.context.close();
});
