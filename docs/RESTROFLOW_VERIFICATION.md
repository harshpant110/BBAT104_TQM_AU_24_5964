# RestroFlow demo environment: verification (2026-12-19)

Branch `feature/restroflow-development`, from `3679a7e` to the commit that adds
this file. Everything below was run in the cloud workspace against local
PostgreSQL 16. Docker images could not be built here (no Docker daemon); see
“Not verified here”.

## Commits

| Commit | Subject |
|---|---|
| 51e054c | docs(restroflow): system audit and improvement backlog for the demo environment |
| 0c799a2 | feat(gst): GST registration settings, per-bill GST snapshot, Rule 46 receipts and GST reports |
| fb183a2 | feat(web): Tax & GST settings, item HSN/SAC, buyer GSTIN at checkout and seven-tab Reports |
| 69a1d7b | feat(auth): require a temporary password to be changed at first sign-in |
| 2d0c62e | feat(demo): idempotent Saffron Table demo seed with 15 days of history |
| 9620fc6 | feat(website): burgundy, gold and ivory theme with serif headings |
| 0876f8f | fix(restroflow): demo staff branch access, GST register without tax, select labels |
| ce55fb5 | fix(web): readable GST select values and scrollable report tabs on phones |
| 303b33b | docs(restroflow): GST and demo data guides, backlog status, roadmap |

Two additive migrations: `20261219100000_restroflow_gst`,
`20261219110000_restroflow_must_change_password`. Both applied cleanly to an
upgraded e2e database, a first-run database and a fresh install.

## Automated tests

| Check | Result | Baseline at 3679a7e |
|---|---|---|
| Backend typecheck (`tsc --noEmit`) | clean | clean |
| Backend lint | 0 errors, 15 warnings (all in existing test files) | |
| Backend unit (`jest`) | 135 suites passed, 1 skipped; **1,125 passed**, 13 skipped, 0 failed | 1,108 |
| Backend e2e, every `*_E2E` flag, real Postgres | **87 suites passed, 826 tests passed, 0 failed** (incl. new `restroflow-gst`, 9 tests; `manufacturing-v2`, 13 tests, run separately with `MFG2_E2E`; `auth-first-run` below) | 87 suites / 822 |
| First-run e2e (`FIRST_RUN_E2E`, empty database) | 5 passed | 5 |
| Re-run after the last fixes: GST/report unit, `restroflow-gst`, `restroflow-reconcile`, `reports-bills`, `sales-daily-sql` | 65 unit + 30 e2e passed | |
| Web typecheck | clean | |
| Web lint | 0 errors, 2 warnings (existing files) | |
| Web tests (incl. staff i18n parity for es/fr/it/pt) | **172 passed**, 0 failed | 172 |
| Web production build (`next build`) | succeeded | |
| `docker compose config` (with required variables set) | valid | |

New tests: `src/modules/gst/gst.calc.spec.ts` and `gst.receipt.spec.ts`
(17 unit tests: GSTIN check character, chargeability by status/type/effective
date, CGST/SGST rounding, IGST, discounts, exempt/non-GST lines, receipt
titles and notes) and `test/restroflow-gst.e2e-spec.ts` (settings Owner-only,
invalid GSTIN/state rejected, unregistered → no tax, regular → tax invoice with
CGST 2.5 % + SGST 2.5 % and SAC on the receipt, buyer from another state →
IGST and Waiter refused, composition → bill of supply, GST reports refused to
Cashier, each role's access to each report tab, temporary password blocks
every guarded route until changed).

## Demo seed on a fresh install

A fresh database was created, the first-run Owner registered through the API,
then `node dist/src/restroflow-demo/seed-demo.js --confirm` run twice:

- Run 1 (about 60 s): 5 staff, 54 items, 36 stock items, 14 tables,
  24 customers, 39 reservations, 347 orders (333 paid, 11 cancelled,
  3 part-paid), 2 refunds, 15 approved till shifts, 70 attendance shifts,
  7 waste entries, 19 deliveries, 3 live orders.
- Run 2: “Created: nothing (already seeded)”. Repeating the whole fresh
  install gave identical counts (deterministic).
- Integrity queries all 0 (see RESTROFLOW_DEMO_DATA.md).
- Report figures equal the database totals (revenue ₹4,34,183, collected
  ₹4,36,913, refunds ₹444, outstanding ₹2,730, GST ₹0 while unregistered).
- New reports return data: GST register 333 rows, attendance 70, till shifts
  15, stock levels 36, outstanding 3, stock movements 2,547; CSV and Excel
  exports download.

## Browser walkthrough (Playwright, Chromium)

Fresh demo install, Next.js dev server, desktop 1366×860 and iPhone 13:

| Role | Result |
|---|---|
| Owner | Dashboard, Reports (all 7 tabs), Settings → Finance → Tax & GST, Menu reached. Inventory sends the Owner to the workspace (existing preset: the Owner has no inventory permission). |
| Manager, Cashier, Waiter, Chef, Kitchen staff | Sign-in with the temporary password opens a change-password dialog that cannot be closed; after changing it the dialog closes and the role's pages load: Manager dashboard/reports/team/inventory, Cashier POS/orders, Waiter tables/POS, Chef and Kitchen staff the kitchen display with the live demo tickets. Cashier, Chef and Kitchen staff are sent to their workspace from pages their role does not include (Reports, Inventory). |
| Public website | Hero, story, menu with photos, food and gallery photos, hours, reservation and takeaway buttons, no invented contact details; desktop and phone. |

Issues found by the walkthrough and fixed in 0876f8f / ce55fb5: demo staff had
no branch assigned (kitchen display empty), select boxes showed raw values
(“UNREGISTERED”), report tabs overlapped on phones, demo tables showed as “TT1”.
No console errors on the new pages. The existing dashboard logs a Base UI
`nativeButton` warning (not introduced here).

## Not verified here

- Building and running the Docker images, and data surviving a container
  restart, on the restaurant's machine (backlog B16). Commands are in
  RESTROFLOW_DEMO_DATA.md.
- Running the seed against Harsh's live database: it must be run there by the
  operator, after a backup.
- Real printers (ESC/POS GST lines are covered by unit tests only).
- A genuine GSTIN or certificate: none was invented; registered-mode bills are
  verified with a test-only, well-formed GSTIN.

## Open items

See RESTROFLOW_IMPROVEMENT_BACKLOG.md: B13 (order number date prefix in UTC),
B14 (forced password change for staff created or reset in the Staff screen,
needs a decision), B15 (no GST portal integration, not planned), B16 (Docker on
the target machine).
