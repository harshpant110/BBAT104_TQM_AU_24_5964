import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTabTitle, pageTitleForPath, roleTitleLabel } from "./tab-title.ts";

test("formats authenticated staff titles as Role | Page", () => {
  assert.equal(formatTabTitle("/dashboard", "OWNER"), "Owner | Dashboard");
  assert.equal(formatTabTitle("/settings", "OWNER"), "Owner | Settings");
  assert.equal(formatTabTitle("/orders", "OWNER"), "Owner | Orders");
  assert.equal(formatTabTitle("/menu", "OWNER"), "Owner | Menu");
  assert.equal(formatTabTitle("/inventory", "OWNER"), "Owner | Inventory");
  assert.equal(formatTabTitle("/dashboard", "CASHIER"), "Cashier | Dashboard");
  assert.equal(formatTabTitle("/pos", "CASHIER"), "Cashier | Billing");
  assert.equal(formatTabTitle("/orders", "CASHIER"), "Cashier | Orders");
  assert.equal(formatTabTitle("/inventory", "RESTAURANT_MANAGER"), "Manager | Inventory");
  assert.equal(formatTabTitle("/recipes", "RESTAURANT_MANAGER"), "Manager | Recipes");
  assert.equal(formatTabTitle("/tables", "WAITER"), "Waiter | Tables");
  assert.equal(formatTabTitle("/orders", "WAITER"), "Waiter | Orders");
  assert.equal(formatTabTitle("/kds", "CHEF"), "Chef | Kitchen Display");
  assert.equal(formatTabTitle("/kds", "KITCHEN_STAFF"), "Kitchen Staff | Kitchen Display");
  assert.equal(formatTabTitle("/attendance", "OWNER"), "Owner | Attendance");
  assert.equal(formatTabTitle("/allergens", "OWNER"), "Owner | Allergen Management");
  assert.equal(formatTabTitle("/reservations/calendar", "OWNER"), "Owner | Reservation Calendar");
  assert.equal(formatTabTitle("/reservations/calendar", "CHEF"), "Chef | Reservation Calendar");
});

test("maps nested routes without leaking UUIDs, tokens, or query strings", () => {
  assert.equal(
    formatTabTitle("/customers/cmxu4z7cl003epj013a0nd1qs?tab=orders", "OWNER"),
    "Owner | Customers",
  );
  assert.equal(
    formatTabTitle("/inventory/purchase-orders/99e1a320-1234-5678-90ab-cdef12345678", "RESTAURANT_MANAGER"),
    "Manager | Purchase Orders",
  );
  assert.equal(
    formatTabTitle("/pos?tableId=cmxu4z7cl003epj013a0nd1qs", "CASHIER"),
    "Cashier | Billing",
  );
  assert.equal(
    formatTabTitle("/settings/tax/", "OWNER"),
    "Owner | Tax & GST Settings",
  );
  assert.equal(pageTitleForPath("/takeaway/status/secret-token-123"), "Takeaway Order");
  assert.equal(pageTitleForPath("/bill/secret-token-123"), "Bill");
});

test("uses page name only on unauthenticated public routes with no generic branding", () => {
  for (const [path, expected] of [
    ["/login", "Login"],
    ["/takeaway", "Takeaway"],
    ["/book", "Reservations"],
    ["/", "Home"],
  ] as const) {
    const title = formatTabTitle(path);
    assert.equal(title, expected);
    assert.doesNotMatch(title, /RestroFlow|OrderRestro|Saffron Table/i);
  }
  assert.equal(formatTabTitle("/", "OWNER"), "Owner | Dashboard");
  assert.equal(roleTitleLabel("CUSTOM_LEAD"), "Custom Lead");
});
