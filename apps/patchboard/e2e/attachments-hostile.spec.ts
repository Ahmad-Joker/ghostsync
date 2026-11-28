/**
 * AC-ATT-010-14 in a real browser (EV-FIXTURE: Chromium emulation, one profile). A hostile capsule with 3,000 references
 * to ONE card, built with the real Kit and capsule encoder. The assertions are structural; timings are diagnostics and
 * the 60 s ceiling is a sanity check, not the proof.
 */
import { expect, test } from "@playwright/test";
import { formatBytes } from "@ghostsync/attachments";
import { buildHostileCapsule } from "../tests/hostile-review-fixture.js";
import { chooseCapsule, importResult, reviewPanel } from "./attachment-helpers.js";
import { BOARD, join, loadUntilOfflineReady, newProfile } from "./helpers.js";

const SANITY_CEILING_MS = 60_000;

test("E2E-ATT-27: the review of 3,000 references to one card renders 100 rows and one overflow line, with usable Import and Discard", async ({ browser }) => {
  const hostile = await buildHostileCapsule(BOARD);
  const x = hostile.expected;
  console.info(`[AC-ATT-010-14 PatchBoard Chromium] capsule ${hostile.bytes.length} bytes, Kit update ${hostile.updateBytes} bytes`);
  const { context, page } = await newProfile(browser);
  await loadUntilOfflineReady(page);
  await join(page, BOARD);

  const t0 = Date.now();
  await chooseCapsule(page, Buffer.from(hostile.bytes));
  await expect(reviewPanel(page)).toBeVisible();
  const reviewMs = Date.now() - t0;
  console.info(`[AC-ATT-010-14 PatchBoard Chromium] review visible after ${reviewMs} ms`);
  expect(reviewMs).toBeLessThan(SANITY_CEILING_MS);

  // Bounded rows and the exact overflow line.
  const panel = reviewPanel(page);
  const rendered = await page.getByTestId("review-row").count();
  console.info(`[AC-ATT-010-14 PatchBoard Chromium] review rows rendered ${rendered}, hidden ${x.references - rendered}`);
  expect(rendered).toBeLessThanOrEqual(100);
  expect(rendered).toBe(x.rendered);
  await expect(panel.getByText(x.overflowLine, { exact: true })).toHaveCount(1);
  await expect(panel.getByText(x.overflowLine, { exact: true })).toBeVisible();

  // Counts and totals cover all 3,000 references (expected values come from the fixture inputs).
  await expect(page.getByTestId("review-count")).toHaveText(`${x.references} attachments`);
  await expect(page.getByTestId("review-files")).toHaveText(`${x.uniqueBlobs} files`);
  await expect(page.getByTestId("review-total")).toHaveText(formatBytes(x.totalBytes));
  await expect(page.getByTestId("review-not-included")).toHaveText(`${x.contentNotIncluded} files whose content is not included.`);

  // Import and Discard: present, enabled, inside the viewport.
  const importBtn = page.getByTestId("attachment-import-btn");
  const discardBtn = page.getByTestId("attachment-discard-btn");
  const viewport = page.viewportSize();
  for (const b of [importBtn, discardBtn]) {
    await expect(b).toBeVisible();
    await expect(b).toBeEnabled();
    // The review reveals itself with a smooth scroll, so a one-shot read can land mid-animation: wait for the final geometry.
    await expect
      .poll(async () => {
        const box = await b.boundingBox();
        return box !== null && viewport !== null && box.y >= 0 && box.y + box.height <= viewport.height && box.x >= 0 && box.x + box.width <= viewport.width ? "inside" : JSON.stringify({ box, viewport });
      })
      .toBe("inside");
  }

  // The page is responsive after the render: a click and keypresses are handled promptly.
  const heading = page.getByTestId("attachment-review-heading");
  const t1 = Date.now();
  await heading.click();
  await expect(heading).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(importBtn).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(discardBtn).toBeFocused();
  console.info(`[AC-ATT-010-14 PatchBoard Chromium] click + 2 keypresses handled in ${Date.now() - t1} ms`);

  // Discard by keyboard: the review goes away and the board is unchanged.
  await page.keyboard.press("Enter");
  await expect(reviewPanel(page)).toHaveCount(0);
  await expect(page.locator('li[data-card-id="card-hostile"]')).toHaveCount(0);

  // Choose it again and Import by keyboard: the card list is bounded the same way.
  await chooseCapsule(page, Buffer.from(hostile.bytes));
  await expect(reviewPanel(page)).toBeVisible();
  const t2 = Date.now();
  await importBtn.focus();
  await page.keyboard.press("Enter");
  await expect(importResult(page)).toHaveAttribute("data-import-state", "applied-saved");
  console.info(`[AC-ATT-010-14 PatchBoard Chromium] import applied after ${Date.now() - t2} ms`);
  const card = page.locator('li[data-card-id="card-hostile"]');
  await expect(card.getByTestId("card-attachment-count")).toHaveText(`${x.references} attachments`);
  const cardRows = await card.getByTestId("attachment-row").count();
  console.info(`[AC-ATT-010-14 PatchBoard Chromium] card rows rendered ${cardRows}, hidden ${x.references - cardRows}`);
  expect(cardRows).toBeLessThanOrEqual(100);
  expect(cardRows).toBe(x.rendered);
  await expect(card.getByTestId("attachment-overflow")).toHaveText(x.overflowLine);
  await context.close();
});
