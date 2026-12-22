# RestroFlow

RestroFlow is a single-restaurant billing and management system built on
OrderRestro v1.51.0 (AGPL-3.0). This folder records what RestroFlow changes on
top of the upstream code, phase by phase. Upstream documentation elsewhere in
`docs/` still describes the inherited features.

## Branches

| Branch / tag | Purpose |
| --- | --- |
| `main` | Verified releases only. Never committed to directly. |
| `feature/restroflow-development` | All RestroFlow work. Merged into `main` after verification. |
| `orderrestro-original` | Permanent, untouched backup of upstream v1.51.0 (`f755974`). |
| tag `orderrestro-v1.51.0-original` | Same commit as the backup branch. |

## Phases

| # | Phase | Status |
| --- | --- | --- |
| 1 | Baseline and safety | Done (see [phase-1.md](phase-1.md)) |
| 2 | Roles, permissions and sign-in | Done (see [phase-2.md](phase-2.md)) |
| 3 | Single-restaurant setup, Restaurant Profile and branding | Done (see [phase-3.md](phase-3.md)) |
| 4 | Financial integrity and billing controls | Done (see [phase-4.md](phase-4.md)) |
| 5 | Role workspaces | Done (see [phase-5.md](phase-5.md)) |
| 6 | Customer ordering and dine-in guests (no customer accounts yet) | Done (see [phase-6.md](phase-6.md)) |
| 7 | Security hardening and production readiness | Done; operator steps remain (see [phase-7.md](phase-7.md), [operations.md](operations.md)) |
| 8 | Cashier shift closing with Manager approval | Done; rebuild Docker on the server (see [phase-8.md](phase-8.md)) |
| 9 | Remaining MVP: item discounts and personal limits, approval request queue, waiter reassignment, guest cancel and receipt, expense void, reports | Done (see [phase-9.md](phase-9.md)) |
| Final | Gap closing, full verification, docs and handover | Done (see [final-report.md](final-report.md), [guide.md](guide.md)) |
| Demo | System audit, GST management, seven-tab Reports, forced first-login password change, Saffron Table demo data and website (2026-12-19) | Done (see [../RESTROFLOW_SYSTEM_AUDIT.md](../RESTROFLOW_SYSTEM_AUDIT.md), [../RESTROFLOW_IMPROVEMENT_BACKLOG.md](../RESTROFLOW_IMPROVEMENT_BACKLOG.md), [../RESTROFLOW_GST.md](../RESTROFLOW_GST.md), [../RESTROFLOW_DEMO_DATA.md](../RESTROFLOW_DEMO_DATA.md), [../RESTROFLOW_VERIFICATION.md](../RESTROFLOW_VERIFICATION.md)) |
| Orders | Dine-in Ordering screen, customer website, customer accounts, online UPI and card orders (2026-12-22) | Done (see [customer-website.md](customer-website.md)) |

## Rules that apply to every phase

- Preserve existing features; retire by hiding or switching off, never by deleting data.
- Database migrations are additive.
- Financial records are never hard-deleted through the app.
- Access is decided by permissions, not by role names.
- Each phase ends with typecheck, lint, unit tests, backend e2e (real Postgres) and builds passing.
