# RestroFlow handbook

RestroFlow is a restaurant billing and management system for **one restaurant**,
built on Nodedr OrderRestro v1.51.0 (AGPL-3.0-only, see `LICENSE`, `COPYRIGHT`,
`NOTICE`). It has two parts: the restaurant's public website, and a staff app
where each role gets its own workspace.

Deploying, secrets, backups and restore are in [operations.md](operations.md).

## Install and run (Docker Compose, localhost)

Needs Docker with the Compose plugin, on Linux, macOS or Windows.

```bash
git clone https://github.com/harshpant110/BBAT104_TQM_AU_24_5964.git restroflow
cd restroflow
git checkout feature/restroflow-development
cp .env.example .env && chmod 600 .env
# Replace every placeholder in .env with: openssl rand -hex 32
docker compose up -d --build
docker compose ps            # postgres, backend and web should all be "healthy"
docker compose logs backend | grep -i "setup token"   # first run only
```

Open http://localhost:1995. The first visit asks for the setup token and
creates the Owner account. After that, sign-up is closed.

Upgrading keeps your data: back up (see operations.md), then
`git pull && docker compose up -d --build`. The backend applies new database
migrations when it starts. Never run `docker compose down -v`: `-v` deletes the
database volume.

The stack has three containers (`postgres`, `backend`, `web`). There is no
self-updater container and nothing mounts the Docker socket.

## Environment variables

`.env.example` lists them all. The ones you must set are `POSTGRES_PASSWORD`,
`JWT_SECRET` and `INTEGRATION_SECRET_KEY`. Security-related settings
(`COOKIE_SECURE`, `HOST_BIND`, `HOST_PORT`, `TRUST_PROXY`,
`STAFF_IDLE_TIMEOUT_MINUTES`) are explained in operations.md.

## Database migrations

All schema changes are Prisma migrations in `apps/backend/prisma/migrations`.
They run automatically on backend start (`prisma migrate deploy`). RestroFlow
adds 15 migrations, all prefixed `restroflow_`. They only add tables, columns,
defaults, indexes and triggers. No existing column or row is dropped. The
triggers:

- refuse a second restaurant or branch (single restaurant), and
- make cashier till counts immutable.

Verified: a fresh database, and an original OrderRestro v1.51.0 database with
data, both migrate cleanly. The data was unchanged after the upgrade.

## Roles and what they can do

RestroFlow has six staff roles: Owner, Manager, Cashier, Waiter, Chef and
Kitchen staff. Access is checked on the server by permission, not by role name.
The Owner can adjust a role's permissions in Settings → People → Roles &
permissions; no new role can be created and role names are fixed. Some locked
permissions cannot be removed. The Owner does not clock in or request leave.

| Role | Main screens | Can | Cannot |
|---|---|---|---|
| **Owner** | Owner workspace, Reports, Accounting, Team, Settings, Audit log, Website | Revenue (today, 7 days, month, custom), P&L and GST, till and settlement history, shortages and overages, staff and personal discount limits, critical settings, void bills, approve refunds, cancellations and expenses, emergency access (time-limited, audited) | Take orders, use the kitchen display, assign tables, manage reservations, see customer lists (these are operational) |
| **Manager** | Manager workspace, POS, Orders, Tables, Menu, Inventory, KDS, Reservations, Reports | Run the floor, approval queue (discounts above limit, cancel after KOT), change the waiter on a table or order, refunds, day closing, approve till counts, menu, stock, operational reports | P&L, payroll, roles, critical settings, create Owner or Manager accounts |
| **Cashier** | Cashier workspace, POS, bill-request queue | Billing, cash, UPI, card, split and part payments, item and bill discounts within a personal limit, ask for approval above it, refunds, open and count own till, settlement summary and CSV, print or save bill as PDF | Approve own till count, change policies, inventory, kitchen |
| **Waiter** | Waiter workspace, POS, Tables | Own and assigned tables, create and edit orders, guest count, notes and modifiers, send KOT, follow kitchen progress, mark served, ask for the bill, ask a manager to cancel | Take payments, give discounts, see other waiters' orders, reports, prices or tax settings |
| **Chef** | Kitchen display, Kitchen workspace, Allergen management | Everything Kitchen staff do, plus keep allergen declarations of dishes and recipes up to date (drafts are never marked verified automatically) | See prices, customer phone, bills, payments, reports or payroll; verify allergen declarations |
| **Kitchen staff** | Kitchen display, Kitchen workspace | Accept, start, ready and serve tickets, hold, priority, mark dishes unavailable, waste | See prices, customer phone, bills, payments, reports or payroll |

Guests (no account) use the public website, QR table ordering, takeaway
ordering and tracking, booking, and signed links to manage a booking, cancel a
waiting takeaway order or print its receipt.

Retired upstream roles (Administrator, Bartender, Accountant, Inventory
manager, Stock journal manager, Delivery staff) cannot be given to anyone.
Existing accounts on them move to the matching role automatically
(Administrator, Inventory and Stock journal manager to Manager, Accountant to
Cashier, Bartender to Kitchen staff). Delivery staff accounts stay on their
retired role and are listed under Settings → People → Roles & permissions so
the Owner can move them. Details: [roles-and-settings.md](roles-and-settings.md).

## Main workflows

1. **Dine-in.** The Manager assigns tables to waiters. The waiter opens the
   table in POS, adds items with notes, modifiers and guest count, and sends
   them to the kitchen. The kitchen moves the ticket to Ready, and the waiter
   is notified. The waiter marks it served and asks for the bill. A cashier
   takes the bill from the queue (only one cashier can take it) and settles it,
   in one payment or several.
2. **Takeaway.** Staff create takeaway orders in POS. Guests order on
   `/takeaway` if the Owner turned it on. These orders use the same kitchen and
   billing flow. Guests follow their order on a signed status link, where they
   can cancel before the kitchen accepts it or print the receipt once it is paid.
3. **QR dine-in.** Each table has a QR code. Guests on one table share a tab.
   The Owner can require the waiter to confirm the first QR order.
4. **Discounts and cancellations.** A discount within the cashier's personal
   limit applies at once. A bigger discount goes to the approval queue, or a
   Manager enters a PIN on the spot. Cancelling after the KOT is sent needs a
   Manager, and every cancellation needs a reason.
5. **Money is never deleted.** Paid bills are voided with a reason, never
   deleted. Refunds are separate records. Expenses are voided, not deleted.
   Every sensitive action is in the audit log.
6. **Till.** By default cash needs an open till shift (the Owner can turn this
   off). The cashier counts the till. The server works out the expected cash.
   A Manager approves or rejects the count, and the Owner reviews shortages and
   overages. The Manager closes the day.

## Known limitations

- No customer accounts, customer sign-in or one-time codes. Guests use signed
  links (decision 2026-12-16).
- No online payment gateway is verified. Payments are taken by the cashier.
- No delivery role and no Swiggy/Zomato integration (future scope).
- HTTPS is not set up by default. Use the reverse-proxy recipe in
  operations.md before exposing the app outside the local network.
- "Download PDF" uses the browser's print dialog (Save as PDF). The server does
  not generate PDF files.
- The approval queue refreshes every 15 seconds. It does not update instantly.
- Two moderate `semver` advisories in build-time and JWT dependencies. Neither
  parses user input.
- Docker images were not built in the development environment (its network
  blocks the Alpine package mirror). Build and health checks must be run on
  the target machine.
- The upstream install paths (`casaos/`, `packaging/`, quickstart scripts) are
  not supported. They install stock OrderRestro images.
