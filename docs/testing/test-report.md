# Test report

[Documentation](../README.md) / Testing

RestroFlow is tested on two levels. **Server tests** check rules, permissions, money and security against a real PostgreSQL database. **Browser walkthroughs** use the finished app the way people do: they press the buttons, with a real server and database behind them.

| Check | Result on 27 December 2026 |
| --- | --- |
| **Server tests** | **864 of 864 passed** |
| **Browser walkthroughs** | **18 of 18 passed** |
| **Permission list** | 566 of 566 calls covered |
| **Translations** | 20 languages for guests and 2 for staff complete |
| **Build** | The web app builds without errors |

## Strategy

```mermaid
flowchart LR
    a([A requirement or a defect]) --> b[Server test]
    b --> c[Change]
    c --> d[Browser walkthrough]
    d --> e[Push]
    e --> f[GitHub Actions]
    f --> g[Licences]
    f --> h[Server tests]
    f --> i[Words, sums and build]
    f --> j[Walkthroughs]
    f --> k[Docker start, backup and restore]
    g & h & i & j & k --> l([Version is ready])
```

Every push to `restroflow` starts all of these checks in `.github/workflows/checks.yml`.

## Server tests by module

| Module | Tests | What they protect |
| --- | ---: | --- |
| `guests` | 155 | Website, bookings, table visits, accounts, tags |
| `money` | 140 | GST, discounts, refunds, approvals, tills, online payment |
| `stock` | 111 | Recipes, moves, batches, buying, allergens |
| `people` | 73 | Sign-in, roles, permissions, tabs, audit log |
| `devices` | 61 | Printers, customer screens, buzzers |
| `regulars` | 48 | Points, coupons, gift cards, campaigns |
| `service` | 47 | Menu, orders, tickets, tables |
| `staffing` | 32 | Working times, shifts, leave, wages |
| `connections` | 31 | Keys, webhooks, delivery apps, MCP |
| `offline` | 30 | Work without a connection |
| `demo` | 28 | The example restaurant |
| `reports` | 27 | Every report and its files |
| `restaurant` | 26 | Settings, opening hours, backups |
| `phones` | 24 | App, messages, blocking |
| `books` | 17 | Expenses, petty cash, profit, bank |
| `office` | 11 | Equipment, documents, notes |
| `restroflow` | 3 | Settings of the server |
| **Total** | **864** | |

## Browser walkthroughs

| Walkthrough | What it does |
| --- | --- |
| **foundations** | A new restaurant, from the first setup to a full team |
| **service** | Menu, order, kitchen, bill, till and the end of the day |
| **floor** | Set meals, courses, stations, floor plan, waiting list, several bills |
| **stock** | Goods are bought, cooked, sold, thrown away and counted |
| **money** | Part payments, expenses, the till, the books and every report |
| **staff** | Accounts, shift plan, clock, leave, wages, rights of one person |
| **customers** | Points, coupons, happy hours, gift cards, store credit, campaigns |
| **guests** | Website, booking, takeaway, ordering and paying at the table |
| **paying** | UPI codes, prices online, deposits, customer screen |
| **safety** | Code app, PIN on a shared tablet, audit log, copies of all data |
| **devices** | Printers, faults, the drawer, a phone with Bluetooth |
| **kiosk** | A guest orders alone and pays at the counter |
| **office** | Machines, documents and notes |
| **connections** | Orders from other software and delivery apps, messages to systems |
| **languages** | Guests and staff read every page in their language |
| **phones** | The installed app, messages, a lost phone |
| **offline** | Selling, collecting, counting and cooking without a connection |
| **tabs** | Owner, Manager, Cashier and Chef side by side in one browser |

## Measured quality

Measured on 27 December 2026 with the example restaurant (404 orders, 380 bills, 3,148 stock moves), app and database on one computer.

### Speed

Each main screen was opened eight times.

![Time to open each screen](../assets/diagrams/page-times.svg)

| Screen | Middle value | Slowest |
| --- | ---: | ---: |
| **Workspace** | 0.42 s | 0.49 s |
| **Orders** | 0.23 s | 0.27 s |
| **Dashboard** | 0.23 s | 0.29 s |
| **Customers** | 0.21 s | 0.24 s |
| **Point of Sale** | 0.20 s | 0.36 s |
| **Reservation calendar** | 0.20 s | 0.27 s |
| **Inventory** | 0.20 s | 0.24 s |
| **Menu** | 0.19 s | 0.25 s |
| **Reports** | 0.18 s | 0.24 s |
| **Kitchen Display** | 0.18 s | 0.20 s |
| **Tables** | 0.17 s | 0.30 s |

A new ticket was on the kitchen screen **0.6 seconds** after the waiter had sent it.

### Steps

A waiter sends a simple order in **four taps**: Dine-in Ordering, the table, the dish, Send to kitchen.

### Contrast

All eight looks meet WCAG AA for text and buttons. The figures of each look are in [User interface](../design/user-interface.md#2-custom-themes).

### Security

| Question | Answer |
| --- | --- |
| Can a call be forgotten? | No. The test `test_gates.py` compares all 566 calls of the server with the permission lists |
| Does the server refuse without the right? | Yes. Each call is tried by people without the right |
| Can a second tap pay twice? | No. The same key counts once |
| Can an issued bill be changed? | No. The database refuses it |

## Run the tests

```sh
cd server && python manage.py test            # server tests
cd web && npm test                            # what the screens decide and work out
cd web && npm run build && npm run e2e        # browser walkthroughs
python scripts/check_licences.py              # licences of all packages
```
