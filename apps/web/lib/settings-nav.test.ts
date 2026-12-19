import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_ROLE_PERMISSIONS, permissionSatisfied } from "@nodedr-restaurant/types";
import { SETTINGS_CATEGORIES, activeSettingsTab } from "./settings-nav.ts";

test("Settings is grouped into the six agreed categories", () => {
  assert.deepEqual(
    SETTINGS_CATEGORIES.map((c) => c.labelKey),
    ["Restaurant", "People", "Operations", "Finance", "Food safety", "Administration"],
  );
});

test("every settings page appears once, and each tab opens a page that exists", () => {
  const hrefs = SETTINGS_CATEGORIES.flatMap((c) => c.tabs.flatMap((t) => [t.href, ...(t.also ?? [])]));
  assert.equal(new Set(hrefs).size, hrefs.length);
  for (const href of hrefs) {
    const dir = new URL(`../app/(dashboard)${href}/page.tsx`, import.meta.url);
    assert.ok(existsSync(dir), href);
  }
});

test("allergen management sits under Food safety", () => {
  assert.equal(activeSettingsTab("/allergens")?.category.labelKey, "Food safety");
});

test("each page highlights its category and tab", () => {
  assert.equal(activeSettingsTab("/settings")?.tab.href, "/settings");
  assert.equal(activeSettingsTab("/settings/finance")?.category.labelKey, "Finance");
  assert.equal(activeSettingsTab("/settings/roles")?.category.labelKey, "People");
  assert.equal(activeSettingsTab("/settings/api-keys")?.tab.href, "/settings/advanced");
  assert.equal(activeSettingsTab("/settings/customer-screen")?.category.labelKey, "Operations");
});

test("the self-updater page is not offered (RestroFlow ships without the updater)", () => {
  const visible = SETTINGS_CATEGORIES.flatMap((c) => c.tabs.map((t) => t.href));
  assert.ok(!visible.includes("/settings/updates"));
});

test("the Owner reaches every category; a Manager only staff, devices and allergens", () => {
  const visibleFor = (held: string[]) =>
    SETTINGS_CATEGORIES.filter((c) => c.tabs.some((t) => !t.permission || permissionSatisfied(held, t.permission))).map(
      (c) => c.labelKey,
    );
  assert.equal(visibleFor(DEFAULT_ROLE_PERMISSIONS.OWNER).length, 6);
  assert.ok(!visibleFor(DEFAULT_ROLE_PERMISSIONS.RESTAURANT_MANAGER).includes("Administration"));
  assert.ok(!visibleFor(DEFAULT_ROLE_PERMISSIONS.RESTAURANT_MANAGER).includes("Finance"));
});
