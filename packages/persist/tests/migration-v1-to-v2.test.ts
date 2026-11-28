/**
 * U-ATT-31: database version 1 -> 2 (AC-ATT-005-1, 005-2, 005-8). Fast feedback on
 * fake-indexeddb; the Chromium harness repeats the upgrade on real IndexedDB.
 */
import { describe, expect, it } from "vitest";
import { isPersistenceError } from "../src/errors.js";
import { DB_VERSION, openDatabase } from "../src/idb.js";
import { openAttachmentStore } from "../src/attachment-store.js";
import { openReplica } from "../src/session.js";
import { buildRecord, sha256Hex, type RecordIdentity, type StoredRecord } from "../src/record.js";
import { storageKey } from "../src/identity.js";
import { uniqueDbName } from "./support/fake-reset.js";
import { createVersion1Database, itemOf, rawGet, rawOpen } from "./support/attachment-support.js";

async function version1Record(app: string, documentId: string, replicaId: string): Promise<StoredRecord> {
  const key = storageKey(app, documentId, replicaId);
  const identity: RecordIdentity = { storageKey: key, app, documentId, replicaId };
  const bytes = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1]);
  return buildRecord(identity, bytes, 3, await sha256Hex(bytes));
}

describe("version 1 to 2 migration", () => {
  it("DB_VERSION is 2", () => {
    expect(DB_VERSION).toBe(2);
  });

  it("opening a version 1 database creates the attachments store and keeps every replica record byte-identical", async () => {
    const dbName = uniqueDbName("mig");
    const record = await version1Record("patchboard", "board-1", "r1");
    await createVersion1Database(dbName, [record as unknown as Record<string, unknown>]);
    const before = await rawOpen(dbName);
    expect(before.version).toBe(1);
    expect(Array.from(before.objectStoreNames)).toEqual(["replicas"]);
    before.close();

    const store = await openAttachmentStore({ dbName });
    const after = await rawOpen(dbName);
    expect(after.version).toBe(2);
    expect(Array.from(after.objectStoreNames).sort()).toEqual(["attachments", "replicas"]);
    after.close();
    const restored = (await rawGet(dbName, "replicas", record.storageKey)) as StoredRecord;
    expect(restored).toEqual(record);
    expect(Array.from(restored.bytes)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1]);
    store.close();
  });

  it("a version 1 database that is first opened by a replica session upgrades and the session lifecycle works", async () => {
    const dbName = uniqueDbName("mig");
    await createVersion1Database(dbName);
    const session = await openReplica({ app: "patchboard", documentId: "board-1", replicaId: "r1", dbName });
    session.set("x", 7);
    await session.flush();
    await session.close();
    const reopened = await openReplica({ app: "patchboard", documentId: "board-1", replicaId: "r1", dbName });
    expect(reopened.get("x")).toBe(7);
    await reopened.close();
    const db = await rawOpen(dbName);
    expect(db.version).toBe(2);
    expect(db.objectStoreNames.contains("attachments")).toBe(true);
    db.close();
  });

  it("a session and an attachment store work side by side on the same database", async () => {
    const dbName = uniqueDbName("mig");
    await createVersion1Database(dbName);
    const session = await openReplica({ app: "patchboard", documentId: "board-1", replicaId: "r1", dbName });
    const store = await openAttachmentStore({ dbName });
    const item = itemOf("beside a session");
    session.set("title", "board");
    await Promise.all([store.putMany([item]), session.flush()]);
    expect(await store.get(item.sha256)).toEqual(item.bytes);
    await session.close();
    store.close();
    const again = await openReplica({ app: "patchboard", documentId: "board-1", replicaId: "r1", dbName });
    expect(again.get("title")).toBe("board");
    await again.close();
  });

  it("a fresh database is created at version 2 with both stores", async () => {
    const dbName = uniqueDbName("mig");
    const conn = await openDatabase(dbName);
    expect(conn.db.version).toBe(2);
    expect(Array.from(conn.db.objectStoreNames).sort()).toEqual(["attachments", "replicas"]);
    conn.close();
  });

  it("re-opening an already upgraded database does not touch stored attachments", async () => {
    const dbName = uniqueDbName("mig");
    const first = await openAttachmentStore({ dbName });
    const item = itemOf("kept across opens");
    await first.putMany([item]);
    first.close();
    const second = await openDatabase(dbName);
    second.close();
    const third = await openAttachmentStore({ dbName });
    expect(await third.get(item.sha256)).toEqual(item.bytes);
    third.close();
  });
});

describe("a database written by a newer build (AC-ATT-005-8)", () => {
  it("openDatabase maps a database at version 3 to VersionMismatchError, not DatabaseOpenError", async () => {
    const dbName = uniqueDbName("mig");
    const future = await rawOpen(dbName, 3, (db) => {
      db.createObjectStore("replicas", { keyPath: "storageKey" });
    });
    future.close();
    await expect(openDatabase(dbName)).rejects.toSatisfy((e) => isPersistenceError(e, "VersionMismatchError"));
    await expect(openAttachmentStore({ dbName })).rejects.toSatisfy((e) => isPersistenceError(e, "VersionMismatchError"));
  });

  it("a version 1 build (indexedDB.open(name, 1)) cannot open a version 2 database: the documented downgrade", async () => {
    const dbName = uniqueDbName("mig");
    const store = await openAttachmentStore({ dbName });
    store.close();
    await expect(rawOpen(dbName, 1)).rejects.toMatchObject({ name: "VersionError" });
  });
});
