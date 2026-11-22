/**
 * U-ATT-62 (AC-ATT-017-7): `listResults` never returns stale results (no cache,
 * no memoization across calls), and its work is linear in the entries it visits.
 */
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { CollectionImpl, createKit, type CollectionHost, type GetResult } from "../src/index.js";
import { RECORDS_MAP, fieldKey, collectionId } from "../src/keys.js";
import { CollectionImpl as ReferenceCollection } from "./support/reference-collection.js";
import { incidentAdapter, type Incident } from "./fixtures/adapters.js";

const COLLECTION = collectionId(incidentAdapter.schema.app, incidentAdapter.schema.entityType);

function incident(title: string): Incident {
  return { title, severity: "low", reportedAt: 1, resolved: false, notes: null };
}

function entities(results: ReadonlyArray<readonly [string, GetResult<Incident>]>): Array<[string, string]> {
  return results.map(([id, r]) => [id, r.ok ? r.entity.title : r.reason === "invalidRecord" ? "<invalid>" : "<absent>"]);
}

describe("U-ATT-62 listResults is fresh after every kind of change", () => {
  it("list, mutate, list again: put, field edit, delete, recovery", () => {
    const replica = createKit().createReplica("doc-fresh");
    try {
      const c = replica.collection(incidentAdapter);
      expect(c.listResults()).toStrictEqual([]);
      c.put("a", incident("one"));
      c.put("b", incident("two"));
      expect(entities(c.listResults())).toStrictEqual([["a", "one"], ["b", "two"]]);
      c.put("a", incident("one edited"));
      expect(entities(c.listResults())).toStrictEqual([["a", "one edited"], ["b", "two"]]);
      c.put("c", incident("three"));
      expect(entities(c.listResults()).map(([id]) => id).sort()).toStrictEqual(["a", "b", "c"]);
      c.delete("b");
      expect(entities(c.listResults()).map(([id]) => id).sort()).toStrictEqual(["a", "c"]);
      c.delete("a");
      c.delete("c");
      expect(c.listResults()).toStrictEqual([]);
    } finally {
      replica.destroy();
    }
  });

  it("a record that becomes incomplete and is then recovered is reported both times", () => {
    const doc = new Y.Doc();
    const host: CollectionHost = {
      recordsMap: () => doc.getMap<unknown>(RECORDS_MAP),
      transactLocal: (fn) => doc.transact(fn, "local"),
    };
    const c = new CollectionImpl<Incident>(host, incidentAdapter);
    c.put("x", incident("complete"));
    expect(entities(c.listResults())).toStrictEqual([["x", "complete"]]);
    doc.transact(() => doc.getMap<unknown>(RECORDS_MAP).delete(fieldKey(COLLECTION, "x", "notes")), "local");
    expect(entities(c.listResults())).toStrictEqual([["x", "<invalid>"]]);
    c.put("x", incident("recovered"));
    expect(entities(c.listResults())).toStrictEqual([["x", "recovered"]]);
  });

  it("two replicas after a merge each see the merged state, and later changes", () => {
    const kit = createKit();
    const a = kit.createReplica("doc-fresh-merge");
    const b = kit.createReplica("doc-fresh-merge");
    try {
      const ca = a.collection(incidentAdapter);
      const cb = b.collection(incidentAdapter);
      ca.put("only-a", incident("from a"));
      cb.put("only-b", incident("from b"));
      expect(entities(ca.listResults())).toStrictEqual([["only-a", "from a"]]);
      expect(entities(cb.listResults())).toStrictEqual([["only-b", "from b"]]);
      expect(a.applyUpdate(b.exportState())).toEqual({ ok: true });
      expect(b.applyUpdate(a.exportState())).toEqual({ ok: true });
      const merged = ["only-a", "only-b"];
      expect(entities(ca.listResults()).map(([id]) => id).sort()).toStrictEqual(merged);
      expect(entities(cb.listResults()).map(([id]) => id).sort()).toStrictEqual(merged);
      ca.put("only-a", incident("a edited"));
      expect(b.applyUpdate(a.exportState())).toEqual({ ok: true });
      expect(entities(cb.listResults()).find(([id]) => id === "only-a")).toStrictEqual(["only-a", "a edited"]);
      cb.delete("only-b");
      expect(a.applyUpdate(b.exportState())).toEqual({ ok: true });
      expect(entities(ca.listResults()).map(([id]) => id)).toStrictEqual(["only-a"]);
    } finally {
      a.destroy();
      b.destroy();
    }
  });
});

describe("U-ATT-62 entry visits grow linearly (counting spy, not timing)", () => {
  /** Count how many entries the host's records map yields during one listResults call. */
  function visitsFor(n: number, Impl: new (host: CollectionHost, adapter: typeof incidentAdapter) => { listResults(): ReadonlyArray<unknown> }): number {
    const doc = new Y.Doc();
    doc.transact(() => {
      const map = doc.getMap<unknown>(RECORDS_MAP);
      for (let i = 0; i < n; i++) {
        const id = `id-${i}`;
        map.set(fieldKey(COLLECTION, id, "title"), `t${i}`);
        map.set(fieldKey(COLLECTION, id, "severity"), "low");
        map.set(fieldKey(COLLECTION, id, "reportedAt"), i);
        map.set(fieldKey(COLLECTION, id, "resolved"), false);
        map.set(fieldKey(COLLECTION, id, "notes"), null);
      }
    }, "local");
    const real = doc.getMap<unknown>(RECORDS_MAP);
    let visits = 0;
    const count = <A extends unknown[], R>(fn: (...args: A) => IterableIterator<R>) =>
      function (this: unknown, ...args: A): IterableIterator<R> {
        const inner = fn.apply(real, args);
        const wrapped: IterableIterator<R> = {
          [Symbol.iterator]() {
            return wrapped;
          },
          next() {
            const step = inner.next();
            if (!step.done) visits++;
            return step;
          },
        };
        return wrapped;
      };
    const spy = new Proxy(real, {
      get(target, prop) {
        if (prop === "keys") return count(target.keys.bind(target));
        if (prop === "entries") return count(target.entries.bind(target));
        if (prop === "values") return count(target.values.bind(target));
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    const host: CollectionHost = { recordsMap: () => spy, transactLocal: (fn) => doc.transact(fn, "local") };
    const c = new Impl(host, incidentAdapter);
    expect(c.listResults()).toHaveLength(n);
    return visits;
  }

  it("visits per entry stay bounded as the number of ids grows (linear, not quadratic)", () => {
    const sizes = [10, 20, 40, 80];
    const entries = sizes.map((n) => n * 5);
    const perEntry = sizes.map((n, i) => visitsFor(n, CollectionImpl) / (entries[i] as number));
    // Linear: the visits-per-entry ratio does not grow with N. The pre-change
    // class visits about N entries per id, so its ratio grows with N (about 80/2
    // at N = 80); an allowance of 4 visits per entry is far below that.
    for (const ratio of perEntry) {
      expect(ratio).toBeLessThanOrEqual(4);
    }
    expect((perEntry[3] as number) / (perEntry[0] as number)).toBeLessThanOrEqual(1.5);
  });

  it("the spy detects the pre-change quadratic behavior (reference ratio grows with N)", () => {
    const small = visitsFor(10, ReferenceCollection) / 50;
    const large = visitsFor(80, ReferenceCollection) / 400;
    expect(small).toBeGreaterThan(4);
    expect(large / small).toBeGreaterThan(4);
  });
});
