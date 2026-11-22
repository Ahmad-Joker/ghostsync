/**
 * Attachment layout at 390 px (iPhone) and 320 px, plus the overlap audit over every new surface
 * (EV-FIXTURE: Chromium emulation; not a physical-device result).
 */
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  OVERSIZE,
  PDF,
  PNG,
  addCardWithFiles,
  attachInput,
  box,
  chooseCapsule,
  deleteStoredHash,
  exportCapsule,
  noHorizontalOverflow,
  reviewPanel,
  sha256,
} from "./attachment-helpers.js";
import { BOARD, btn, join, loadUntilOfflineReady, newProfile, press } from "./helpers.js";
import { auditOverlap } from "./overlap.js";

test.use({ trace: "off" });

const LONG = `incident-photo-${"x".repeat(80)}.png`;
const VIEWPORTS = [
  ["1280", { width: 1280, height: 800 }],
  ["390", { width: 390, height: 844 }],
  ["320", { width: 320, height: 568 }],
] as const;

async function audit(page: Page, key: string): Promise<void> {
  const r = await auditOverlap(page);
  expect(r.checkedElements, `${key}: elements checked`).toBeGreaterThan(3);
  expect(r.hitFailures, `${key}: covered elements`).toEqual([]);
  expect(r.pseudoFailures, `${key}: decorative layers`).toEqual([]);
  expect(r.qrFailures, `${key}: QR effects`).toEqual([]);
}

/** Every visible attachment control is at least 44 px in both directions. */
async function expectTargets(page: Page, key: string): Promise<void> {
  const small = await page.evaluate(() => {
    const sel = [".gs-attach button", ".gs-attach-row button", ".gs-attach-review button", ".gs-attach input[type=file]"].join(",");
    const out: string[] = [];
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || el.closest("[hidden]") !== null) continue;
      if (r.height < 43.5 || r.width < 43.5) out.push(`${el.tagName.toLowerCase()} ${Math.round(r.width)}x${Math.round(r.height)} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").slice(0, 40)}"`);
    }
    return out;
  });
  expect(small, `${key}: controls under 44px`).toEqual([]);
}

async function expectInViewport(page: Page, selector: ReturnType<Page["getByTestId"]>, key: string): Promise<void> {
  const b = await box(selector);
  const vh = page.viewportSize()?.height ?? 0;
  expect(b.y, `${key}: top`).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height, `${key}: bottom`).toBeLessThanOrEqual(vh);
}

for (const [name, viewport] of VIEWPORTS) {
  test(`E2E-ATT-L-${name}: picker, card list, QR reason and unavailable state fit without overflow, overlap or small targets`, async ({ browser }) => {
    const { context, page } = await newProfile(browser, { viewport });
    await loadUntilOfflineReady(page);
    await join(page, BOARD);
    expect(await noHorizontalOverflow(page)).toBe(true);
    await attachInput(page).scrollIntoViewIfNeeded();
    await expectTargets(page, `${name} empty picker`);
    await page.getByLabel("New card title").fill("Pump leak");
    await attachInput(page).setInputFiles([
      { name: LONG, mimeType: "image/png", buffer: PNG().buffer },
      { name: "report.pdf", mimeType: "application/pdf", buffer: PDF().buffer },
      OVERSIZE(),
    ]);
    await expect(page.getByTestId("attach-selected-row")).toHaveCount(3);
    expect(await noHorizontalOverflow(page)).toBe(true);
    await expectTargets(page, `${name} selected files`);
    await audit(page, `${name} selected files`);
    await press(page, btn(page, "Add card"));
    await expect(page.getByTestId("card-attachment-count")).toHaveText("2 attachments");
    expect(await noHorizontalOverflow(page)).toBe(true);
    await expectTargets(page, `${name} card list`);
    await audit(page, `${name} card list`);
    // The complete name is in the DOM text, not only in a title attribute.
    await expect(page.getByTestId("attachment-name").first()).toContainText("x".repeat(80));
    await page.getByTestId("qr-attachments-reason").scrollIntoViewIfNeeded();
    expect(await noHorizontalOverflow(page)).toBe(true);
    await audit(page, `${name} QR reason`);
    const hash = sha256(PDF().buffer);
    await deleteStoredHash(page, hash);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-session", "ready");
    await expect(page.getByTestId("attachment-row").filter({ hasText: "report.pdf" })).toHaveAttribute("data-available", "false");
    expect(await noHorizontalOverflow(page)).toBe(true);
    await expectTargets(page, `${name} unavailable`);
    await audit(page, `${name} unavailable`);
    await context.close();
  });

  test(`E2E-ATT-R-${name}: the import review keeps Import and Discard in the first viewport and never overflows`, async ({ browser }) => {
    const a = await newProfile(browser, { viewport });
    await loadUntilOfflineReady(a.page);
    await join(a.page, BOARD);
    await addCardWithFiles(a.page, "Pump leak", [
      { name: LONG, mimeType: "image/png", buffer: PNG().buffer },
      PDF(),
    ]);
    const capsule = await exportCapsule(a.page);
    const b = await newProfile(browser, { viewport });
    await loadUntilOfflineReady(b.page);
    await join(b.page, BOARD);
    // Smooth scrolling is off before the review opens: the app's own reveal scroll is then instant and cannot
    // still be animating (and move the page) after the position below is set and measured.
    await b.page.emulateMedia({ reducedMotion: "reduce" });
    await chooseCapsule(b.page, capsule);
    await expect(reviewPanel(b.page)).toBeVisible();
    await expect(b.page.getByRole("heading", { name: "Review attachments before importing" })).toBeFocused();
    await b.page.getByRole("heading", { name: "Review attachments before importing" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await expectInViewport(b.page, b.page.getByTestId("attachment-import-btn"), `${name} Import`);
    await expectInViewport(b.page, b.page.getByTestId("attachment-discard-btn"), `${name} Discard`);
    expect(await noHorizontalOverflow(b.page)).toBe(true);
    await expectTargets(b.page, `${name} review`);
    await audit(b.page, `${name} review`);
    await a.context.close();
    await b.context.close();
  });
}
