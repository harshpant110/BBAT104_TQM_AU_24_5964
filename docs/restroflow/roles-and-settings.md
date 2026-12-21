# Six staff roles, Owner experience and Settings (2026-12-19)

Harsh's instruction of 2026-12-19 (corrected the same morning from five to six
staff roles): Owner, Manager, Cashier, Waiter, Chef and Kitchen staff. Customer
and Dine-in guest are public, anonymous experiences, never staff accounts.

## Final role architecture

| Role | Name in the database | Responsibility | Default permissions (summary) |
|---|---|---|---|
| Owner | `OWNER` | Business, finance, staff, roles, settings, audit | Unchanged: oversight, finance, staff, roles, settings, approvals, emergency access. No order entry or kitchen. |
| Manager | `RESTAURANT_MANAGER` | Daily operations, approvals, inventory, the team | Unchanged |
| Cashier | `CASHIER` | POS, billing, payments, refunds within limit, till shifts | Unchanged |
| Waiter | `WAITER` | Tables, guest service, orders, bill handoff | Unchanged |
| Chef | `CHEF` | Runs the kitchen; keeps allergen declarations | Kitchen staff grants + `allergens.manage` (new) |
| Kitchen staff | `KITCHEN_STAFF` | KDS, preparation, order status, item availability | Unchanged (label was "Kitchen") |

Nobody holds `allergens.review` by default, so no declaration is ever marked
verified automatically; the Owner can grant it to a qualified person.

## Legacy role consolidation

| Legacy role | Accounts move to | Responsibilities now with |
|---|---|---|
| Administrator | Manager | Owner (administration) and Manager (operations) |
| Accountant | Cashier | Cashier (billing and tax collection); Owner keeps P&L and full GST |
| Bartender | Kitchen staff | Kitchen staff (bar tickets come through the KDS) |
| Delivery staff | stays on its retired role | Delivery is out of scope; accounts keep working, cannot be assigned |
| Inventory manager | Manager | Manager |
| Stock journal manager | Manager | Manager |
| Chef | **active again** | Chef |

Retired roles stay in the `roles` table with `retiredAt` set. They are never
deleted because `users.roleId` references them and the audit log names them.

## Database migration

No schema change. The change runs as role preset v4 in
`PermissionsSyncService` at backend start, once per restaurant, in one
transaction, tracked by `restaurants.rolePresetVersion` (3 → 4):

1. Every system role gets its current label (for example "Kitchen staff").
2. Chef: `retiredAt` cleared, grants set to the Chef default (before and after
   written to the audit log).
3. Accounts that preset v2 moved from Chef to Kitchen staff (found through the
   `users.role_migrated` audit entries) go back to Chef, but only while they are
   still on Kitchen staff. Each move is audited (`presetVersion: 4`).
4. A `roles.preset_applied` entry records the result.

Only `users.roleId`, role labels, Chef's grants and `retiredAt` change. No user,
order, payment or audit row is deleted.

Verified against real databases:
- **Upgrade from the previous build** (e592851): upstream DB with accounts on
  Chef, Accountant, Administrator, Bartender and Delivery staff, booted on the
  old backend (presets v1–v3: Chef → Kitchen staff), then on the new one
  (v4). Result: the former Chef is on Chef again, the others unchanged, orders
  unchanged, audit trail v2 → v4 complete.
- **Upgrade straight from upstream** (v0 → v4): Chef accounts stay on Chef;
  the others move as in the table.
- **Fresh install**: six active roles, six retired.

## Authorization changes

- Only the six roles can be assigned (`assertRoleAssignable`): retired roles,
  and custom roles from before RestroFlow, are refused on every endpoint
  (staff API and AI tools).
- `POST /v1/roles` always answers 400: no role can be created.
- A system role's name and label cannot be changed (`PATCH /v1/roles/:id`
  with a different label answers 400); its grants can, within the existing
  ceilings.
- `GET /v1/users/roles` (staff form picker) returns only the six roles.
- The Owner cannot clock in (`/attendance/clock-in`, offline `IN` events, AI
  `clock_in`) or request leave (`/hr/leave`): 403. An Owner with an open shift
  from before can still clock out. Staff attendance and leave are unchanged;
  the Owner still sees team attendance.

## Owner experience

- Dashboard quick actions are shown only with the permission of the screen
  they open, so the Owner gets no New Order or Kitchen Display shortcut (they
  return during emergency access).
- Owner workspace adds kitchen status (tickets in progress, ready to serve) to
  the Today panel, beside revenue, orders, tables and open bills.
- Attendance page for the Owner shows team attendance only.

## Settings

Six categories with tabs under each; every page appears once:

| Category | Tabs |
|---|---|
| Restaurant | Profile, branch and tax · Customer experience (loyalty, website ordering, online orders and bookings, kiosk, booking e-mails) · Website and opening hours |
| People | Staff · Roles & permissions · Security |
| Operations | Phones and devices · Printing and alerts (kitchen tickets, notifications, printers, mobile app) · Customer screen · Buzzers |
| Finance | Payment methods · Limits and cash rules (discount cap, refund and cancel limits, cash only in a till shift, QR payments) |
| Food safety | Allergen management |
| Administration | Audit log · Backup · Integrations · Advanced (API keys, webhooks, server sync, simulator, VERI*FACTU in Spain) |

The old General page was split into the Profile, Customer experience, Limits
and Printing pages; each saves only its own fields. The Updates page is no
longer linked (RestroFlow ships without the updater). Food delivery platforms
are hidden in Integrations unless one is already set up. The Roles page lists
the six roles with their responsibility and account count, has no Create role
button, and lists any accounts still on a retired role.

## Tests

- Backend unit: 1,108 passed (6 new six-role tests).
- Backend e2e: 87 suites, 822 tests passed (all opt-in flags); first-run 5/5.
  `restroflow-roles` now covers the six roles, the staff picker, no role
  creation, the v4 Chef restore, Owner attendance and leave, and Chef access.
  Eleven older suites looked retired roles up through the staff picker; they
  now use `GET /v1/roles` or a pre-RestroFlow custom role fixture.
- Web: 172 tests passed (new `settings-nav.test.ts`), TypeScript clean, ESLint
  0 errors, production build passes.
- Browser walk (Owner without extra grants): workspace, dashboard, all
  Settings categories, finance setting saved and still there after reload,
  roles page, attendance, allergens, mobile Settings.

## Limitations

- Docker images still cannot be built in this environment (Alpine package
  mirror blocked); Harsh must rebuild and check the three services.
- An Owner leave request created before this change can still be decided by a
  Manager.
- Delivery staff accounts are not moved automatically (no matching role).
- Reloading the page within about a second of saving can briefly show the
  previous value from the offline cache; it corrects itself on the next fetch.
