import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIVE_STAFF_ROLES, DEFAULT_ROLE_PERMISSIONS } from "@nodedr-restaurant/types";
import { canOpen, requiredPermissionFor } from "./route-access.ts";
import {
  currentDayInZone,
  currentMonthInZone,
  filterReservationsForDate,
  monthGridDays,
  shiftMonth,
} from "./reservation-calendar.ts";

test("shifts months cleanly across year boundaries", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-06", 0), "2026-06");
});

test("builds accurate monthly calendar grids including leap years", () => {
  const dec2026 = monthGridDays("2026-12");
  assert.equal(dec2026.filter((c) => c.inMonth).length, 31);
  assert.equal(dec2026.length % 7, 0);

  const feb2024 = monthGridDays("2024-02");
  assert.equal(feb2024.filter((c) => c.inMonth).length, 29);

  const feb2026 = monthGridDays("2026-02");
  assert.equal(feb2026.filter((c) => c.inMonth).length, 28);
});

test("filters reservations by exact localDate without timezone shifts", () => {
  const rows = [
    { id: "1", localDate: "2026-12-21" },
    { id: "2", localDate: "2026-12-21" },
    { id: "3", localDate: "2026-12-22" },
    { id: "4", localDate: "2027-01-01" },
  ];
  assert.deepEqual(
    filterReservationsForDate(rows, "2026-12-21").map((r) => r.id),
    ["1", "2"],
  );
  assert.deepEqual(filterReservationsForDate(rows, "2026-12-25"), []);
});

test("computes current month and day in the restaurant business timezone", () => {
  const lateUtcDec31 = new Date("2026-12-31T19:00:00Z"); // 2027-01-01 00:30 IST
  assert.equal(currentMonthInZone("Asia/Calcutta", lateUtcDec31), "2027-01");
  assert.equal(currentDayInZone("Asia/Calcutta", lateUtcDec31), "2027-01-01");
  assert.equal(currentMonthInZone("UTC", lateUtcDec31), "2026-12");
});

test("keeps /reservations restricted while opening /reservations/calendar to every active staff role", () => {
  const routes = [
    { href: "/reservations", permission: "reservations.manage" },
    { href: "/reservations/calendar" },
  ];
  assert.equal(requiredPermissionFor("/reservations", routes), "reservations.manage");
  assert.equal(requiredPermissionFor("/reservations/calendar", routes), undefined);

  for (const role of ACTIVE_STAFF_ROLES) {
    const perms = DEFAULT_ROLE_PERMISSIONS[role];
    assert.equal(canOpen("/reservations/calendar", perms, routes), true, role);
  }
  assert.equal(canOpen("/reservations", DEFAULT_ROLE_PERMISSIONS.RESTAURANT_MANAGER, routes), true);
  assert.equal(canOpen("/reservations", DEFAULT_ROLE_PERMISSIONS.OWNER, routes), false);
  assert.equal(canOpen("/reservations", DEFAULT_ROLE_PERMISSIONS.WAITER, routes), false);
  assert.equal(canOpen("/reservations", DEFAULT_ROLE_PERMISSIONS.CASHIER, routes), false);
  assert.equal(canOpen("/reservations", DEFAULT_ROLE_PERMISSIONS.CHEF, routes), false);
  assert.equal(canOpen("/reservations", DEFAULT_ROLE_PERMISSIONS.KITCHEN_STAFF, routes), false);
});
