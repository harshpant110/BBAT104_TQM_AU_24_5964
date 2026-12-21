# RestroFlow final handover (2026-12-19)

Branch `feature/restroflow-development`. Nothing is merged into `main`. The
`orderrestro-original` branch and the `orderrestro-v1.51.0-original` tag are
untouched. AGPL-3.0 and OrderRestro attribution are kept. How to run it:
[guide.md](guide.md). Operations: [operations.md](operations.md).

## 1. Already implemented (phases 1-9)

These are documented in phase-1.md to phase-9.md:

- Roles and permissions, with retired roles migrated.
- Single restaurant, enforced by the database.
- Restaurant Profile and the public website.
- Void-only finance, refunds, cancel limits and FY invoice numbers.
- Role workspaces and the bill handoff.
- QR shared tab, website takeaway and booking.
- Security hardening: idle timeout, sessions ended on credential changes, secret rotation, backup and restore.
- Cashier till shifts with Manager approval.
- Item discounts and personal limits, the approval queue with a PIN fast path, and waiter reassignment.
- Guest cancel and receipt, expense void, and the cancellation and discount reports.

## 2. Implemented in this final pass

- **Kitchen data leak fixed (739ea06).** Kitchen tickets and incoming orders were sending item prices, line totals, discounts and the customer's phone to the kitchen screens. They now send only what the kitchen needs.
- **Guest count in POS (763aa2e).** New dine-in orders can record the number of guests.
- **Delivery tab hidden in POS.** Delivery is out of scope. The tab still appears for an existing delivery order, so old orders can still be handled.
- **Route-guard test.** It fails if any API route is reachable without sign-in, unless that route is on a reviewed list of 44 public routes.
- **Role matrix and workflow e2e.** Covers 30 "can / cannot" tracker rows. It also covers Manager menu, modifiers, GST rate, availability, tables, waiter assignment, order search, cancel with reason, staff deactivation and audit-log filters.
- **Docs.** Added the handbook (guide.md) and this report, and updated the README and ROADMAP.

## 3. Removed or disabled scope (nothing deleted)

- **Customer accounts.** Upstream had no customer sign-in. No OTP, email or SMS sign-in was added.
- **Delivery.** The Delivery role is retired, and the POS Delivery tab and delivery screens are hidden.
- **Updater.** The self-updater container and Docker socket are removed from compose.
- **Restaurants.** A second restaurant or branch is refused by the database. Sign-up closes after the first Owner.
- **Upstream marketing.** The marketing landing page was replaced by the restaurant website. The upstream install paths are documented as unsupported.

## 4. Deferred

- Customer accounts and order history.
- Online payment gateway checkout.
- Delivery and aggregator integration.
- HTTPS on a public server.
- A server-generated PDF (the browser's "Save as PDF" is used).
- An automated end-to-end test of live socket delivery (tracker ALL-012).

## 5. Migrations

15 RestroFlow migrations, `20261216000000_restroflow_roles_emergency_access` to `20261218300000_restroflow_expense_void`. All are additive. None were added in this final pass.

- **Fresh database:** all migrations apply cleanly.
- **Upgrade:** an original OrderRestro v1.51.0 database with seeded orders and payments upgrades through all 15 migrations. The orders checksum was identical before and after, and a re-run reports nothing pending.
- **Schema drift:** only the known upstream line (`branch_courses.updatedAt` default).

## 6. Security improvements in this pass

- Kitchen screens no longer receive prices or customer phone numbers.
- Every unauthenticated route is now on a reviewed allowlist, enforced by a test.
- Scans:
  - Web bundle: no secrets or database URLs found.
  - `pnpm audit --prod`: 2 moderate `semver` ReDoS advisories, in jsonwebtoken and babel. Neither parses user input; left as is.

## 7. Test counts (all on the final code)

| Suite | Result |
|---|---|
| Backend unit (jest) | 133 suites, 1,102 passed, 13 skipped (opt-in) |
| Backend e2e, fresh DB | 87 suites, 817 passed |
| First-run e2e (empty DB) | 5 passed |
| Web unit | 166 passed |
| Staff i18n parity (en, es, fr, it, pt) | 5 passed |
| TypeScript, backend and web | 0 errors |
| ESLint | 0 errors (backend 15 warnings, web 2 warnings, all from before this pass) |
| Builds | `nest build` and `next build` succeed |

## 8. Browser results (Playwright, Chromium)

46 of 46 checks passed:

- **Public website** at desktop (1366 px) and mobile (390 px): Staff login is present and there is no SaaS pricing or sign-up.
- **Guest pages on mobile:** takeaway, booking and QR table ordering.
- **Staff workspaces:** Owner, Manager, Cashier, Waiter and Kitchen, each on desktop and mobile. All pages showed no horizontal overflow and no page errors.
- **Cross-role flow:**
  1. The waiter creates a dine-in order with a guest count.
  2. The kitchen moves it to Ready on the KDS.
  3. The waiter asks for the bill.
  4. The cashier takes it from the queue and settles it by UPI. The order is paid and the guest count is stored.
- **POS:** menu search and categories work, and the Delivery tab is hidden.

Phase 9 already walked through these screens (13 of 13): approval queue, kitchen availability, Owner periods, My profile, expense void, Spanish guest cancel and Spanish booking page.

## 9. Docker results

- `docker compose config` is valid with three services: postgres, backend and web.
- Healthchecks are defined for all three.
- There is no updater service and no `docker.sock` mount.
- The web port binds to `${HOST_BIND:-0.0.0.0}:${HOST_PORT:-1995}`.

**Not verified here.** Image builds fail in this environment because its network blocks `dl-cdn.alpinelinux.org` (`apk add` exits with code 3). So the build, healthy status, automatic migrations on start and volume persistence must be checked on your machine. On 2026-12-17 you confirmed the phase 7 images built and ran healthy on your Ubuntu machine.

## 10. Known defects

None open from the tests and walkthrough above.

Limitations are listed in [guide.md](guide.md#known-limitations).

## 11. Deploy commands (on your Ubuntu machine)

```bash
cd ~/restroflow            # your existing checkout
docker compose exec -T postgres pg_dump -U nodedr -Fc nodedr_restaurant > ~/restroflow-before-final.dump   # or scripts/restroflow/backup.sh
git fetch origin && git checkout feature/restroflow-development && git pull --ff-only
docker compose up -d --build
docker compose ps                      # all three healthy
docker compose logs backend | grep -iE "migration|error" | tail -20
```

Do not use `docker compose down -v`. It deletes the database volume.

## 12. Steps only you can do

1. Run the commands above and confirm all three services are healthy. Then sign in as each role.
2. Owner: in Settings, decide whether cash payments need an open till shift (on by default).
3. Owner: fill in the Restaurant Profile (logo, hours, photos, allergen data) and turn on website takeaway and booking if wanted.
4. Schedule `scripts/restroflow/backup.sh` with an off-machine copy, and rehearse a restore once (see operations.md).
5. Before any internet exposure, set up HTTPS as described in operations.md.
6. When satisfied, review the branch and decide on merging to `main` yourself.
