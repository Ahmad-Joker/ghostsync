/**
 * Screenshots of the attachment surfaces for visual review. Written under the task folder only (never committed).
 * EV-FIXTURE: Chromium emulation. They prove how the layout renders in this browser, not on a phone.
 */
import { mkdirSync } from "node:fs";
import { join as joinPath } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  JPG,
  NOTES,
  OVERSIZE,
  HTML,
  PDF,
  PNG,
  SPOOFED_PNG,
  addCardWithFiles,
  attachInput,
  chooseCapsule,
  deleteStoredHash,
  exportCapsule,
  reviewPanel,
  sha256,
} from "./attachment-helpers.js";
import { BOARD, btn, join, loadUntilOfflineReady, newProfile, press } from "./helpers.js";

test.use({ trace: "off" });

const OUT = fileURLToPath(new URL("../../../.agents/tasks/file-attachments/screenshots/patchboard/", import.meta.url));
mkdirSync(OUT, { recursive: true });

const LONG = `incident-photo-${"x".repeat(80)}.png`;
const shot = (page: Page, name: string): Promise<Buffer> => page.screenshot({ path: joinPath(OUT, `${name}.png`) });
const panel = (locator: Locator, name: string): Promise<Buffer> => locator.screenshot({ path: joinPath(OUT, `${name}.png`) });
const addPanel = (page: Page): Locator => page.locator("section.pb-add");
const transferPanel = (page: Page): Locator => page.locator("section.pb-transfer");

for (const [label, viewport] of [
  ["desktop", { width: 1280, height: 900 }],
  ["390", { width: 390, height: 844 }],
  ["320", { width: 320, height: 568 }],
] as const) {
  test(`SHOTS-ATT-${label}: form, list, review, QR explanation, errors, unavailable`, async ({ browser }) => {
    const a = await newProfile(browser, { viewport });
    await loadUntilOfflineReady(a.page);
    await join(a.page, BOARD);
    await a.page.getByLabel("New card title").fill("Pump leak");
    await a.page.getByLabel("Notes (optional)").fill("Check the gasket");
    await attachInput(a.page).setInputFiles([
      { name: LONG, mimeType: "image/png", buffer: PNG().buffer },
      PDF(),
      NOTES(),
      OVERSIZE(),
      HTML(),
      SPOOFED_PNG(),
    ]);
    await a.page.getByTestId("attach-selected-row").nth(5).waitFor();
    await panel(addPanel(a.page), `${label}-01-card-form-with-selected-files-and-errors`);
    await btn(a.page, "Remove selected file: huge.pdf").click();
    await btn(a.page, "Remove selected file: page.html").click();
    await btn(a.page, "Remove selected file: fake.png").click();
    await press(a.page, btn(a.page, "Add card"));
    const card = a.page.locator("li[data-card-id]", { has: a.page.getByTestId("card-title").filter({ hasText: "Pump leak" }) });
    await card.getByTestId("card-attachment-count").waitFor();
    await card.scrollIntoViewIfNeeded();
    await panel(card, `${label}-02-card-with-count-and-attachment-list`);
    await a.page.getByTestId("qr-attachments-reason").scrollIntoViewIfNeeded();
    await panel(page_qr(a.page), `${label}-03-qr-explanation-with-file-transfer`);
    await btn(a.page, `Remove attachment: ${LONG}`).click();
    await card.scrollIntoViewIfNeeded();
    await panel(card, `${label}-04-remove-reference-confirm`);
    await btn(a.page, `Keep attachment: ${LONG}`).click();
    const capsule = await exportCapsule(a.page);

    const b = await newProfile(browser, { viewport });
    await loadUntilOfflineReady(b.page);
    await join(b.page, BOARD);
    await chooseCapsule(b.page, capsule);
    await reviewPanel(b.page).waitFor();
    await b.page.waitForTimeout(600);
    await shot(b.page, `${label}-05-import-review-first-viewport`);
    await panel(reviewPanel(b.page), `${label}-06-import-review-panel`);
    await press(b.page, btn(b.page, "Import capsule"));
    await b.page.getByTestId("import-result").getByText(/Imported/).first().waitFor();
    await panel(transferPanel(b.page), `${label}-07-import-result`);

    await deleteStoredHash(b.page, sha256(PDF().buffer));
    await b.page.reload();
    await b.page.getByTestId("attachment-row").first().waitFor();
    const imported = b.page.locator("li[data-card-id]", { has: b.page.getByTestId("card-title").filter({ hasText: "Pump leak" }) });
    await imported.scrollIntoViewIfNeeded();
    await panel(imported, `${label}-08-unavailable-attachment`);

    await b.page.getByLabel("New card title").fill("Second");
    await attachInput(b.page).setInputFiles([JPG()]);
    await b.page.getByTestId("attach-selected-row").first().waitFor();
    await shot(b.page, `${label}-09-form-after-attach-viewport`);
    await a.context.close();
    await b.context.close();
  });
}

function page_qr(page: Page): Locator {
  return page.getByTestId("qr-transfer");
}
