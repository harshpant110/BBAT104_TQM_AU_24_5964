# Phase 2: roles, permissions and sign-in

Branch `feature/restroflow-development`. Not merged into `main`.

## Decisions this phase implements

All of these were confirmed by Harsh on 2026-12-16.

- **Roles.** Five active staff roles: Owner, Manager, Cashier, Waiter, Kitchen. Customers and the dine-in table interface are separate experiences, not staff roles. Administrator, Chef, Bartender, Accountant and the other inherited roles are **retired**: marked `retiredAt`, relabelled "(retired)", hidden from new-account pickers, never deleted. Existing accounts on them keep working.
- **Merges.** Accountant duties go to Cashier, but owner-only financial statements (profit and loss, balance sheet, ledger, budgets, bank, branch P&L, food cost) stay with the Owner. Inventory duties go to Manager. Bar work is a kitchen station. No delivery role.
- **Owner is not an operator** (decision 1). The Owner role holds business oversight, finance, staff and permissions, critical settings, approvals and the audit log. It does not hold POS, order, table, KDS or reservation permissions. The API refuses an edit that would give the Owner role any of those permanently and points at emergency access instead.
- **Owner emergency access** (decision 3, Option A). See below.
- **Account hierarchy** (decision 8):
  - The Owner creates Managers (`users.manage.managers`).
  - Managers create Cashiers, Waiters and Kitchen staff (`users.manage`).
  - No other role can create staff accounts or assign permissions: `users.manage` is accepted only on the Owner and Manager roles, and `roles.manage` only on the Owner role.
  - Managers cannot create, edit or promote anyone into the Owner or Manager roles, and cannot create roles that hold manager-tier permissions.
  - Every staff member has an individual account. Waiters see only their own orders and the orders of tables assigned to them.
- **Permissions, not role names.** Every check is a permission check. The only role-name rules are the account hierarchy and the Owner-role locks above, which the decisions require.

## Owner emergency access

The Owner can turn on specific operational permissions for a short time, for example to take orders when the floor is short-staffed.

| Rule (as approved) | How it is enforced |
| --- | --- |
| 1. Specific operational permissions only | The Owner picks from a fixed list: `orders.create`, `orders.edit`, `orders.accept`, `orders.cancel`, `orders.view.all`, `bills.print` (bills and taking payment), `tables.view`, `table.session`, `reservations.manage`, `kds.manage`, `customers.manage`. Anything else is refused (400). Discounts and refunds are deliberately **not** on the list (Harsh, 2026-12-16): they stay separately authorised, with a reason and an audit entry. |
| 2. Mandatory reason | At least 10 characters, at most 500. |
| 3. Maximum 4 hours | Duration 15 to 240 minutes, checked by the shared schema and again by the service. |
| 4. Automatic expiry | Permissions are recomputed on every request, and an expired grant is ignored at once. A job runs every minute and marks expired grants as ended. |
| 5. Full audit | `emergency_access.activated` (permissions, permissions already held, reason, start, expiry, duration), `emergency_access.ended` (early end) and `emergency_access.expired`. |
| 6. Only what is needed | The grant records only the permissions the Owner did not already hold. One live grant at a time, serialised by a database lock. |
| 7. Never roles, security or permanent policy | None of `roles.manage`, `users.manage*`, `settings.manage`, `backup.manage`, `system.update`, `emergency.activate` or any API-key or permission-override capability can be on the list. A grant never touches the Owner role or the permission tables. |
| 8. Back to the business dashboard | A banner counts down; at expiry the app reloads the session and the Owner lands on the dashboard again. |

API: `GET /api/v1/auth/emergency-access`, `POST /api/v1/auth/emergency-access`, `POST /api/v1/auth/emergency-access/:id/end`. All three need `emergency.activate`, which only the Owner role holds and cannot lose.

### Security implications

1. **No second approver.** The Owner grants it to themselves. This matches the decision (the Owner is the top authority) and is made visible instead: every activation is in the audit log with its reason. Recommendation: show recent activations on the Owner dashboard (phase 5).
2. **Discounts and refunds are excluded.** Emergency access covers orders, the POS, taking payment and normal billing. It cannot change what a bill is worth through a discount or a refund.
3. **Expiry depends on the server clock.** It is not affected by the browser. A wrong server clock would shorten or lengthen the window.
4. **An open session keeps the access until expiry or until the Owner ends it.** Signing out does not end it early; ending it does. Deactivating the Owner account ends all access immediately, as for any user.
5. **It does not reach API keys or scheduled reports.** Those compute permissions without emergency grants, so a key created by the Owner cannot inherit emergency rights. A test covers this.
6. **It cannot be made permanent.** The role editor refuses operational permissions on the Owner role, and the grant itself is stored separately with a hard expiry.
7. **The UI depends on refreshing the session.** If the browser misses the refresh, the server still refuses every expired action; only the menu may look stale until the next page load.

## Other changes

- **Permission keys added:** `orders.view.all` (see every order, not only your own), `users.manage.managers` (create Managers), `payroll.manage` (salaries and payroll, split from staff management), `emergency.activate`.
- **Role preset.** On first start after upgrade, each restaurant's roles are reset once to the RestroFlow defaults (`Restaurant.rolePresetVersion`), in one transaction, with a `roles.preset_applied` audit entry listing every change. Reserved permissions are stripped from non-Owner roles. Per-user grants and denies are not touched. The demo seed gives the demo owner per-user grants so the demo keeps working.
- **Waiter order scope.** Without `orders.view.all`, order lists and every order-by-id route only show orders the user created or orders on tables assigned to them. Other orders answer 404.
- **Finance split.** Ledger, profit and loss, balance sheet, branch accounts, journal export, budgets and bank need `reports.financial.view` (Owner). Payroll needs `payroll.manage` (Owner). The cashier keeps billing, payments, discounts, expenses and petty cash. GST reports and period closing (`accounting.manage`) stay with Owner and Manager for now; whether the cashier should get GST filing is a phase 4 question.
- **Discount cap.** Exceeding the discount cap now needs `discounts.unlimited`; it was also allowed by a role name before.
- **Change own password.** `POST /api/v1/auth/change-password` and a dialog in the user menu. It needs the current password, signs out every other session, and is audited without the password.
- **Landing page per role.** Owner and Manager land on the dashboard; Cashier and Waiter on the POS (the cashier still reaches the order history and the day's sales from the menu); Kitchen on the KDS. An Owner in emergency access still lands on the dashboard. A user who cannot open a page is sent to their landing page.
- **Test staff.** The chef account is now `kitchen@restroflow.test` in the Kitchen role.

## Migration

`20261216000000_restroflow_roles_emergency_access`, additive only:

- `roles.retiredAt` (nullable)
- `restaurants.rolePresetVersion` (default 0)
- new table `emergency_access_grants`

Validated with `prisma migrate deploy` on an empty database and `prisma migrate diff` against the schema. The only drift is an upstream one (`branch_courses.updatedAt`) that predates RestroFlow.

## Permission matrix (defaults)

> Phase 4 changed this matrix: `payments.collect`, `orders.void`, `refunds.approve` and `orders.cancel.approve` were added, and the Cashier gained `refunds.process` and lost `dashboard.sales.view`. See [phase-4.md](phase-4.md#permission-matrix-changes-defaults).

✓ = the role holds it. E = the Owner can turn it on through emergency access. Blank = not held.
`orders.delete` (hard delete) is held by no role; bills are voided instead (phase 4).

| Permission | Owner | Manager | Cashier | Waiter | Kitchen |
| --- | :-: | :-: | :-: | :-: | :-: |
| `sales.view` | ✓ | ✓ | ✓ |  |  |
| `dashboard.sales.view` | ✓ | ✓ | ✓ |  |  |
| `orders.create` | E | ✓ | ✓ | ✓ |  |
| `orders.edit` | E | ✓ | ✓ | ✓ |  |
| `orders.cancel` | E | ✓ |  |  |  |
| `orders.accept` | E | ✓ | ✓ | ✓ | ✓ |
| `discounts.apply` |  | ✓ | ✓ |  |  |
| `discounts.unlimited` |  | ✓ |  |  |  |
| `refunds.process` |  | ✓ |  |  |  |
| `orders.delete` |  |  |  |  |  |
| `bills.print` | E | ✓ | ✓ | ✓ |  |
| `tables.view` | ✓ | ✓ | ✓ | ✓ |  |
| `tables.manage` |  | ✓ |  |  |  |
| `menu.view` | ✓ | ✓ | ✓ | ✓ |  |
| `menu.manage` |  | ✓ |  |  |  |
| `allergens.view` | ✓ | ✓ |  |  |  |
| `allergens.manage` |  | ✓ |  |  |  |
| `allergens.review` |  |  |  |  |  |
| `inventory.manage` |  | ✓ |  |  |  |
| `reports.access` | ✓ | ✓ |  |  |  |
| `users.manage` | ✓ | ✓ |  |  |  |
| `reports.financial.view` | ✓ |  |  |  |  |
| `data.export` | ✓ |  |  |  |  |
| `kds.manage` | E | ✓ |  |  | ✓ |
| `reservations.manage` | E | ✓ |  |  |  |
| `settings.manage` | ✓ |  |  |  |  |
| `website.manage` (added in phase 3) | ✓ | ✓ |  |  |  |
| `customers.manage` | E | ✓ | ✓ |  |  |
| `audit_log.view` | ✓ |  |  |  |  |
| `roles.manage` | ✓ |  |  |  |  |
| `backup.manage` | ✓ |  |  |  |  |
| `attendance.manage` | ✓ | ✓ |  |  |  |
| `delivery.manage` |  |  |  |  |  |
| `delivery.rider` |  |  |  |  |  |
| `staff.manage` | ✓ | ✓ |  |  |  |
| `accounting.manage` | ✓ | ✓ |  |  |  |
| `expenses.submit` |  | ✓ | ✓ |  |  |
| `expenses.approve` | ✓ | ✓ |  |  |  |
| `pettycash.manage` |  | ✓ | ✓ |  |  |
| `marketing.manage` |  | ✓ |  |  |  |
| `operations.manage` |  | ✓ |  |  |  |
| `system.update` | ✓ |  |  |  |  |
| `production.record` |  |  |  |  | ✓ |
| `production.void` |  |  |  |  |  |
| `production.post` |  |  |  |  | ✓ |
| `production.report` | ✓ |  |  |  |  |
| `production.quality` |  |  |  |  | ✓ |
| `journal.manage` |  |  |  |  |  |
| `menu.price` |  | ✓ |  |  |  |
| `nfc.manage` |  | ✓ |  |  |  |
| `table.session` | E | ✓ | ✓ | ✓ |  |
| `ratings.view` | ✓ | ✓ |  |  |  |
| `orders.view.all` | E | ✓ | ✓ |  |  |
| `users.manage.managers` | ✓ |  |  |  |  |
| `payroll.manage` | ✓ |  |  |  |  |
| `emergency.activate` | ✓ |  |  |  |  |

## Corrections after review (Harsh, 2026-12-16 18:16)

- Discounts and refunds removed from the emergency access list.
- Cashier lands on the POS.
- **Retired roles cannot be assigned by any endpoint**: creating staff, editing staff and the AI assistant's staff tool all refuse them (400). Tests cover every retired role.
- **Existing accounts on retired roles move to their successor** (role preset v2, runs once per restaurant): Chef and Bartender to Kitchen, Accountant to Cashier, Administrator, Inventory manager and Stock journal manager to Manager. The account keeps its id, orders, payments, audit history and per-user grants and denies; only its role changes, and each move is audited (`users.role_migrated`, old and new role). Delivery staff have no RestroFlow successor and stay on their retired role until the Owner moves or deactivates them. The v1 role reset does not run again, so later role edits are kept.
  - Note: Inventory and Stock journal managers become Managers, which includes creating Cashier, Waiter and Kitchen accounts. Review those accounts after upgrading.
- **GST and tax visibility** (full reports in phase 4): Cashier sees billing and tax-collection information; Manager sees operational sales and tax summaries; Owner has complete financial visibility and GST reporting.

## Scheduled follow-ups

| Item | Where |
| --- | --- |
| Waiters can still settle a bill (`bills.print` covers payment). Cashier owns payment settlement; waiters keep orders and assigned tables. Split `payments.collect` from bill printing and remove it from the Waiter role. | Done in phase 4 |
| Idle-timeout sign-out for staff sessions. | Security backlog |
| GST reports per the visibility split above. | Done in phase 4 |

## Known limitations

- Waiters keep `bills.print`, so they can still settle a bill until phase 4 (see Scheduled follow-ups).
- The idle-timeout sign-out is on the security backlog.
- The Docker image build was not checked here because this environment has no Docker daemon.
