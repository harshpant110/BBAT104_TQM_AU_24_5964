# Flaw fixes, 22 December 2026

Decisions behind the fixes that later work must keep.

- **Stock is deducted once per order line, not once per bill.** A line is claimed by setting `order_items."stockOrderId"` in the
  statement that selects it (`InventoryService.deductForOrder`). A served ticket deducts its own lines; checkout deducts the rest.
  `stockOrderId` names the bill that holds the consumption movements, so it is copied when a line is split and kept when a line
  moves, and a return is put back against that bill.
- **A split copies the kitchen ticket.** Moved lines go onto a copy of their ticket at the same stage under the new bill, so the
  "already started" and "already served" checks work on both bills.
- **The refund limit is per bill.** All refunds on the bill count, including gateway refunds in flight, and an unapproved refund is
  checked again after the bill is locked.
- **Discount defaults are 20% and a reason.** Restaurants still on the old defaults (no limit, no reason) were moved to these;
  the Owner can change both in Settings > Finance.
- **Order numbers use the restaurant's calendar day** (`restaurants.timezone`).
- **Sign out ends the session on the server.** `revoked_sessions` holds the account and issue time of the ended session until the
  token would have expired. Other sessions of the same account go on.
- **Session cookies per tab are limited to 10.** Signing in clears idle ones and the least recently used beyond that. A tab opened
  from a typed address or link starts with the session that signed in last; signing in there does not change the other tab.
- **Light/dark is saved with the colour theme** (`users."themeMode"`) and each tab shows only its own user's choice. `next-themes`
  was removed because it copies the mode to every open tab.

Tests: `test/restroflow-bill-integrity.e2e-spec.ts`, `test/restroflow-session.e2e-spec.ts`, `src/modules/orders/order-number.spec.ts`,
`src/auth/session-cookie.spec.ts`, `apps/web/lib/{active-nav,session-slot,themes}.test.ts`.

Known limits: bills that were under-deducted before this change are not corrected (do a stocktake), and an open screen's live
connection ends when the page closes, not at the moment its session is signed out elsewhere.
