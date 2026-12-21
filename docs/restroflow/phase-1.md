# Phase 1: baseline and safety

Completed 2026-12-16 on `feature/restroflow-development`.

## What changed

| Change | Files |
| --- | --- |
| Removed the upstream one-click updater sidecar from our compose file. It pulled `ghcr.io/raktim94/*` images and would have replaced RestroFlow with stock OrderRestro. The `updater/` source stays in the repo, unused. | `docker-compose.yml` |
| Renamed the locally built images to `restroflow-backend` / `restroflow-web`, so `docker compose pull` can never fetch upstream images over a RestroFlow build. Container names and data volumes are unchanged. | `docker-compose.yml` |
| Test staff seed: one individual login per staff role (manager, cashier, two waiters, chef) on the restaurant that already exists. Idempotent, audited, refuses to run with `NODE_ENV=production`. | `apps/backend/prisma/test-staff.ts`, `apps/backend/prisma/seed-test-staff.ts`, `apps/backend/package.json` |
| E2E test for the seed (8 tests). | `apps/backend/test/test-staff-seed.e2e-spec.ts` |
| Tracker mapping: every one of the 372 tracker rows has a Notes entry with its RestroFlow phase, current state in the code and the backend modules involved. Kept outside the repo as a project file. | `Restaurant_Role_Wise_Tracker_phase1_mapped.xlsx` |

Nothing else in the application changed. No migrations were added.

## Upgrading an existing Docker install

The `updater` container is no longer defined. Run
`docker compose up -d --build --remove-orphans` once to remove it. Data
volumes (`pg_data`, `uploads_data`, `state`) are untouched.

## Test staff

```bash
# Development / QA only, after first-run setup has created the owner.
TEST_STAFF_PASSWORD='choose-8+-chars' pnpm --filter @nodedr-restaurant/backend seed:test-staff
# Inside Docker:
docker compose exec -e TEST_STAFF_PASSWORD='...' backend npx ts-node prisma/seed-test-staff.ts
```

Accounts: `manager@`, `cashier@`, `waiter1@`, `waiter2@`, `chef@restroflow.test` (renamed to `kitchen@restroflow.test` in phase 2).
Without `TEST_STAFF_PASSWORD` a random password is generated and printed once.
`TEST_STAFF_RESET=true` resets the passwords of existing test accounts.
Roles are the current OrderRestro system roles (RESTAURANT_MANAGER, CASHIER,
WAITER, CHEF); phase 2 reshapes them.

## Baseline (untouched OrderRestro code, Node 22, Postgres 16)

| Check | Result |
| --- | --- |
| Typecheck (all packages) | Pass |
| Lint (all packages) | Pass |
| Backend unit tests | 1,032 passed, 13 skipped (127 suites) |
| Web unit tests | 149 passed |
| Backend e2e, real Postgres, every opt-in flag on | 644 passed (72 suites) |
| First-run setup e2e on an empty database | 5 passed |
| Production builds (backend, web) | Pass |
| `prisma migrate deploy` on an empty database | All 105 migrations apply |

After the phase 1 changes: typecheck, lint, unit tests and builds pass, and the
new seed e2e suite passes (8 tests).

Note: the generated Prisma client must exist before typecheck
(`pnpm --filter ./packages/types build && pnpm --filter ./apps/backend exec prisma generate`),
as the CI workflow does.

## Fresh-instance check

On an empty database: migrations applied, setup status reported
`setupTokenRequired`, first-run setup created the owner, a second setup attempt
was refused (403), the test staff seed created five accounts, each signed in
with its own identity and role, and in the browser the waiter landed on the POS
and the owner on the dashboard.

Run natively (Node + Postgres), not through `docker compose`, because this
build environment has no Docker daemon. The compose file was validated with
`docker compose config`.

## Known limitations carried into later phases

- Settings > Updates still checks upstream GitHub releases and may say a newer
  OrderRestro version exists; it cannot apply it. Retired in phase 3 (branding).
- The upstream `.env` from the original zip contains real secrets and must be
  replaced with new values (`openssl rand -hex 32`) before go-live. It was never
  committed.
- `packaging/`, `casaos/` and `mobile/demo` compose files still reference
  upstream images. They are not used by the RestroFlow Docker setup.
