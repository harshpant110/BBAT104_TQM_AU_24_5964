import assert from "node:assert/strict";
import { test } from "node:test";
import { REALTIME_EVENTS, realtimeInvalidations } from "./realtime-keys.ts";

const keys = (event: string) => realtimeInvalidations(event, "b1").map((k) => k.join("/"));

test("order and table pushes refresh the per-table open bill cache", () => {
  for (const e of ["order.created", "order.updated", "order.deleted", "table.updated"]) {
    assert.ok(keys(e).includes("orders"), `${e} must refresh orders`);
  }
  assert.ok(keys("order.updated").includes("floors/b1"));
});

test("order pushes refresh the kitchen screen (incoming orders, cancelled/declined tickets)", () => {
  for (const e of ["order.created", "order.updated"]) {
    assert.ok(keys(e).includes("kds"), `${e} must refresh the kitchen screen`);
  }
});

test("kitchen pushes refresh the kitchen screen", () => {
  assert.ok(keys("kot.updated").includes("kds"));
  assert.ok(keys("kot.reprinted").includes("kds"));
});

test("a staff menu pause, early return or new category order refreshes the affected branch's menu queries", () => {
  assert.ok(REALTIME_EVENTS.includes("menu.updated"));
  assert.deepEqual(keys("menu.updated"), ["menu/items/b1", "menu/categories/b1", "menu/kitchen", "inventory/dish-recipes/b1"]);
});

test("approval and inventory events refresh the relevant role caches", () => {
  assert.ok(REALTIME_EVENTS.includes("approval.requested"));
  assert.ok(REALTIME_EVENTS.includes("approval.decided"));
  assert.ok(REALTIME_EVENTS.includes("inventory.updated"));
  assert.ok(keys("approval.requested").includes("approval-requests"));
  assert.ok(keys("approval.decided").includes("orders"));
  assert.ok(keys("inventory.updated").includes("inventory"));
  assert.ok(keys("kot.updated").includes("inventory"));
  assert.ok(keys("order.updated").includes("reports"));
  assert.ok(keys("order.updated").includes("inventory"));
});

test("every subscribed event maps to at least one cache", () => {
  for (const e of REALTIME_EVENTS) assert.ok(keys(e).length > 0, e);
  assert.deepEqual(keys("something.else"), []);
});
