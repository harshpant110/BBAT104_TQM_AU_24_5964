import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { restoreOfflineCache } from "./offline-cache.ts";

test("a copy restored after a reload is shown, but refetched even when it is seconds old", () => {
  const key = ["menu", "categories", "b1"];
  const store = new Map([["orderrestro.cache.v1", JSON.stringify([{ k: key, d: ["old order"], t: Date.now() }])]]);
  Object.assign(globalThis, {
    window: { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => store.delete(k) } },
  });
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000 } } });
  restoreOfflineCache(qc);
  assert.deepEqual(qc.getQueryData(key), ["old order"]);
  assert.equal(qc.getQueryCache().find({ queryKey: key })!.isStaleByTime(10_000), true);
});
