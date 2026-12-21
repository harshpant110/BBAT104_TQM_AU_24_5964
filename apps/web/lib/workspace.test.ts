import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_ROLE_PERMISSIONS, EMERGENCY_ELIGIBLE_PERMISSIONS } from "@nodedr-restaurant/types";
import { chooseWorkspace } from "./workspace.ts";

test("each default staff role gets its own workspace", () => {
  assert.equal(chooseWorkspace(DEFAULT_ROLE_PERMISSIONS.OWNER), "owner");
  assert.equal(chooseWorkspace(DEFAULT_ROLE_PERMISSIONS.RESTAURANT_MANAGER), "manager");
  assert.equal(chooseWorkspace(DEFAULT_ROLE_PERMISSIONS.CASHIER), "cashier");
  assert.equal(chooseWorkspace(DEFAULT_ROLE_PERMISSIONS.WAITER), "waiter");
  assert.equal(chooseWorkspace(DEFAULT_ROLE_PERMISSIONS.KITCHEN_STAFF), "kitchen");
  assert.equal(chooseWorkspace(DEFAULT_ROLE_PERMISSIONS.CHEF), "kitchen");
});

test("an Owner on emergency access keeps the Owner workspace", () => {
  const held = [...DEFAULT_ROLE_PERMISSIONS.OWNER, ...EMERGENCY_ELIGIBLE_PERMISSIONS];
  assert.equal(chooseWorkspace(held), "owner");
});

test("decided by permissions, not by role names", () => {
  assert.equal(chooseWorkspace(["kds.manage", "orders.accept"]), "kitchen");
  assert.equal(chooseWorkspace(["orders.create", "kds.manage"]), "waiter");
  assert.equal(chooseWorkspace(["orders.create", "payments.collect"]), "cashier");
  assert.equal(chooseWorkspace(["reports.access", "payments.collect"]), "manager");
  assert.equal(chooseWorkspace([]), "basic");
  assert.equal(chooseWorkspace(["menu.view"]), "basic");
});
