/**
 * E2E-ATT-30 (EV-FIXTURE: real Chromium IndexedDB, not a physical device): the attachment
 * store keeps its bytes across a reload with networking disabled, and a version 1
 * database (the previous build's layout) upgrades to version 2 without losing the
 * session lifecycle.
 */
import { expect, test } from "@playwright/test";
import { loadHarnessOffline, reloadHarnessOffline, uniqueDbName } from "./helpers.js";

test.describe("attachment store (E2E-ATT-30)", () => {
  test("stored bytes survive a reload offline, deduplicate by hash, and report reused", async ({ page, context }) => {
    const dbName = uniqueDbName("att");
    await loadHarnessOffline(page, context);
    const first = await page.evaluate((db: string) => window.__gs.attachmentPut(db, "field notes, offline"), dbName);
    expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(first.added).toEqual([first.sha256]);
    expect(first.reused).toEqual([]);

    await reloadHarnessOffline(page, context);
    const restored = await page.evaluate(
      async ([db, hash]: [string, string]) => ({
        text: await window.__gs.attachmentGetText(db, hash),
        count: await window.__gs.attachmentCount(db),
        again: await window.__gs.attachmentPut(db, "field notes, offline"),
      }),
      [dbName, first.sha256] as [string, string],
    );
    expect(restored.text).toBe("field notes, offline");
    expect(restored.count).toBe(1);
    expect(restored.again.reused).toEqual([first.sha256]);
    expect(restored.again.added).toEqual([]);
  });

  test("an absent hash reads as null and different content is a second record", async ({ page, context }) => {
    const dbName = uniqueDbName("att");
    await loadHarnessOffline(page, context);
    const result = await page.evaluate(async (db: string) => {
      const a = await window.__gs.attachmentPut(db, "one");
      const b = await window.__gs.attachmentPut(db, "two");
      return {
        distinct: a.sha256 !== b.sha256,
        count: await window.__gs.attachmentCount(db),
        missing: await window.__gs.attachmentGetText(db, "f".repeat(64)),
      };
    }, dbName);
    expect(result).toEqual({ distinct: true, count: 2, missing: null });
  });

  test("a version 1 database upgrades to version 2 and the session lifecycle still works", async ({ page, context }) => {
    const dbName = uniqueDbName("att");
    await loadHarnessOffline(page, context);
    const before = await page.evaluate((db: string) => window.__gs.plantVersion1Database(db).then(() => window.__gs.databaseShape(db)), dbName);
    expect(before).toEqual({ version: 1, stores: ["replicas"] });

    const saved = await page.evaluate(async (db: string) => {
      await window.__gs.open("s", { app: "fieldledger", documentId: "doc", replicaId: "r", dbName: db });
      window.__gs.set("s", "status", "open");
      await window.__gs.flush("s");
      await window.__gs.close("s");
      return window.__gs.databaseShape(db);
    }, dbName);
    expect(saved).toEqual({ version: 2, stores: ["attachments", "replicas"] });

    await reloadHarnessOffline(page, context);
    const after = await page.evaluate(async (db: string) => {
      const put = await window.__gs.attachmentPut(db, "after the upgrade");
      const r = (await window.__gs.open("s", { app: "fieldledger", documentId: "doc", replicaId: "r", dbName: db })) as { restored: boolean };
      const status = window.__gs.get("s", "status");
      await window.__gs.close("s");
      return { restored: r.restored, status, added: put.added.length };
    }, dbName);
    expect(after).toEqual({ restored: true, status: "open", added: 1 });
  });

  test("a store and a replica session work side by side and the bytes stay after the session closes", async ({ page, context }) => {
    const dbName = uniqueDbName("att");
    await loadHarnessOffline(page, context);
    const result = await page.evaluate(async (db: string) => {
      await window.__gs.open("s", { app: "fieldledger", documentId: "doc", replicaId: "r", dbName: db });
      const put = await window.__gs.attachmentPut(db, "beside a session");
      window.__gs.set("s", "k", "v");
      await window.__gs.flush("s");
      await window.__gs.close("s");
      return { text: await window.__gs.attachmentGetText(db, put.sha256) };
    }, dbName);
    expect(result.text).toBe("beside a session");
  });
});
