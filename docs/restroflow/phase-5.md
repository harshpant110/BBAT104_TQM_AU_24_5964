# RestroFlow Phase 5: role workspaces

Status: done 2026-12-17 (plan written from the code at d88400f; implementation df723c8..HEAD). The implementation report is in section 7.

## 1. What exists today (inspected)

| Area | Current code | Gap for Phase 5 |
|---|---|---|
| Landing | `apps/web/lib/route-access.ts` `landingHref`: `reports.access` holders land on `/dashboard`, everyone else on `/pos`, then `/kds`. | No role home. Owner and Manager share one sales dashboard; Waiter and Cashier share the POS. |
| Route gate | `app/(dashboard)/layout.tsx` checks the URL against `NAV_ITEMS` permissions (`canOpen`). | Keep. The new `/workspace` route needs no extra permission (every panel is gated). |
| Sales dashboard | `app/(dashboard)/dashboard/page.tsx` (`dashboard.sales.view`), `GET /dashboard/summary`, `/dashboard/trends`. | Reused for Owner and Manager figures. Left in place. |
| Finance | `GET /accounting/profit-loss`, `/accounting/gst` (`reports.financial.view`), `useProfitLoss`, `useGst`. | Reused by the Owner workspace only. |
| Orders | `GET /orders` (open), `/orders/manage` (tabs), both narrowed by `orderVisibilityScope` (no `orders.view.all` means own orders plus orders on own tables). | Reused. |
| Till | `GET /orders/till-summary` (`payments.collect`), `TillSummaryCard`. | Reused by the Cashier workspace. |
| Kitchen | `GET /kds/tickets` (`kds.manage`), `/kds/performance`, `/kds/progress` (`orders.create`). | `/kds/progress` returns every open order's tickets to a waiter: **isolation gap**. |
| Tables | `GET /tables/overview` (`tables.view`) returns `billTotal` and guest counts for every table; `GET /tables/requests` returns every guest call. | Waiters see other waiters' bill totals and guest calls: **isolation gap**. |
| Guest bill requests | `TableRequest` type `BILL` (guest presses a button on the QR menu), shown on the table board. | No staff-side handoff: a waiter cannot pass a bill to the cashier, and the cashier has no queue. |
| Ready notification | `orders.service.ts` notifies `table.assignedWaiterId` when a ticket is READY. | A waiter on an unassigned table, or on takeaway, gets nothing. |
| Approvals | Synchronous: the approver enters a PIN or password at the till (`ApprovalService`), limits in `GET /settings/approval-limits`. | There is no pending-approval queue to show. The Manager workspace shows the limits and the day's approved actions instead (see 4). |

## 2. Design

One route, `/workspace` ("Home"), with five variants. The variant is picked by **permissions, not role names** (`lib/workspace.ts`, unit tested):

| Variant | Chosen when the user holds |
|---|---|
| Owner | `reports.financial.view` |
| Manager | `reports.access` (and not the above) |
| Cashier | `payments.collect` |
| Waiter | `orders.create` |
| Kitchen | `kds.manage` |
| Basic | none of these (profile and shift only) |

Every panel is also gated by the permission its API needs, so a custom role sees only panels it can load, and the API stays the boundary. Every role lands on `/workspace` after sign-in; the old screens (dashboard, POS, KDS, reports) are unchanged and linked from the panels.

No new business logic is copied into the web app: panels call existing endpoints through existing hooks. New endpoints are added only where nothing existing fits:

1. **Bill handoff** (new, needed for C4):
   - `POST /orders/:id/bill-request` (`orders.create`, and the order must be visible to the caller): marks an OPEN order `billRequestedAt/billRequestedById`. Idempotent. Audited. Notifies holders of `payments.collect` and pushes `order.updated`.
   - `GET /orders/bill-requests` (`payments.collect`): OPEN orders with a bill request, oldest first, with who asked, who took it, amount due and order type.
   - `POST /orders/:id/bill-request/take` (`payments.collect`): the cashier claims it (`billTakenAt/billTakenById`). Taken by someone else answers 409. Audited.
   - The request ends when the bill is settled or cancelled (the queue lists only OPEN orders). Additive migration: four nullable columns on `orders`.
   - The waiter never collects money: settlement stays behind `payments.collect`.
2. **Waiter personal stats**: `GET /orders/my-stats` (`orders.create`): today's own orders (created by the caller), open, settled, cancelled, items, covers and the value of own settled orders. Only the caller's own orders.
3. **Isolation fixes** (no new endpoints): for users without `orders.view.all`,
   - `/kds/progress` returns only tickets of visible orders;
   - `/tables/requests` returns only requests for tables assigned to the caller or unassigned tables;
   - `/tables/overview` keeps every table's state (a waiter needs to see free tables) but blanks `billTotal` and `guestCount` on tables that are neither assigned to the caller nor carry an order of theirs.
4. **Ready notification**: when no waiter is assigned to the table, the person who took the order is notified instead (covers takeaway).

## 3. Role map

| Role | Panels (API, permission) | Not shown |
|---|---|---|
| Owner (C1) | Today and 14-day revenue trend (`/dashboard/summary`, `/dashboard/trends`, `dashboard.sales.view`); this month's P&L and GST (`/accounting/profit-loss`, `/accounting/gst`, `reports.financial.view`); staff on shift (`/attendance`, `attendance.manage`); team size (`/users`, `users.manage`); approval limits with a link to Settings (`/settings/approval-limits`); recent audit events (`/audit-logs`, `audit_log.view`); emergency access status (`/auth/emergency-access`, `emergency.activate`). | POS, cashier, waiter, kitchen screens (Owner holds none of their permissions; emergency access is separate). |
| Manager (C2) | Pending and active orders (`/orders/manage`); kitchen queue (`/kds/tickets`); table board counts (`/tables/overview`); today's reservations (`/reservations`); low stock (`/inventory/ingredients/low-stock`); today's waste (`/inventory/waste`); staff on shift (`/attendance`); approval limits, view only; bill handoff queue; operational sales (`/dashboard/summary`). | P&L, ledger, full GST (403 on the API). Limits are read-only. |
| Cashier (C3) | Bill handoff queue with Take and Settle; open and part-paid bills (`/orders`); till summary (today's collection, by method, cash, refunds, part-paid; `/orders/till-summary`); outstanding balances (`/orders/dues`); approval limits (so the cashier knows when approval is needed); POS link. | Dashboard, reports, accounting (403 on the API). |
| Waiter (C4) | My stats; my active orders and recently completed; my tables (assigned) and free tables; ready to serve (`/kds/progress`, own orders only); guest calls on my tables (`/tables/requests`); "Ask cashier for the bill" button per order. | Payment collection, financial reports, other waiters' orders, bill totals or calls. |
| Kitchen (C5) | Ticket counts by status, delayed tickets (older than the station target), ready to hand over, a link to the full KDS; paused items; waste logging link. | Billing, payments, finance. |

Customers (C6): the customer and guest pages live outside `app/(dashboard)`, so they never reach `/workspace`; the public site at `/` is untouched. Dine-in and Takeaway (C7) stay order types: every list shows the type, and the handoff works for both (a takeaway order has no table, so the queue shows the guest name or bill number).

## 4. Approvals in the Manager workspace

Approvals in RestroFlow are given on the spot (PIN or password at the till), so there is no backlog to approve later. The Manager workspace shows: the current limits (read only), and today's approved refunds, cancellations and discounts that needed a second person, from the existing refunds report and audit rows the Manager may read. A deferred-approval queue would be a material change and is not part of this phase.

## 5. Risks and what stays unchanged

- The migration only adds nullable columns; no data is rewritten.
- Existing pages, routes, permissions and the role preset are unchanged. `/dashboard`, `/pos`, `/kds` work as before; only the post-login landing moves to `/workspace`.
- Isolation fixes narrow what non-`orders.view.all` users receive; Managers, Cashiers and Owners see the same data as before.

## 6. Tests planned

- Web unit: variant chooser and landing for each role and for custom permission sets.
- Backend e2e (RESTROFLOW_E2E): handoff end to end (waiter requests, cashier takes and settles, second cashier gets 409, waiter cannot settle, request ends on settlement), waiter-vs-waiter isolation on orders, progress, requests, overview and stats, per-role 403s for every workspace API, dine-in and takeaway through the handoff.
- Browser: each role signs in, lands on its workspace, sees only its panels, and is sent back when opening a forbidden URL.

## 7. Implementation report

### What was built

| Area | Change |
|---|---|
| Landing | Everyone signs in to `/workspace` ("Home", first in the menu and the phone bar). `lib/workspace.ts` picks Owner, Manager, Cashier, Waiter, Kitchen or Basic from permissions. |
| Owner | Today (revenue, orders today, owed on part-paid bills, tables in use), this month's P&L and GST, 30-day revenue trend, team size and managers, staff on shift, approval limits with a link to Settings, emergency access state, recent audit activity. No POS, orders or KDS (they bounce back to Home). |
| Manager | Today's operations, bill handoff queue, active orders, kitchen counts (new, preparing, ready, delayed 15+ min), table board counts, **table assignments**, today's reservations, low stock, staff on shift, approval limits (read only), today's refunds with who approved them. P&L, GST, Settings and the audit log stay closed. |
| Cashier | Till summary (collected, by method, cash, refunds, part-paid), bill handoff queue (Take and settle, then the normal checkout: split, partial and multiple payments), open bills split into unpaid and part-paid with what was received, customer balances owed, approval limits, own shift. |
| Waiter | My day (own orders, dine-in vs takeaway, settled, items, guests, bills sent), ready to serve, guest calls, my active orders with kitchen state, "Add items" and **"Ask cashier for the bill"**, my tables and free tables (tap opens the POS on that table), recently completed, own shift. |
| Kitchen | Tickets now (waiting, preparing, delayed, ready) and per-station counts (a bar is a station), delayed tickets, ready at the pass, stock on hand, today's waste with a link to the waste page (now open to the kitchen), own shift. |
| Bill handoff (API) | `POST /orders/:id/bill-request`, `GET /orders/bill-requests`, `POST /orders/:id/bill-request/take`; migration `20261217150000_restroflow_bill_handoff` (four nullable columns and an index on `orders`). |
| Waiter isolation (API) | `/kds/progress`, `/tables/requests` (list and resolve) and `/tables/overview` narrowed for anyone without `orders.view.all`. |
| Table assignment (API) | **Gap found and closed:** a waiter could send `assignedWaiterId` to `PATCH /tables/:id/status` and so take over another waiter's table and its orders. That field now needs `tables.manage`. New `PATCH /tables/:id/waiter` (audited, only active staff of the branch who take orders) and `GET /tables/waiters`. |
| Other | `GET /orders/my-stats`; ready notification falls back to the person who took the order; open-bills list returns payments and open-bill refunds; guest calls pushed live (`table.request`); an empty 200 response is read as `null` instead of a network error (this also fixed "My shift" and the Attendance page when not clocked in). |

### Files

- Backend: `orders/bill-handoff.service.ts` (new), `orders/orders.controller.ts`, `orders/orders.module.ts`, `orders/orders.service.ts`, `kds/kds.controller.ts`, `kds/kds.service.ts`, `tables/waiter-scope.ts` (new), `tables/table-waiters.service.ts` (new), `tables/tables.controller.ts`, `tables/tables.service.ts`, `tables/table-lifecycle.service.ts`, `tables/tables.module.ts`, `prisma/schema.prisma`, the migration, `test/restroflow-workspaces.e2e-spec.ts` (new).
- Web: `app/(dashboard)/workspace/page.tsx`, `components/workspace/*` (shared panels and five workspaces, table assignments), `hooks/use-workspace.ts`, `lib/workspace.ts` (+ test), `lib/route-access.ts` (+ test), `lib/realtime-keys.ts`, `lib/api.ts`, `components/layout/nav-items.ts`, `sidebar-nav.tsx`, `mobile-bottom-nav.tsx`, `hooks/use-orders.ts`, `hooks/use-nfc.ts`, `app/(dashboard)/tables/live/page.tsx`, es/fr/it/pt staff dictionaries.

### Known limitations

- Approvals stay on-the-spot (PIN or password at the till); there is no pending-approval queue, so MGR-006 stays In Progress.
- The Manager can open `/accounting` (they hold `accounting.manage` for expenses and petty cash); its P&L and GST tabs answer 403 from the API.
- Free tables on the waiter workspace include tables assigned to another waiter; seating guests there makes the order the seating waiter's own.
- Per-order reassignment between waiters (MGR-025, WTR-041/042) is not built; table assignment is.
- Dates on the workspace use the device's day; reports use the restaurant's time zone. They match when the device is set to the restaurant's zone.

### Tests and checks (2026-12-17, final run on a fresh test database)

| Check | Result |
|---|---|
| Backend e2e (all suites, real Postgres) | 80 suites, 743/743 passed, 0 skipped; first-run suite 5/5 |
| New `restroflow-workspaces` e2e | 18/18: handoff (dine-in and takeaway, idempotent request, audit, cashier notification, 409 on a second cashier, waiter cannot take or settle, request ends on settlement, part payment shows what is due), isolation (kitchen progress, guest calls, table board, my-stats, self-assignment refused), ready notification for takeaway, per-role API access for all five roles |
| Backend unit | 129 suites passed, 1 skipped; 1,083 passed, 13 skipped (skips are upstream, unchanged) |
| Backend typecheck, ESLint (src, test), `nest build` | clean, clean, OK |
| Web unit | 162/162 (includes workspace chooser, landing per role, translations present) |
| Web typecheck, ESLint, production build | clean; 2 upstream warnings (unused imports, not from this phase); build OK |
| Migration check | `prisma migrate diff` against a migrated database shows only the known upstream `branch_courses.updatedAt` default |
| Browser (Playwright, production build) | each role lands on its workspace with only its panels; waiter and cashier bounced from dashboard, reports, settings (and the waiter from KDS); kitchen from orders, POS, dashboard, accounting; owner from POS, KDS, orders; manager from settings and the audit log; waiter 2 sees none of waiter 1's orders; waiter asks for the bill, cashier takes it, records a 300 cash part payment, queue shows 470 due, settles the rest by UPI, queue empties, till summary updates; waiter workspace fits a 390 px phone |
