# RestroFlow system audit — The Saffron Table (2026-12-19)

Scope: the whole application on `feature/restroflow-development` at `3679a7e`
(OrderRestro v1.51.0 plus RestroFlow phases 1–9, the final pass and the
six-role/Settings change). This audit was written **before** any code in this
pass was changed. The improvement backlog that follows from it is in
[RESTROFLOW_IMPROVEMENT_BACKLOG.md](RESTROFLOW_IMPROVEMENT_BACKLOG.md); what was
then built is in [RESTROFLOW_VERIFICATION.md](RESTROFLOW_VERIFICATION.md).

How it was audited: targeted reading of the backend modules, Prisma schema,
shared permission presets and web pages named below; a fresh install
(empty PostgreSQL 16 database, all 120 migrations, first-run Owner created
through `POST /auth/register` with a setup token) to see what a new restaurant
actually looks like; the existing RestroFlow reports in `docs/restroflow/`;
and the existing e2e suites (`restroflow-rbac-matrix`, `restroflow-*`), which already
prove most "can / cannot" rows through direct API calls.

Classification: **WORKING** (implemented and verified), **PARTIAL**
(implemented but incomplete), **MISSING**, **BUG**, **REVIEW** (needs more
investigation). Priority: Critical, High, Medium, Low.

## 1. Architecture (verified)

| Layer | What is there |
|---|---|
| Monorepo | pnpm + Turborepo. `apps/backend` (NestJS 11, Prisma 6, PostgreSQL 16), `apps/web` (Next.js 16, React 19, TanStack Query), `packages/types` (zod schemas, permission keys and role presets shared by both). |
| Data | 149 Prisma models; 120 migrations (RestroFlow ones are additive). Single restaurant and single branch enforced by the database (`restroflow.allow_multiple_restaurants` off on real installs). |
| Auth | Cookie JWT, live user check on every request (`src/auth/jwt.strategy.ts`), idle timeout, revocation on credential change, bcrypt cost 12, login throttled 5/min. Access by permission (`@Auth(...)` → `PermissionsGuard`), never by role name. |
| Roles | Six assignable staff roles (Owner, Manager, Cashier, Waiter, Chef, Kitchen staff), preset v4 in `packages/types/src/permissions.ts`. Customer and Dine-in guest are anonymous public experiences. |
| Money | Server-side pricing in `apps/backend/src/modules/orders/pricing.ts` (tax-inclusive by default, EXCLUSIVE mode grosses up), totals snapshotted on the order and its items. Void instead of delete; refunds are separate rows. |
| Files | Uploads re-encoded to WebP/PNG with thumbnails (`src/common/upload/image-processing.ts`), stored in the `uploads` volume. |
| Docker | `docker-compose.yml`: postgres, backend, web; named volumes for the database and uploads; healthchecks; no updater, no Docker socket. |
| Tests | Backend unit (jest, ~1,108), backend e2e on real Postgres (87 suites, opt-in flags), first-run e2e, web unit (vitest, ~172), staff i18n parity. |

## 2. Findings by role

### Owner

| # | Area | Status | Current behaviour | Expected | Problem / recommendation | Priority | Code | Verification |
|---|---|---|---|---|---|---|---|---|
| O1 | Business overview | WORKING | Owner workspace shows today, 7 days, month and custom revenue, open bills, kitchen status | Same | — | — | `apps/web/components/workspace/` | e2e `restroflow-roles`, phase 9 walk |
| O2 | Operational shortcuts | WORKING | No New Order / Kitchen shortcuts without the permission | Same | — | — | `components/dashboard` | roles-and-settings walk |
| O3 | Clock-in / leave | WORKING | `/attendance/clock-in` and `/hr/leave` answer 403 for the Owner | Same | — | — | `attendance.controller.ts`, `hr.controller.ts` | e2e `restroflow-roles` |
| O4 | GST management | MISSING | Settings has only a tax regime, an inclusive/exclusive switch and one `gstNumber`/`taxId` text field | Registration status, GSTIN with validation, legal and trade name, address, state, registration type, effective date, certificate, item HSN/SAC and GST treatment | Add a Tax & GST page under Settings → Finance (see §4) | Critical | `prisma/schema.prisma` Branch, `settings.service.ts` | — |
| O5 | Reports | PARTIAL | 27 reports in one long list, grouped by 8 headings; no summary cards, charts, attendance or shift reports; no "Last 15 days" preset | Seven clear tabs with cards and charts | Redesign the Reports page (see §5) | High | `apps/web/app/(dashboard)/reports/page.tsx`, `reports.service.ts` | — |
| O6 | Staff and permissions | WORKING | Owner creates Managers; role grants editable within ceilings; no new roles | Same | — | — | `users.service.ts`, `roles` | e2e `restroflow-roles` |
| O7 | Audit log | WORKING | Filterable audit log, sensitive actions recorded | Same | — | — | `src/audit` | e2e `restroflow-rbac-matrix` |
| O8 | Restaurant profile & website content | PARTIAL | Profile, hours, photos and social links can be entered, but a fresh install has none, so the website shows empty states | A complete restaurant website for the demo | Populate through a repeatable demo seed (see §7) | High | `restaurant-profile.service.ts` | fresh install |
| O9 | First-login password change | MISSING | Accounts created for staff keep the password they were given | Accounts provisioned with a temporary password must change it on first sign-in | Add `mustChangePassword` with server enforcement | High | `jwt.strategy.ts`, `permissions.guard.ts` | — |

### Manager

| # | Area | Status | Current behaviour | Expected | Problem / recommendation | Priority | Code | Verification |
|---|---|---|---|---|---|---|---|---|
| M1 | Operations, approvals | WORKING | Approval queue (discount above limit, cancel after KOT), PIN fast path, waiter reassignment, day closing, till approvals | Same | — | — | `approval-requests.*`, `cashier-shifts.*` | e2e `restroflow-approvals`, `restroflow-shift` |
| M2 | Menu & inventory | WORKING | Menu, prices, modifiers, stock, suppliers, purchase orders | Same | — | — | `modules/menu`, `modules/inventory` | e2e `restroflow-rbac-matrix` |
| M3 | Staff | WORKING | Creates Cashier/Waiter/Chef/Kitchen accounts; cannot create Owner or Manager | Same | — | — | `users.service.ts` | e2e `restroflow-roles` |
| M4 | Reports | PARTIAL | Operational reports, no P&L; same flat list as the Owner | Tabbed reports; GST tab limited to summaries, settings Owner-only | Covered by O5 and §4 | High | as O5 | — |
| M5 | Owner privileges | WORKING | No roles, critical settings, backup, payroll | Same | — | — | `OWNER_RESERVED_PERMISSIONS` | e2e `restroflow-roles` |

### Cashier

| # | Area | Status | Current behaviour | Expected | Problem / recommendation | Priority | Code | Verification |
|---|---|---|---|---|---|---|---|---|
| C1 | POS, billing, payments | WORKING | Cash, UPI, card, split, part payments, bill-request queue | Same | — | — | `orders.service.ts` `checkout` | e2e `restroflow-billing` |
| C2 | Discounts & refunds | WORKING | Personal limit, approval above it; refunds within limit, approval above | Same | — | — | `approval.service.ts` | e2e `restroflow-approvals`, `restroflow-finance` |
| C3 | Till shifts | WORKING | Open, count, submit, Manager approval | Same | — | — | `cashier-shifts.*` | e2e |
| C4 | Receipts as GST invoices | PARTIAL | Receipt prints GSTIN when set and splits tax 50/50 as "CGST (incl.)/SGST (incl.)" whatever the state of the customer; no HSN/SAC, no rate-wise summary, no supplier legal name, no "Tax invoice"/"Bill of supply" title; tax shown even when the restaurant has no GSTIN | Invoice content that follows the registration (see §4) | Rework receipt tax section | High | `receipt.html.ts`, `escpos-receipt.ts` | — |
| C5 | Transaction history | WORKING | Orders list with search; day book report | Same | — | — | `orders` page | e2e |

### Waiter

| # | Area | Status | Current behaviour | Expected | Problem / recommendation | Priority | Code | Verification |
|---|---|---|---|---|---|---|---|---|
| W1 | Tables, orders, KOT | WORKING | Own/assigned tables, orders, modifiers, notes, guest count, send to kitchen | Same | — | — | POS, `orders.service.ts` | e2e `restroflow-workspaces` |
| W2 | Data isolation | WORKING | Sees only own and assigned orders; no prices in reports, no payments | Same | — | — | `assertOrderVisible` | e2e |
| W3 | Bill handoff | WORKING | Ask for bill → cashier queue | Same | — | — | `bill-handoff.service.ts` | e2e |

### Chef and Kitchen staff

| # | Area | Status | Current behaviour | Expected | Problem / recommendation | Priority | Code | Verification |
|---|---|---|---|---|---|---|---|---|
| K1 | KDS & KOT | WORKING | Accept, start, ready, served per ticket and per item; hold, priority | Same | — | — | `modules/kds` | e2e `restroflow-self-kitchen`, `restroflow-workspaces` |
| K2 | No prices / phone on kitchen screens | WORKING | Fixed in the final pass (739ea06) | Same | — | — | `kds.service.ts` | e2e |
| K3 | Availability | WORKING | `/menu/kitchen/availability` with pause, no prices | Same | — | — | `menu.controller.ts` | e2e |
| K4 | Allergens (Chef) | WORKING | Chef drafts declarations; nobody verifies automatically | Same | — | — | `modules/allergens` | e2e |

### Customer (public) and Dine-in guest

| # | Area | Status | Current behaviour | Expected | Problem / recommendation | Priority | Code | Verification |
|---|---|---|---|---|---|---|---|---|
| P1 | Website design | PARTIAL | Neutral stone/amber theme; hero falls back to a gradient; no logo, gallery or food photos on a fresh install | Premium burgundy, gold and warm amber identity with real photography | Restyle the website and populate the profile | High | `components/website/restaurant-website.tsx` | fresh install |
| P2 | Menu on website | PARTIAL | Lists categories and items when they exist; fresh install has no menu | Complete menu with prices, photos, food type and allergens | Demo menu seed | High | `public-menu.service.ts` | fresh install |
| P3 | Takeaway & booking | PARTIAL | Built (phase 6) but switched off by default (`websiteTakeawayEnabled`, `websiteBookingEnabled`) | On for the demo | Demo seed turns them on | Medium | Branch flags | fresh install |
| P4 | QR dine-in | WORKING | Shared tab per table, guest status | Same | — | — | `modules/public` | e2e `restroflow-guest` |
| P5 | Allergen notice | WORKING | Allergen information is shown as declared, with a "ask staff" warning; never certified | Same | — | — | `modules/allergens` | e2e |

## 3. Findings by module

| # | Module | Status | Finding | Priority | Code |
|---|---|---|---|---|---|
| X1 | Demo data | MISSING | Only `prisma/seed.ts` (upstream sample for e2e) and `seed:test-staff` (5 test accounts with `@restroflow.test` emails). No repeatable seed for a complete restaurant, no history, no imagery. | Critical | `apps/backend/prisma/` |
| X2 | Staff accounts | MISSING | The five requested accounts (manager@, cashier@, waiter@, chef@, kitchenstaff@gmail.com) do not exist; `seed:test-staff` has no Chef/Kitchen split and fixed `@restroflow.test` emails | High | `prisma/test-staff.ts` |
| X3 | Tax: unregistered restaurant | BUG | With `taxRegime=INDIA_GST` the item tax rate is always backed out and printed as CGST/SGST, even when no GSTIN is set. A person who is not registered may not collect tax (CGST Act s.32). | High | `orders.service.ts` `buildLine`, `receipt.html.ts` |
| X4 | Tax: IGST | MISSING | CGST/SGST is always a 50/50 split; inter-state supplies (IGST) are not modelled. Restaurant service is normally intra-state (place of supply = where it is performed), but catering or a registered buyer in another state needs IGST. | Medium | `receipt.html.ts` |
| X5 | Tax: HSN/SAC and treatment | MISSING | Items have only a rate. No HSN/SAC code, no exempt / nil-rated / non-GST treatment (for example alcoholic liquor, which is outside GST). | High | `MenuItem` |
| X6 | GST report | PARTIAL | `tax` report gives rate-wise taxable value and tax (discounts and refunds prorated correctly), but no CGST/SGST/IGST columns, no invoice-level list, no HSN summary | High | `accounting.service.ts` `gstReport` |
| X7 | Reports layout | PARTIAL | See O5. Data is correct and server-calculated; presentation is the problem. Missing: attendance, till-shift, stock level/low stock, stock movement, outstanding-payment and order-type reports in the Reports area. | High | `reports.service.ts` |
| X8 | Order number date | BUG | `nextOrderNumber` takes the date part from UTC, so a bill raised in India between 00:00 and 05:29 carries the previous day's date prefix. Numbers stay unique. | Low | `orders.service.ts` `nextOrderNumber` |
| X9 | Images | PARTIAL | The repository ships ~40 suitable Indian food and dining photographs (`website-kit/templates/restaurant/public/images`, `website-kit/templates/cafe/public/photos`) that the main app does not use | Medium | `website-kit/` |
| X10 | Docker persistence | REVIEW | Compose uses named volumes for Postgres and uploads. Images cannot be built in the cloud development environment (Alpine mirror blocked), so health and restart persistence must be checked on the target machine. | Medium | `docker-compose.yml` |
| X11 | Security | WORKING | Route-guard allowlist test, RBAC matrix e2e, KDS leak fixed, secrets not in history (phase 7 scan) | — | `test/` |
| X12 | i18n | WORKING | Staff UI in en, es, fr, it, pt with a parity test; website in 20 languages | — | `apps/web/lib/i18n` |

## 4. GST — detail of the gap

Today (`packages/types/src/tax.ts`, `Branch.taxRegime/taxMode/gstNumber/taxId`,
`MenuItem.taxRatePercent`, `OrderItem.taxRateSnapshot`):

- WORKING: tax-inclusive and tax-exclusive pricing; per-item rate snapshotted on each bill line; discounts and refunds reduce the taxable value in the GST report; tax computed only on the server.
- MISSING: registration profile (status, GSTIN validation incl. check digit and state code, legal/trade name, address, state, registration type, effective date, certificate); HSN/SAC; item GST treatment; IGST; customer GSTIN and place of supply on B2B bills; invoice title per registration (tax invoice / bill of supply / plain bill); CGST/SGST/IGST in reports; invoice-level GST register; export.
- BUG: tax is collected and printed for an unregistered restaurant (X3).

## 5. Reports — detail of the gap

27 report keys (`REPORT_CATALOG`) all reachable from one list. Useful data,
but an owner has to know which of "Daily sales", "All bills (day book)",
"Sales by item", "Popular items", "Slow movers"… answers their question, and
there is no at-a-glance view. Recommendation: seven tabs (Overview, Sales,
Payments, Orders, Inventory, Staff, GST), each with summary cards and a chart
computed from the database, plus the existing detail tables underneath (no
report removed), presets Today / Yesterday / Last 7 / 15 / 30 days / Custom,
search, sort, pagination and the existing CSV / Excel / PDF export.

## 6. What a fresh install looks like (verified 2026-12-19)

After first-run setup: one restaurant, one branch, Owner account, six active
roles, **0 menu categories, 0 items, 0 tables, 0 staff, 0 orders**, empty
profile. Every staff screen is technically correct but empty, and the website
shows only its empty states. This is why a repeatable demo seed is needed.

## 7. Consolidated improvement backlog

See [RESTROFLOW_IMPROVEMENT_BACKLOG.md](RESTROFLOW_IMPROVEMENT_BACKLOG.md).
