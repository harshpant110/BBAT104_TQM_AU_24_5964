import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_ROLE_PERMISSIONS } from "@nodedr-restaurant/types";
import { canOpen, firstAllowedHref, landingHref, requiredPermissionFor } from "./route-access.ts";

const routes = [
  { href: "/dashboard", permission: "dashboard.sales.view" },
  { href: "/pos", permission: "orders.create" },
  { href: "/tables", permission: "tables.view" },
  { href: "/menu", permission: "menu.view" },
  { href: "/kds", permission: "kds.manage" },
  { href: "/attendance" },
];

test("dashboard needs dashboard.sales.view, including sub-paths", () => {
  assert.equal(requiredPermissionFor("/dashboard", routes), "dashboard.sales.view");
  assert.equal(requiredPermissionFor("/dashboard/x", routes), "dashboard.sales.view");
  assert.equal(requiredPermissionFor("/dashboardish", routes), undefined);
});

test("default waiter: menu, tables, POS — not the dashboard", () => {
  const held = DEFAULT_ROLE_PERMISSIONS.WAITER;
  assert.equal(canOpen("/menu", held, routes), true);
  assert.equal(canOpen("/tables", held, routes), true);
  assert.equal(canOpen("/pos", held, routes), true);
  assert.equal(canOpen("/dashboard", held, routes), false);
  assert.equal(firstAllowedHref(held, routes), "/pos");
});

// RestroFlow phase 4: the Cashier no longer opens the business dashboard; the
// till summary on Orders shows what they collected.
test("only the default roles with sales access open the dashboard (RestroFlow: Owner and Manager, not Cashier)", () => {
  const allowed = Object.entries(DEFAULT_ROLE_PERMISSIONS)
    .filter(([, perms]) => canOpen("/dashboard", perms, routes))
    .map(([role]) => role)
    .sort();
  assert.deepEqual(allowed, ["ACCOUNTANT", "ADMINISTRATOR", "OWNER", "RESTAURANT_MANAGER"]);
});

test("kitchen staff are sent to the KDS, not the dashboard", () => {
  assert.equal(landingHref(DEFAULT_ROLE_PERMISSIONS.KITCHEN_STAFF, routes), "/kds");
});

test("RestroFlow landing page per role", () => {
  const D = DEFAULT_ROLE_PERMISSIONS;
  assert.equal(landingHref(D.OWNER, routes), "/dashboard");
  assert.equal(landingHref(D.RESTAURANT_MANAGER, routes), "/dashboard");
  assert.equal(landingHref(D.CASHIER, routes), "/pos");
  assert.equal(landingHref(D.WAITER, routes), "/pos");
  assert.equal(landingHref(D.KITCHEN_STAFF, routes), "/kds");
  // An Owner in emergency access still starts on the business dashboard.
  assert.equal(landingHref([...D.OWNER, "orders.create", "orders.view.all"], routes), "/dashboard");
});

test("the Owner cannot open the POS or the kitchen display", () => {
  const D = DEFAULT_ROLE_PERMISSIONS;
  for (const path of ["/pos", "/kds"]) {
    assert.equal(canOpen(path, D.OWNER, routes), false, path);
  }
});

test("a manage permission implies its view permission", () => {
  assert.equal(canOpen("/menu", ["menu.manage"], routes), true);
  assert.equal(canOpen("/tables", ["tables.manage"], routes), true);
  assert.equal(canOpen("/menu", ["tables.manage"], routes), false);
});

// RestroFlow Phase 5: with the workspace in the navigation, everyone lands there.
test("every default staff role lands on its workspace", () => {
  const withHome = [{ href: "/workspace" }, ...routes];
  for (const role of ["OWNER", "RESTAURANT_MANAGER", "CASHIER", "WAITER", "KITCHEN_STAFF"] as const) {
    assert.equal(landingHref(DEFAULT_ROLE_PERMISSIONS[role], withHome), "/workspace", role);
  }
});
