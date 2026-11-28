/**
 * U-ATT-30: the attachment byte store on fake-indexeddb (FAST FEEDBACK, not acceptance
 * evidence; the Chromium harness covers real IndexedDB).
 */
import { afterEach, describe, expect, it } from "vitest";
import { isPersistenceError } from "../src/errors.js";
import { openAttachmentStore } from "../src/attachment-store.js";
import { uniqueDbName } from "./support/fake-reset.js";
import { armReadwriteAbort, hashOf, installLocks, itemOf, rawGet, rawPut, spyTransactions } from "./support/attachment-support.js";

const restores: Array<() => void> = [];
afterEach(() => {
  while (restores.length > 0) restores.pop()?.();
});

describe("put, get, has (AC-ATT-005-1, 005-3, 005-4)", () => {
  it("stores bytes under their SHA-256 and reads them back", async () => {
    const dbName = uniqueDbName("att");
    const store = await openAttachmentStore({ dbName });
    const item = itemOf("hello attachments");
    expect(await store.putMany([item])).toEqual({ added: [item.sha256], reused: [] });
    expect(await store.get(item.sha256)).toEqual(item.bytes);
    expect(await store.has(item.sha256)).toBe(true);
    expect((await store.hasMany([item.sha256, "f".repeat(64)])).size).toBe(1);
    expect(await store.count()).toBe(1);
    const raw = (await rawGet(dbName, "attachments", item.sha256)) as { sha256: string; size: number; bytes: Uint8Array; storedAt: number };
    expect(raw.sha256).toBe(item.sha256);
    expect(raw.size).toBe(item.bytes.length);
    expect(typeof raw.storedAt).toBe("number");
    store.close();
  });

  it("identical content added twice leaves one record and reports reused", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const item = itemOf("same bytes");
    await store.putMany([item]);
    expect(await store.putMany([item])).toEqual({ added: [], reused: [item.sha256] });
    expect(await store.count()).toBe(1);
    store.close();
  });

  it("the same key twice in one batch is stored once", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const item = itemOf("dup in batch");
    expect(await store.putMany([item, item])).toEqual({ added: [item.sha256], reused: [] });
    expect(await store.count()).toBe(1);
    store.close();
  });

  it("an empty batch is a no-op and opens no transaction", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const spy = spyTransactions();
    restores.push(spy.restore);
    expect(await store.putMany([])).toEqual({ added: [], reused: [] });
    expect(spy.modes).toEqual([]);
    store.close();
  });

  it("get is undefined for an absent key, a malformed key, and a record whose stored size differs from its byte length", async () => {
    const dbName = uniqueDbName("att");
    const store = await openAttachmentStore({ dbName });
    expect(await store.get("a".repeat(64))).toBeUndefined();
    expect(await store.get("not-a-hash")).toBeUndefined();
    const item = itemOf("size lie");
    await rawPut(dbName, "attachments", { sha256: item.sha256, size: item.bytes.length + 1, bytes: item.bytes, storedAt: 1 });
    expect(await store.get(item.sha256)).toBeUndefined();
    expect(await store.has(item.sha256)).toBe(true); // existence only
    store.close();
  });

  it("bytes survive closing and reopening the store", async () => {
    const dbName = uniqueDbName("att");
    const first = await openAttachmentStore({ dbName });
    const item = itemOf("persisted");
    await first.putMany([item]);
    first.close();
    const second = await openAttachmentStore({ dbName });
    expect(await second.get(item.sha256)).toEqual(item.bytes);
    second.close();
  });

  it("two database names are isolated", async () => {
    const a = await openAttachmentStore({ dbName: uniqueDbName("att-a") });
    const b = await openAttachmentStore({ dbName: uniqueDbName("att-b") });
    const item = itemOf("only in a");
    await a.putMany([item]);
    expect(await b.has(item.sha256)).toBe(false);
    a.close();
    b.close();
  });

  it("stores an own copy of a view (never the whole backing buffer)", async () => {
    const dbName = uniqueDbName("att");
    const store = await openAttachmentStore({ dbName });
    const payload = new TextEncoder().encode("view payload");
    const backing = new Uint8Array(1000);
    backing.set(payload, 100);
    const view = backing.subarray(100, 100 + payload.length);
    await store.putMany([{ sha256: hashOf(view), bytes: view }]);
    const raw = (await rawGet(dbName, "attachments", hashOf(view))) as { bytes: Uint8Array };
    expect(raw.bytes.buffer.byteLength).toBe(payload.length);
    store.close();
  });

  it("rejects operations after close with ClosedError", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    store.close();
    await expect(store.get("a".repeat(64))).rejects.toSatisfy((e) => isPersistenceError(e, "ClosedError"));
  });

  it("requires a database name", async () => {
    await expect(openAttachmentStore({ dbName: "" })).rejects.toBeInstanceOf(TypeError);
  });
});

describe("verification before the transaction (AC-ATT-005-3)", () => {
  it("rejects bytes that do not match their key before opening any transaction", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const spy = spyTransactions();
    restores.push(spy.restore);
    const item = itemOf("honest");
    await expect(store.putMany([{ sha256: "0".repeat(64), bytes: item.bytes }])).rejects.toSatisfy((e) => isPersistenceError(e, "InvalidRecordError"));
    expect(spy.modes).toEqual([]);
    store.close();
  });

  it("rejects a malformed key, empty bytes and bytes over the cap before any transaction", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att"), maxBytes: 16 });
    const spy = spyTransactions();
    restores.push(spy.restore);
    const ok = itemOf("fine");
    await expect(store.putMany([{ sha256: "XYZ", bytes: ok.bytes }])).rejects.toSatisfy((e) => isPersistenceError(e, "InvalidRecordError"));
    await expect(store.putMany([{ sha256: hashOf(new Uint8Array(0)), bytes: new Uint8Array(0) }])).rejects.toSatisfy((e) => isPersistenceError(e, "InvalidRecordError"));
    const big = itemOf("x".repeat(17));
    await expect(store.putMany([big])).rejects.toSatisfy((e) => isPersistenceError(e, "InvalidRecordError"));
    expect(spy.modes).toEqual([]);
    store.close();
  });

  it("exactly the cap is accepted", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att"), maxBytes: 16 });
    const item = itemOf("x".repeat(16));
    expect((await store.putMany([item])).added).toEqual([item.sha256]);
    store.close();
  });

  it("a batch with one bad item stores none of it", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const good = itemOf("good");
    await expect(store.putMany([good, { sha256: "0".repeat(64), bytes: good.bytes }])).rejects.toBeDefined();
    expect(await store.count()).toBe(0);
    store.close();
  });
});

describe("three phases (AC-ATT-005-3)", () => {
  it("a new batch is one readonly transaction, hashing with no transaction open, then one readwrite transaction", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const spy = spyTransactions();
    restores.push(spy.restore);
    await store.putMany([itemOf("phase one"), itemOf("phase two")]);
    expect(spy.modes).toEqual(["readonly", "readwrite"]);
    expect(spy.openAtDigest.every((open) => open === 0)).toBe(true);
    store.close();
  });

  it("a batch of valid existing records writes nothing and hashes the stored bytes outside any transaction", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const item = itemOf("already here");
    await store.putMany([item]);
    const spy = spyTransactions();
    restores.push(spy.restore);
    expect(await store.putMany([item])).toEqual({ added: [], reused: [item.sha256] });
    expect(spy.modes).toEqual(["readonly"]);
    expect(spy.openAtDigest.length).toBeGreaterThanOrEqual(2); // verify the input, verify the stored bytes
    expect(spy.openAtDigest.every((open) => open === 0)).toBe(true);
    store.close();
  });

  it("a stored record of the right size and wrong content is replaced and reported added", async () => {
    const dbName = uniqueDbName("att");
    const store = await openAttachmentStore({ dbName });
    const item = itemOf("0123456789");
    const wrong = new TextEncoder().encode("9876543210");
    await rawPut(dbName, "attachments", { sha256: item.sha256, size: wrong.length, bytes: wrong, storedAt: 1 });
    expect(await store.get(item.sha256)).toEqual(wrong); // looks fine to size checks
    expect(await store.putMany([item])).toEqual({ added: [item.sha256], reused: [] });
    expect(await store.get(item.sha256)).toEqual(item.bytes);
    store.close();
  });

  it("phase (c) aborting stores none of the batch and leaves a corrupt record exactly as it was", async () => {
    const dbName = uniqueDbName("att");
    const store = await openAttachmentStore({ dbName });
    const item = itemOf("0123456789");
    const other = itemOf("another one");
    const wrong = new TextEncoder().encode("9876543210");
    await rawPut(dbName, "attachments", { sha256: item.sha256, size: wrong.length, bytes: wrong, storedAt: 1 });
    const abort = armReadwriteAbort("AbortError");
    restores.push(abort.restore);
    await expect(store.putMany([item, other])).rejects.toSatisfy((e) => isPersistenceError(e, "TransactionAbortError"));
    abort.restore();
    expect(await store.get(item.sha256)).toEqual(wrong);
    expect(await store.has(other.sha256)).toBe(false);
    store.close();
  });

  it("a quota failure maps to QuotaExceededError and stores nothing", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const item = itemOf("too big for the disk");
    const abort = armReadwriteAbort("QuotaExceededError");
    restores.push(abort.restore);
    await expect(store.putMany([item])).rejects.toSatisfy((e) => isPersistenceError(e, "QuotaExceededError"));
    abort.restore();
    expect(await store.has(item.sha256)).toBe(false);
    store.close();
  });
});

describe("delete is for rollback only (AC-ATT-005-6)", () => {
  it("deletes exactly the keys given", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const a = itemOf("a");
    const b = itemOf("b");
    await store.putMany([a, b]);
    await store.delete([a.sha256, "f".repeat(64), "bad-key"]);
    expect(await store.has(a.sha256)).toBe(false);
    expect(await store.has(b.sha256)).toBe(true);
    await store.delete([]);
    store.close();
  });
});

describe("connection lifecycle (AC-ATT-005-8)", () => {
  it("reopens after a versionchange closed the connection", async () => {
    const opened: IDBDatabase[] = [];
    const realOpen = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function patched(this: IDBFactory, ...args: Parameters<IDBFactory["open"]>): IDBOpenDBRequest {
      const request = realOpen.apply(this, args);
      request.addEventListener("success", () => opened.push(request.result));
      return request;
    } as IDBFactory["open"];
    restores.push(() => {
      IDBFactory.prototype.open = realOpen;
    });
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const item = itemOf("survives a versionchange");
    await store.putMany([item]);
    const live = opened[opened.length - 1]!;
    // Another tab upgrades: the handler closes the connection.
    (live.onversionchange as (event: Event) => void)(new Event("versionchange"));
    expect(await store.get(item.sha256)).toEqual(item.bytes);
    expect((await store.putMany([itemOf("after reopen")])).added).toHaveLength(1);
    expect(opened.length).toBeGreaterThanOrEqual(2);
    store.close();
  });

  it("reopens the connection and tries once more when a transaction cannot be created (InvalidStateError)", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const spy = spyTransactions();
    restores.push(spy.restore);
    spy.throwInvalidState(1);
    const item = itemOf("retry once");
    expect((await store.putMany([item])).added).toEqual([item.sha256]);
    store.close();
  });

  it("a second InvalidStateError surfaces as DatabaseOpenError", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const spy = spyTransactions();
    restores.push(spy.restore);
    spy.throwInvalidState(2);
    await expect(store.get("a".repeat(64))).rejects.toSatisfy((e) => isPersistenceError(e, "DatabaseOpenError"));
    store.close();
  });
});

describe("both lock modes (AC-ATT-005-7)", () => {
  it("works with Web Locks", async () => {
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const item = itemOf("with locks");
    expect((await store.putMany([item])).added).toEqual([item.sha256]);
    store.close();
  });

  it("works with the in-process mutex when navigator.locks is absent", async () => {
    restores.push(installLocks(undefined));
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const item = itemOf("without locks");
    expect((await store.putMany([item])).added).toEqual([item.sha256]);
    store.close();
  });

  it("two interleaved putMany calls both complete and keep the bytes", async () => {
    restores.push(installLocks(undefined));
    const store = await openAttachmentStore({ dbName: uniqueDbName("att") });
    const shared = itemOf("shared by both calls");
    const [a, b] = await Promise.all([store.putMany([shared, itemOf("a only")]), store.putMany([shared, itemOf("b only")])]);
    expect([...a.added, ...b.added].filter((h) => h === shared.sha256)).toHaveLength(1);
    expect(await store.get(shared.sha256)).toEqual(shared.bytes);
    expect(await store.count()).toBe(3);
    store.close();
  });
});
