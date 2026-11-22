/**
 * Screenshots of the evidence surfaces for visual review. Written under the task folder only (never committed).
 * EV-FIXTURE: Chromium emulation. They prove how the layout renders in this browser, not on a phone.
 */
import { mkdirSync } from "node:fs";
import { join as joinPath } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  HTML,
  JPG,
  NOTES,
  OVERSIZE,
  PDF,
  PNG,
  SPOOFED_PNG,
  attachInput,
  btn,
  chooseCapsule,
  deleteStoredHash,
  exportBytes,
  press,
  reviewPanel,
  sha256,
} from "./attachment-helpers.js";
import { DOC, addItemUi, awaitSaved, createDetails, join, loadUntilOfflineReady, newProfile } from "./helpers.js";

test.use({ trace: "off" });

const OUT = fileURLToPath(new URL("../../../.agents/tasks/file-attachments/screenshots/fieldledger/", import.meta.url));
mkdirSync(OUT, { recursive: true });
const LONG = `incident-photo-${"x".repeat(80)}.png`;

const shot = (page: Page, name: string): Promise<Buffer> => page.screenshot({ path: joinPath(OUT, `${name}.png`) });
const panel = (locator: Locator, name: string): Promise<Buffer> => locator.screenshot({ path: joinPath(OUT, `${name}.png`) });
const evidence = (page: Page): Locator => page.getByTestId("evidence");
const transferPanel = (page: Page): Locator => page.locator("section.fl-transfer");

for (const [label, viewport] of [
  ["desktop", { width: 1280, height: 900 }],
  ["390", { width: 390, height: 844 }],
  ["320", { width: 320, height: 568 }],
] as const) {
  test(`SHOTS-FL-ATT-${label}: form, list, review, file-only transfer, errors, unavailable`, async ({ browser }) => {
    const a = await newProfile(browser, { viewport });
    await loadUntilOfflineReady(a.page);
    await join(a.page, DOC);
    await createDetails(a.page, "Burst water main, Elm Street");
    await addItemUi(a.page, "Isolate the valve");
    await attachInput(a.page).setInputFiles([
      { name: LONG, mimeType: "image/png", buffer: PNG().buffer },
      PDF(),
      NOTES(),
      OVERSIZE(),
      HTML(),
      SPOOFED_PNG(),
    ]);
    await a.page.getByTestId("attach-selected-row").nth(5).waitFor();
    await panel(evidence(a.page), `${label}-01-evidence-form-with-selected-files-and-errors`);
    await btn(a.page, "Remove selected file: huge.pdf").click();
    await btn(a.page, "Remove selected file: page.html").click();
    await btn(a.page, "Remove selected file: fake.png").click();
    await press(a.page, btn(a.page, "Attach selected files"));
    await a.page.getByTestId("evidence-count").waitFor();
    await awaitSaved(a.page);
    await evidence(a.page).scrollIntoViewIfNeeded();
    await panel(evidence(a.page), `${label}-02-evidence-list-with-count`);
    await panel(transferPanel(a.page), `${label}-03-file-only-transfer`);
    await btn(a.page, `Remove attachment: ${LONG}`).click();
    await evidence(a.page).scrollIntoViewIfNeeded();
    await panel(evidence(a.page), `${label}-04-remove-reference-confirm`);
    await btn(a.page, `Keep attachment: ${LONG}`).click();
    const capsule = await exportBytes(a.page);
    const b = await newProfile(browser, { viewport });
    await loadUntilOfflineReady(b.page);
    await join(b.page, DOC);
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
    await evidence(b.page).scrollIntoViewIfNeeded();
    await panel(evidence(b.page), `${label}-08-unavailable-attachment`);
    await attachInput(b.page).setInputFiles([JPG()]);
    await b.page.getByTestId("attach-selected-row").first().waitFor();
    await shot(b.page, `${label}-09-form-after-attach-viewport`);
    await a.context.close();
    await b.context.close();
  });
}
