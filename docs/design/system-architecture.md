# System architecture

[Documentation](../README.md) / Design

![System architecture](../assets/diagrams/architecture.svg)

RestroFlow is one server program with clear modules, one database, and small helpers for work that happens by itself. One command starts everything. This keeps the system easy to install, to understand and to back up.

## Technology

| Layer | Technology | Why |
| --- | --- | --- |
| **Staff app and website** | React 19, TypeScript 7, Tailwind CSS 4, Vite 8 | One code base for phones, tablets and computers |
| **Data in the browser** | TanStack Query, React Router | Screens load again by themselves when something changed |
| **Server** | Python 3.13, Django 6.1, Django Ninja | Mature security, typed input, a documented API |
| **Database** | PostgreSQL 18 | Transactions, locks and triggers protect the money |
| **Paper and files** | ReportLab, Segno, openpyxl, Pillow | GST bills, QR codes, Excel files and photos |
| **Running it** | Docker Compose, Gunicorn, WhiteNoise, Caddy | The same system on every computer, HTTPS by itself |
| **Checks** | Django tests, Playwright, GitHub Actions | Every push is tested on the server and in a browser |

## Modules

| Module | Responsibility | Tables |
| --- | --- | ---: |
| `people` | Accounts, roles, permissions, tabs, audit log | 8 |
| `restaurant` | Details, settings, opening hours, backups | 7 |
| `service` | Menu, tables, orders, kitchen, bookings | 17 |
| `guests` | Website, table visits, accounts, tags, ratings | 11 |
| `money` | Bills, payments, refunds, approvals, tills, online payment | 17 |
| `books` | Expenses, petty cash, budgets, bank lines, journal | 5 |
| `stock` | Items, recipes, moves, suppliers, purchasing, allergens | 26 |
| `staffing` | Working times, shifts, leave, wages | 6 |
| `regulars` | Points, gift cards, campaigns | 5 |
| `reports` | Reports, dashboard, emails, alerts | 2 |
| `devices` | Printers, customer screens, buzzers | 6 |
| `office` | Equipment, documents, notes | 5 |
| `connections` | Keys, webhooks, delivery apps, MCP | 6 |
| `phones` | Installed app, messages, blocking | 2 |
| `offline` | Work without a connection | 2 |
| **Total** | | **125** |

## How a call is handled

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser tab
    participant G as Gate
    participant M as Module
    participant D as PostgreSQL
    participant S as Other screens

    B->>G: Call with the session of this tab
    G->>G: Session, CSRF token, permission
    alt not allowed
        G-->>B: Refused, with a sentence people can read
    else allowed
        G->>M: Checked input
        M->>D: One transaction, rows locked
        D-->>M: Saved completely or not at all
        M->>D: Audit entry, live counter moves
        M-->>B: Result
        S->>D: Asks for the counter once a second
        D-->>S: It moved, so the screen loads again
    end
```

## How it is deployed

```mermaid
flowchart TB
    subgraph Restaurant["Computer of the restaurant or a server"]
        direction TB
        https["https<br/>Caddy, only with a domain"] --> app
        app["app<br/>Django and Gunicorn"]
        clock["clock<br/>reminders and releases"]
        printing["printing<br/>tickets and bills"]
        phones["phones<br/>messages to staff"]
        backup["backup<br/>copy, restore, compare"]
        db[("db<br/>PostgreSQL 18")]
        copies[/"backups folder"/]
        app --> db
        clock --> db
        printing --> db
        phones --> db
        backup --> db
        backup --> copies
    end
    staff["Staff devices"] --> https
    guests["Guest phones"] --> https
    printing --> printer["Receipt printers"]
    clock --> cloud["Payment provider, mail, S3 storage"]
```

Every container has one task and starts again by itself. The app starts after the database is healthy, and the helpers start after the app is healthy.

## Security by design

| Protection | How it works |
| --- | --- |
| **Permission on every call** | 39 permissions; each of the 566 calls is on exactly one list, and a test fails when one is missing |
| **Session for each tab** | An Owner, a Manager and a Cashier can work side by side in one browser |
| **Two-step sign-in** | Any code app, with ten recovery codes |
| **Guessing is stopped** | Passwords, PINs and codes are limited; waits grow after wrong tries |
| **Safe pages** | Strict content policy, CSRF token on every write, no framing, HTTPS with HSTS on a domain |
| **Permanent records** | 33 database triggers refuse changes to bills, payments, counts, stock moves and the audit log |
| **Secrets** | Provider keys are stored encrypted; keys for other software are stored as hashes and shown once |
| **Private by default** | The kitchen sees no prices or phone numbers; the Owner's pages show no customer list |

## Design decisions

| Decision | Benefit |
| --- | --- |
| **One program with modules** instead of many services | One thing to install, one transaction for a bill and its payment |
| **Money in whole paise** | No rounding surprises; shares always add up |
| **The server works out every total** | A changed browser cannot change a price |
| **Add, never overwrite** | Refunds, stock moves and versions are new records, so history stays true |
| **One live counter** | Every screen is up to date without a separate message server |
| **Permissions as data** | The Owner changes a role in Settings and it counts at the next click |
