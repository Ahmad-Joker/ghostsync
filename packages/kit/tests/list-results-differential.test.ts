/**
 * U-ATT-60 (AC-ATT-017-6): differential test of the Collection `listResults`
 * against the verbatim pre-change reference (tests/support/reference-collection.ts),
 * both running over the SAME CollectionHost (one Y.Doc) and an equivalent adapter.
 *
 * Bounds: every case uses at most 100 entity ids; no test timeout override.
 */
import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  CollectionImpl,
  type CollectionHost,
  type EntityAdapter,
  type Fields,
  type GetResult,
  type Scalar,
} from "../src/index.js";
import { collectionId, fieldKey, metaKey, RECORDS_MAP, SEP } from "../src/keys.js";
import { reportRun } from "./fc-report.js";
import { incidentAdapter, type Incident } from "./fixtures/adapters.js";
import { CollectionImpl as ReferenceCollection } from "./support/reference-collection.js";

type Tuple<T> = readonly [string, GetResult<T>];
type Log = string[];

const MAX_IDS = 100;
const RAW_ONE = 1;
const RAW_TWO = 2;
const BATCH_SEEDS: ReadonlyArray<number> = [424242, 424243, 424244, 424245];
const RUNS_PER_BATCH = 50;

function hostFor(doc: Y.Doc): CollectionHost {
  return {
    recordsMap: () => doc.getMap<unknown>(RECORDS_MAP),
    transactLocal: (fn) => doc.transact(fn, "local"),
  };
}

function sha(doc: Y.Doc): string {
  return createHash("sha256").update(Y.encodeStateAsUpdate(doc)).digest("hex");
}

function write(doc: Y.Doc, collection: string, id: string, fields: Record<string, Scalar>): void {
  doc.transact(() => {
    const map = doc.getMap<unknown>(RECORDS_MAP);
    for (const [field, value] of Object.entries(fields)) {
      map.set(fieldKey(collection, id, field), value);
    }
  }, "local");
}

function setRaw(doc: Y.Doc, key: string, value: unknown): void {
  doc.transact(() => {
    doc.getMap<unknown>(RECORDS_MAP).set(key, value);
  }, "local");
}

const INCIDENT_COLLECTION = collectionId(incidentAdapter.schema.app, incidentAdapter.schema.entityType);

function incidentFields(i: number): Record<string, Scalar> {
  const severities = ["low", "medium", "high"] as const;
  return {
    title: `incident ${i}`,
    severity: severities[i % 3] as string,
    reportedAt: 1_000 + i,
    resolved: i % 2 === 0,
    notes: i % 5 === 0 ? null : `note ${i}`,
  };
}

/** Wrap an adapter so every adapter call is logged in order. */
function logged<T>(adapter: EntityAdapter<T>, log: Log): EntityAdapter<T> {
  return {
    schema: adapter.schema,
    validate(entity: T): void {
      log.push(`validate:${JSON.stringify(entity)}`);
      adapter.validate(entity);
    },
    toFields: (entity: T): Fields => adapter.toFields(entity),
    fromFields(fields: Fields): T {
      log.push(`fromFields:${JSON.stringify(Object.entries(fields))}`);
      return adapter.fromFields(fields);
    },
  };
}

interface Outcome<T> {
  readonly threw: boolean;
  readonly value: ReadonlyArray<Tuple<T>> | undefined;
  readonly error: unknown;
}

function capture<T>(fn: () => ReadonlyArray<Tuple<T>>): Outcome<T> {
  try {
    return { threw: false, value: fn(), error: undefined };
  } catch (error) {
    return { threw: true, value: undefined, error };
  }
}

function describeError(e: unknown): { ctor: unknown; name: string; message: string; cause: unknown } {
  const err = e as Error & { cause?: unknown };
  const cause = err.cause as (Error | undefined);
  return {
    ctor: err.constructor,
    name: err.name,
    message: err.message,
    cause: cause === undefined ? undefined : { name: cause.name, message: cause.message },
  };
}

function expectSameCause(actual: unknown, expected: unknown): void {
  if (actual === expected) return; // identity (fixed thrown object)
  const a = actual as Error;
  const b = expected as Error;
  expect(a.constructor.name).toBe(b.constructor.name);
  expect(a.name).toBe(b.name);
  expect(a.message).toBe(b.message);
}

/** Run reference and optimized over the same doc and compare everything. */
function compare<T>(
  doc: Y.Doc,
  adapter: EntityAdapter<T>,
): { reference: Outcome<T>; ids: string[]; logLength: number } {
  const host = hostFor(doc);
  const refLog: Log = [];
  const optLog: Log = [];
  const reference = new ReferenceCollection<T>(host, logged(adapter, refLog));
  const optimized = new CollectionImpl<T>(host, logged(adapter, optLog));

  const before = sha(doc);
  const a = capture(() => reference.listResults());
  const afterRef = sha(doc);
  const b = capture(() => optimized.listResults());
  const afterOpt = sha(doc);
  expect(afterRef).toBe(before);
  expect(afterOpt).toBe(before);

  expect(b.threw).toBe(a.threw);
  if (a.threw) {
    const da = describeError(a.error);
    const db = describeError(b.error);
    expect(db.ctor).toBe(da.ctor);
    expect(db.name).toBe(da.name);
    expect(db.message).toBe(da.message);
    expect(db.cause).toStrictEqual(da.cause);
    expect(optLog).toStrictEqual(refLog);
    return { reference: a, ids: [], logLength: refLog.length };
  }
  const ra = a.value as ReadonlyArray<Tuple<T>>;
  const rb = b.value as ReadonlyArray<Tuple<T>>;
  expect(ra.length).toBeLessThanOrEqual(MAX_IDS);
  expect(rb).toStrictEqual(ra);
  expect(rb.map(([id]) => id)).toStrictEqual(ra.map(([id]) => id));
  ra.forEach(([, resultA], index) => {
    const resultB = (rb[index] as Tuple<T>)[1];
    expect(resultB.ok).toBe(resultA.ok);
    if (!resultA.ok && resultA.reason === "invalidRecord") {
      expect(resultB.ok).toBe(false);
      if (resultB.ok || resultB.reason !== "invalidRecord") throw new Error("variant mismatch");
      expect(Object.getPrototypeOf(resultA.fields)).toBeNull();
      expect(Object.getPrototypeOf(resultB.fields)).toBeNull();
      expect(Object.keys(resultB.fields)).toStrictEqual(Object.keys(resultA.fields));
      expect(resultB.id).toBe(resultA.id);
      expectSameCause(resultB.cause, resultA.cause);
    }
  });
  expect(optLog).toStrictEqual(refLog);
  return { reference: a, ids: ra.map(([id]) => id), logLength: refLog.length };
}

function okCount<T>(outcome: Outcome<T>): number {
  return (outcome.value ?? []).filter(([, r]) => r.ok).length;
}

/** Permissive adapter used for odd ids/fields: echoes the stored fields. */
interface Echo {
  readonly [field: string]: Scalar;
}
const echoAdapter: EntityAdapter<Echo> = {
  schema: { app: "echo", schemaVersion: 1, entityType: "thing" },
  validate(entity) {
    if (typeof entity["title"] !== "string") throw new TypeError("echo.title required");
  },
  toFields: (e): Fields => ({ ...e }),
  fromFields: (f): Echo => ({ ...f }),
};
const ECHO_COLLECTION = collectionId(echoAdapter.schema.app, echoAdapter.schema.entityType);

describe("U-ATT-60 listResults differential: reference vs Collection", () => {
  it("normal state: 60 valid incidents", () => {
    const doc = new Y.Doc();
    for (let i = 0; i < 60; i++) write(doc, INCIDENT_COLLECTION, `inc-${i}`, incidentFields(i));
    const { reference, ids } = compare<Incident>(doc, incidentAdapter);
    expect(ids).toHaveLength(60);
    expect(okCount(reference)).toBe(60);
  });

  it("empty collection and empty document", () => {
    const doc = new Y.Doc();
    expect(compare<Incident>(doc, incidentAdapter).ids).toStrictEqual([]);
    new ReferenceCollection<Incident>(hostFor(doc), incidentAdapter).open();
    expect(compare<Incident>(doc, incidentAdapter).ids).toStrictEqual([]);
  });

  it("malformed: invalid values and foreign keys are handled identically", () => {
    const doc = new Y.Doc();
    for (let i = 0; i < 20; i++) write(doc, INCIDENT_COLLECTION, `ok-${i}`, incidentFields(i));
    write(doc, INCIDENT_COLLECTION, "bad-title", { ...incidentFields(1), title: "" });
    write(doc, INCIDENT_COLLECTION, "bad-sev", { ...incidentFields(2), severity: "urgent" });
    write(doc, INCIDENT_COLLECTION, "bad-type", { ...incidentFields(3), resolved: "yes" });
    // Foreign keys that must be ignored: other collection, legacy key, other kind, meta.
    write(doc, collectionId("other", "thing"), "foreign", { title: "x" });
    setRaw(doc, "plain-legacy-key", RAW_ONE);
    setRaw(doc, "\u0001x" + SEP + "something", RAW_TWO);
    setRaw(doc, metaKey(collectionId("other", "thing")), JSON.stringify({ app: "other", schemaVersion: 1, entityType: "thing" }));
    const { reference } = compare<Incident>(doc, incidentAdapter);
    expect(okCount(reference)).toBe(20);
    expect((reference.value ?? []).length).toBe(23);
  });

  it("malformed: an unparsable key inside this collection prefix throws identically", () => {
    const doc = new Y.Doc();
    write(doc, INCIDENT_COLLECTION, "fine", incidentFields(1));
    // Four segments after the kind tag: parseFieldKey throws TypeError.
    setRaw(doc, fieldKey(INCIDENT_COLLECTION, "a", "b") + SEP + "extra", RAW_ONE);
    const { reference } = compare<Incident>(doc, incidentAdapter);
    expect(reference.threw).toBe(true);
  });

  it("malformed: a dangling escape inside this collection prefix throws identically", () => {
    const doc = new Y.Doc();
    write(doc, INCIDENT_COLLECTION, "fine", incidentFields(1));
    setRaw(doc, fieldKey(INCIDENT_COLLECTION, "a", "b") + "\u0000", RAW_ONE);
    const { reference } = compare<Incident>(doc, incidentAdapter);
    expect(reference.threw).toBe(true);
  });

  it("incomplete: records missing fields", () => {
    const doc = new Y.Doc();
    for (let i = 0; i < 12; i++) write(doc, INCIDENT_COLLECTION, `full-${i}`, incidentFields(i));
    write(doc, INCIDENT_COLLECTION, "only-title", { title: "t" });
    write(doc, INCIDENT_COLLECTION, "no-notes", { title: "t", severity: "low", reportedAt: 1, resolved: false });
    write(doc, INCIDENT_COLLECTION, "no-title", { severity: "low", reportedAt: 1, resolved: false, notes: null });
    const { reference } = compare<Incident>(doc, incidentAdapter);
    expect(okCount(reference)).toBe(12);
    expect((reference.value ?? []).length).toBe(15);
  });

  it("recovered: field deleted, then record recovered by put", () => {
    const doc = new Y.Doc();
    const host = hostFor(doc);
    const writer = new ReferenceCollection<Incident>(host, incidentAdapter);
    writer.open();
    for (let i = 0; i < 10; i++) {
      writer.put(`r-${i}`, { title: `t${i}`, severity: "low", reportedAt: i, resolved: false, notes: null });
    }
    doc.transact(() => {
      doc.getMap<unknown>(RECORDS_MAP).delete(fieldKey(INCIDENT_COLLECTION, "r-3", "notes"));
      doc.getMap<unknown>(RECORDS_MAP).delete(fieldKey(INCIDENT_COLLECTION, "r-7", "title"));
    }, "local");
    expect(okCount(compare<Incident>(doc, incidentAdapter).reference)).toBe(8);
    writer.put("r-3", { title: "back", severity: "high", reportedAt: 3, resolved: true, notes: "n" });
    writer.put("r-7", { title: "back", severity: "high", reportedAt: 7, resolved: true, notes: null });
    expect(okCount(compare<Incident>(doc, incidentAdapter).reference)).toBe(10);
  });

  it("remote-merged: two replicas edit concurrently, then merge in both directions", () => {
    const base = new Y.Doc();
    base.clientID = 1;
    for (let i = 0; i < 15; i++) write(base, INCIDENT_COLLECTION, `m-${i}`, incidentFields(i));
    const a = new Y.Doc();
    const b = new Y.Doc();
    a.clientID = 2;
    b.clientID = 3;
    Y.applyUpdate(a, Y.encodeStateAsUpdate(base));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(base));
    a.transact(() => {
      a.getMap<unknown>(RECORDS_MAP).delete(fieldKey(INCIDENT_COLLECTION, "m-1", "severity"));
      a.getMap<unknown>(RECORDS_MAP).set(fieldKey(INCIDENT_COLLECTION, "m-2", "title"), "from a");
    }, "local");
    b.transact(() => {
      b.getMap<unknown>(RECORDS_MAP).set(fieldKey(INCIDENT_COLLECTION, "m-1", "title"), "from b");
      b.getMap<unknown>(RECORDS_MAP).set(fieldKey(INCIDENT_COLLECTION, "m-2", "title"), "from b");
      b.getMap<unknown>(RECORDS_MAP).set(fieldKey(INCIDENT_COLLECTION, "m-new", "title"), "new");
    }, "local");
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b), "remote");
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), "remote");
    const ra = compare<Incident>(a, incidentAdapter);
    const rb = compare<Incident>(b, incidentAdapter);
    expect(rb.ids).toStrictEqual(ra.ids);
    expect(ra.ids).toContain("m-new");
  });

  it("large: 100 entity ids, interleaved updates, deletions and re-creations", () => {
    const doc = new Y.Doc();
    for (let i = 0; i < MAX_IDS; i++) write(doc, INCIDENT_COLLECTION, `id-${(i * 37) % MAX_IDS}`, incidentFields(i));
    for (let i = 0; i < MAX_IDS; i += 7) write(doc, INCIDENT_COLLECTION, `id-${i}`, { title: `edited ${i}` });
    doc.transact(() => {
      for (let i = 0; i < MAX_IDS; i += 11) {
        doc.getMap<unknown>(RECORDS_MAP).delete(fieldKey(INCIDENT_COLLECTION, `id-${i}`, "resolved"));
      }
    }, "local");
    const { ids } = compare<Incident>(doc, incidentAdapter);
    expect(ids).toHaveLength(MAX_IDS);
  });

  it("composite-key edge cases: escaped NUL, SOH and unit-separator, similar prefixes, long ids", () => {
    const doc = new Y.Doc();
    const ids = [
      "",
      "a",
      "ab",
      "a\u0000",
      "a\u0000b",
      "\u0000",
      "\u0000\u0000",
      "\u0001",
      "\u0001f",
      "a\u0001b",
      SEP,
      "a" + SEP,
      "a" + SEP + "b",
      "\u0000" + SEP,
      "x".repeat(4_000),
      "x".repeat(4_000) + "y",
      "x".repeat(3_999),
      "\u00e9\u{1f600}",
    ];
    ids.forEach((id, i) => write(doc, ECHO_COLLECTION, id, { title: `t${i}`, n: i }));
    // Odd field names, including a prototype-looking one and escaped separators.
    write(doc, ECHO_COLLECTION, "odd-fields", {
      title: "odd",
      ["__proto__"]: 1,
      ["f" + SEP + "g"]: 2,
      ["\u0000z"]: 3,
      ["\u0001"]: 4,
    });
    // Collections whose identities differ only by where the separator sits.
    write(doc, collectionId("a", "b" + SEP + "c"), "other-1", { title: "p" });
    write(doc, collectionId("a" + SEP + "b", "c"), "other-2", { title: "q" });
    write(doc, collectionId("echo", "thing2"), "similar", { title: "r" });
    write(doc, collectionId("echo", "thin"), "similar", { title: "s" });
    const result = compare<Echo>(doc, echoAdapter);
    expect(result.ids).toHaveLength(ids.length + 1);
    expect(new Set(result.ids).size).toBe(result.ids.length);
  });

  it("composite-key edge cases for an adapter whose app/entityType contain reserved characters", () => {
    const odd: EntityAdapter<Echo> = {
      ...echoAdapter,
      schema: { app: "a\u0000" + SEP + "\u0001", schemaVersion: 1, entityType: "t" + SEP },
    };
    const doc = new Y.Doc();
    const collection = collectionId(odd.schema.app, odd.schema.entityType);
    for (let i = 0; i < 10; i++) write(doc, collection, `id${i}\u0000`, { title: `t${i}` });
    write(doc, collectionId("a", "t"), "decoy", { title: "decoy" });
    expect(compare<Echo>(doc, odd).ids).toHaveLength(10);
  });

  it("throwing fromFields adapter: fixed thrown object is the same cause by identity", () => {
    const fixed = { code: "FROM_FIELDS_BOOM" };
    const adapter: EntityAdapter<Incident> = {
      ...incidentAdapter,
      fromFields(fields) {
        if (fields["title"] === "boom") throw fixed;
        return incidentAdapter.fromFields(fields);
      },
    };
    const doc = new Y.Doc();
    for (let i = 0; i < 9; i++) write(doc, INCIDENT_COLLECTION, `ok-${i}`, incidentFields(i));
    write(doc, INCIDENT_COLLECTION, "boom-1", { ...incidentFields(1), title: "boom" });
    write(doc, INCIDENT_COLLECTION, "boom-2", { ...incidentFields(2), title: "boom" });
    const { reference } = compare<Incident>(doc, adapter);
    const booms = (reference.value ?? []).filter(([, r]) => !r.ok && r.reason === "invalidRecord" && r.cause === fixed);
    expect(booms).toHaveLength(2);
  });

  it("throwing validate adapter: fixed thrown error is the same cause by identity", () => {
    const fixed = new RangeError("validate boom");
    const adapter: EntityAdapter<Incident> = {
      ...incidentAdapter,
      validate(entity) {
        if (entity.title === "boom") throw fixed;
        incidentAdapter.validate(entity);
      },
    };
    const doc = new Y.Doc();
    for (let i = 0; i < 9; i++) write(doc, INCIDENT_COLLECTION, `ok-${i}`, incidentFields(i));
    write(doc, INCIDENT_COLLECTION, "boom-1", { ...incidentFields(1), title: "boom" });
    const { reference } = compare<Incident>(doc, adapter);
    const booms = (reference.value ?? []).filter(([, r]) => !r.ok && r.reason === "invalidRecord" && r.cause === fixed);
    expect(booms).toHaveLength(1);
  });

  it("throwing adapter that throws a fresh error each call: same name and message", () => {
    const adapter: EntityAdapter<Incident> = {
      ...incidentAdapter,
      fromFields(fields) {
        if (fields["title"] === "boom") throw new SyntaxError(`fresh ${String(fields["reportedAt"])}`);
        return incidentAdapter.fromFields(fields);
      },
    };
    const doc = new Y.Doc();
    write(doc, INCIDENT_COLLECTION, "ok", incidentFields(1));
    write(doc, INCIDENT_COLLECTION, "boom", { ...incidentFields(2), title: "boom" });
    compare<Incident>(doc, adapter);
  });
});

describe("U-ATT-60 schema-meta cases: identical thrown types and messages", () => {
  const identity = incidentAdapter.schema;
  function docWithMeta(meta: { readonly present: boolean; readonly value?: unknown }, withRecords: boolean): Y.Doc {
    const doc = new Y.Doc();
    if (withRecords) {
      for (let i = 0; i < 5; i++) write(doc, INCIDENT_COLLECTION, `s-${i}`, incidentFields(i));
    }
    if (meta.present) setRaw(doc, metaKey(INCIDENT_COLLECTION), meta.value);
    return doc;
  }

  it("meta absent: identical results and no throw", () => {
    const { reference } = compare<Incident>(docWithMeta({ present: false }, true), incidentAdapter);
    expect(reference.threw).toBe(false);
    expect(okCount(reference)).toBe(5);
  });

  it("meta non-string: identical corrupt-meta error", () => {
    const { reference } = compare<Incident>(docWithMeta({ present: true, value: 5 }, true), incidentAdapter);
    expect(reference.threw).toBe(true);
    expect((reference.error as Error).message).toMatch(/\(corrupt meta\)$/);
  });

  it("meta unparseable: identical error and identical cause name and message", () => {
    const { reference } = compare<Incident>(docWithMeta({ present: true, value: "{" }, true), incidentAdapter);
    expect(reference.threw).toBe(true);
    expect((reference.error as Error).message).toMatch(/\(unparseable meta\)$/);
    expect((reference.error as Error).cause).toBeInstanceOf(SyntaxError);
  });

  it("meta null: stored null value and stored string \"null\"", () => {
    const stored = compare<Incident>(docWithMeta({ present: true, value: null }, true), incidentAdapter);
    expect(stored.reference.threw).toBe(true);
    expect((stored.reference.error as Error).message).toMatch(/\(corrupt meta\)$/);
    const text = compare<Incident>(docWithMeta({ present: true, value: "null" }, true), incidentAdapter);
    expect(text.reference.threw).toBe(true);
    expect((text.reference.error as Error).message).toMatch(/\(corrupt meta\)$/);
    expect((text.reference.error as Error).cause).toBeInstanceOf(TypeError);
  });

  it("wrong schemaVersion: identical mismatch error", () => {
    const wrong = JSON.stringify({ ...identity, schemaVersion: identity.schemaVersion + 1 });
    const { reference } = compare<Incident>(docWithMeta({ present: true, value: wrong }, true), incidentAdapter);
    expect(reference.threw).toBe(true);
    expect((reference.error as Error).message).toContain("!= adapter");
  });

  it("empty collection with incompatible meta: still throws identically", () => {
    const wrong = JSON.stringify({ ...identity, schemaVersion: 99 });
    const { reference } = compare<Incident>(docWithMeta({ present: true, value: wrong }, false), incidentAdapter);
    expect(reference.threw).toBe(true);
    const nonString = compare<Incident>(docWithMeta({ present: true, value: 7 }, false), incidentAdapter);
    expect(nonString.reference.threw).toBe(true);
  });

  it("compatible meta recorded by open(): identical results and no throw", () => {
    const doc = docWithMeta({ present: false }, true);
    new ReferenceCollection<Incident>(hostFor(doc), incidentAdapter).open();
    const { reference } = compare<Incident>(doc, incidentAdapter);
    expect(reference.threw).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Property tests: four separately named 50-case batches per property, fixed seeds,
// default timeouts.
// ---------------------------------------------------------------------------

const idArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom("", "a", "ab", "a\u0000", "a\u0000b", "\u0001", SEP, "a" + SEP, "\u0000\u0000", "b"),
  fc.string({ maxLength: 4 }),
);
const fieldArb: fc.Arbitrary<string> = fc.constantFrom(
  "title",
  "severity",
  "extra",
  "x" + SEP + "y",
  "\u0000z",
  "__proto__",
  "n",
);
const scalarArb: fc.Arbitrary<Scalar> = fc.oneof(
  fc.string({ maxLength: 4 }),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.boolean(),
  fc.constant(null),
);

type Op =
  | { readonly kind: "set"; readonly id: string; readonly field: string; readonly value: Scalar }
  | { readonly kind: "unset"; readonly id: string; readonly field: string };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant("set" as const), id: idArb, field: fieldArb, value: scalarArb }),
  fc.record({ kind: fc.constant("set" as const), id: idArb, field: fc.constant("title"), value: fc.string({ maxLength: 3 }) }),
  fc.record({ kind: fc.constant("unset" as const), id: idArb, field: fieldArb }),
);

function applyOp(doc: Y.Doc, op: Op): void {
  doc.transact(() => {
    const map = doc.getMap<unknown>(RECORDS_MAP);
    const key = fieldKey(ECHO_COLLECTION, op.id, op.field);
    if (op.kind === "set") map.set(key, op.value);
    else map.delete(key);
  }, "local");
}

function registerBatches<T>(label: string, makeProperty: () => fc.IProperty<T>): void {
  BATCH_SEEDS.forEach((seed, index) => {
    it(`${label} [batch ${index + 1}/${BATCH_SEEDS.length}, seed ${seed}, ${RUNS_PER_BATCH} runs]`, () => {
      const result = fc.check(makeProperty(), { numRuns: RUNS_PER_BATCH, seed });
      reportRun(`U-ATT-60 ${label} batch ${index + 1}/${BATCH_SEEDS.length}`, result, expect.fail);
      expect(result.numRuns).toBe(RUNS_PER_BATCH);
      expect(result.numSkips).toBe(0);
    });
  });
}

describe("U-ATT-60 property: random record states give identical results", () => {
  registerBatches("P-ATT-60a random raw states", () =>
    fc.property(fc.array(opArb, { minLength: 0, maxLength: 40 }), (ops) => {
      const doc = new Y.Doc();
      for (const op of ops) applyOp(doc, op);
      compare<Echo>(doc, echoAdapter);
    }),
  );
});

describe("U-ATT-60 property: results stay identical after every mutation", () => {
  registerBatches("P-ATT-60b interleaved mutate and list", () =>
    fc.property(fc.array(opArb, { minLength: 1, maxLength: 14 }), (ops) => {
      const doc = new Y.Doc();
      for (const op of ops) {
        applyOp(doc, op);
        compare<Echo>(doc, echoAdapter);
      }
    }),
  );
});
