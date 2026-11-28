/**
 * Helpers for the FieldLedger evidence specs. Fixture files are built in code from @ghostsync/attachments/testing
 * (nothing binary is committed) and handed to the real file input with setInputFiles.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import {
  bytesOfSize,
  docxBytes,
  htmlBytes,
  jpegBytes,
  pdfBytes,
  pngBytes,
  svgBytes,
  textBytes,
} from "@ghostsync/attachments/testing";
import { addItemUi, awaitSaved, createDetails } from "./helpers.js";

export interface Fixture {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

const fixture = (name: string, mimeType: string, bytes: Uint8Array): Fixture => ({ name, mimeType, buffer: Buffer.from(bytes) });

export const PDF = (): Fixture => fixture("report.pdf", "application/pdf", pdfBytes());
export const PNG = (): Fixture => fixture("photo.png", "image/png", pngBytes());
export const JPG = (): Fixture => fixture("scan.jpg", "image/jpeg", jpegBytes());
export const NOTES = (): Fixture => fixture("notes.txt", "text/plain", textBytes("Pump 3 pressure log\n"));
export const TINY = (): Fixture => fixture("tiny.txt", "text/plain", textBytes("x"));
export const DOCX = (): Fixture => fixture("plan.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", docxBytes());
export const HTML = (): Fixture => fixture("page.html", "text/html", htmlBytes());
export const SVG = (): Fixture => fixture("logo.svg", "image/svg+xml", svgBytes());
export const SPOOFED_PNG = (): Fixture => fixture("fake.png", "image/png", pdfBytes());
export const OVERSIZE = (): Fixture => fixture("huge.pdf", "application/pdf", bytesOfSize(7_549_747));
export const EXE_NAMED = (): Fixture => fixture("setup.exe", "application/x-msdownload", bytesOfSize(64));

export const sha256 = (buffer: Buffer): string => createHash("sha256").update(buffer).digest("hex");

export const attachInput = (page: Page): Locator => page.getByTestId("attach-input");
export const importInput = (page: Page): Locator => page.getByTestId("import-input");
export const reviewPanel = (page: Page): Locator => page.getByTestId("attachment-review");
export const importResult = (page: Page): Locator => page.getByTestId("import-result");
export const btn = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });

/** Focus a control, assert the 3px focus outline, then press a key on it (keyboard activation). */
export async function press(page: Page, locator: Locator, key = "Enter"): Promise<void> {
  await locator.focus();
  await expect(locator).toBeFocused();
  expect(await locator.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("3px");
  await page.keyboard.press(key);
}

/** Select files in the Evidence picker (does not attach them). */
export async function chooseFiles(page: Page, ...files: Fixture[]): Promise<void> {
  await attachInput(page).setInputFiles(files);
  await expect(page.getByTestId("attach-selected").getByTestId("attach-selected-row")).toHaveCount(files.length);
}

/** Choose files and press "Attach selected files" with the keyboard. */
export async function attachEvidence(page: Page, ...files: Fixture[]): Promise<void> {
  await chooseFiles(page, ...files);
  await press(page, btn(page, "Attach selected files"));
  await expect(page.getByTestId("evidence-count")).toHaveText(files.length === 1 ? "1 attachment" : `${files.length} attachments`);
}

/** An incident with details, one checklist item and the given evidence files, saved. */
export async function incidentWithEvidence(page: Page, title: string, files: Fixture[], item = "Isolate the valve"): Promise<void> {
  await createDetails(page, title);
  await addItemUi(page, item);
  if (files.length > 0) await attachEvidence(page, ...files);
  await awaitSaved(page);
}

/** Click Export and read the downloaded .gscap. */
export async function exportBytes(page: Page): Promise<Buffer> {
  const [download] = await Promise.all([page.waitForEvent("download"), btn(page, "Export capsule (.gscap)").click()]);
  return readFileSync(await download.path());
}

/** Choose a capsule in the import control. */
export async function chooseCapsule(page: Page, buffer: Buffer, name = "peer.gscap"): Promise<void> {
  await importInput(page).setInputFiles({ name, mimeType: "application/octet-stream", buffer });
}

/** Click Download on an attachment and return what the browser saved. */
export async function downloadAttachment(page: Page, name: string, viaKeyboard = false): Promise<{ suggested: string; bytes: Buffer }> {
  const button = btn(page, `Download attachment: ${name}`);
  const [download] = await Promise.all([page.waitForEvent("download"), viaKeyboard ? press(page, button) : button.click()]);
  return { suggested: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
}

/** Hashes of the files stored on this device (the attachments object store). */
export function storedHashes(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("fieldledger");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("attachments")) {
            db.close();
            resolve([]);
            return;
          }
          const req = db.transaction("attachments", "readonly").objectStore("attachments").getAllKeys();
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            db.close();
            resolve((req.result as IDBValidKey[]).map(String).sort());
          };
        };
      }),
  );
}

/** Test-side removal of stored files, to simulate a reference whose content never arrived. */
export function deleteStoredHash(page: Page, hash: string): Promise<void> {
  return page.evaluate(
    (h) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("fieldledger");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("attachments", "readwrite");
          tx.objectStore("attachments").delete(h);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    hash,
  );
}

export async function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
}

export async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await locator.boundingBox();
  if (b === null) throw new Error("element has no box");
  return b;
}
/** Test-side tampering: flip one byte of the stored file, keeping the size, key and every other field. */
export function corruptStoredBytes(page: Page, hash: string): Promise<void> {
  return page.evaluate(
    (h) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("fieldledger");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("attachments", "readwrite");
          const store = tx.objectStore("attachments");
          const get = store.get(h);
          get.onsuccess = () => {
            const rec = get.result as { bytes: ArrayBuffer | Uint8Array };
            const copy = new Uint8Array(rec.bytes instanceof ArrayBuffer ? rec.bytes.slice(0) : rec.bytes.slice());
            copy[copy.length - 1] = (copy[copy.length - 1] as number) ^ 0xff;
            store.put({ ...rec, bytes: rec.bytes instanceof ArrayBuffer ? copy.buffer : copy });
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    hash,
  );
}
/** A text fixture of exactly ytes bytes (valid UTF-8, no NUL), distinct per ill letter. */
export const bigText = (name: string, bytes: number, fill: string): Fixture => fixture(name, "text/plain", new Uint8Array(Buffer.alloc(bytes, fill)));
