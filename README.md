<p align="center">
  <img src="docs/assets/diagrams/banner.svg" alt="RestroFlow, restaurant billing and management from the first order to the last report" width="100%">
</p>

<p align="center">
  <img alt="Python 3.13" src="https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white">
  <img alt="Django 6.1" src="https://img.shields.io/badge/Django-6.1-092E20?logo=django&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white">
  <img alt="TypeScript 7" src="https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white">
  <img alt="PostgreSQL 18" src="https://img.shields.io/badge/PostgreSQL-18-4169E1?logo=postgresql&logoColor=white">
  <img alt="Docker Compose" src="https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#quality-goal-q03-improve-usability">Quality goal Q03</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#tests">Tests</a>
</p>

RestroFlow runs one restaurant on one system. Guests order at the table, for takeaway or book online; waiters and the kitchen work on live screens; the cashier issues correct GST bills; and the Owner sees the whole business on one page.

It was built for the course **BBAT104, Fundamentals of Total Quality Management**, with quality goal **Q03, Improve Usability**. Every improvement is measured.

![Dashboard](docs/assets/screenshots/dashboard.webp)

## Results

| | | |
| :---: | :---: | :---: |
| **4 taps**<br>to send an order | **0.6 s**<br>until the kitchen sees it | **0.5 s**<br>at most to open a main screen |
| **871 of 871**<br>server tests passed | **34 of 34**<br>defects corrected | **-77.9 %**<br>risk in the FMEA |
| **567 of 567**<br>calls with a permission | **8 looks**<br>all with WCAG AA contrast | **20 languages**<br>for guests |

How they were measured: [test report](docs/testing/test-report.md#measured-quality) and [FMEA](docs/tqm/fmea.md).

## What it does

| Area | Functions |
| --- | --- |
| **Ordering** | Point of sale, dine-in ordering, takeaway, QR and NFC ordering at the table, kiosk |
| **Kitchen** | Live tickets by station, priorities, holds, sold-out dishes, preparation times |
| **Tables** | Floor plan, live board, waiting list, bookings, reservation calendar, deposits |
| **Billing** | GST invoices, discounts, split bills, part payments, refunds with credit notes, UPI codes |
| **Cash** | Till shifts, counts approved by a second person, day closing, petty cash |
| **Stock** | Recipes, batches, waste, production, suppliers, purchasing, counts |
| **Staff** | Six roles, 39 permissions, attendance, shift plan, leave, wages |
| **Guests** | Website, accounts, points, gift cards, coupons, ratings |
| **Business** | Dashboard, seven report groups as Excel, PDF and CSV, profit and loss, budgets |
| **Safety** | Audit log, approvals, tested backups, two-step sign-in, work without a connection |

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screenshots/point-of-sale.webp" alt="Point of Sale with photos of the dishes"><br><b>Point of Sale</b></td>
    <td width="50%"><img src="docs/assets/screenshots/kitchen-display.webp" alt="Kitchen Display with live tickets"><br><b>Kitchen Display</b></td>
  </tr>
  <tr>
    <td><img src="docs/assets/screenshots/live-tables.webp" alt="Live tables with their state"><br><b>Live tables</b></td>
    <td><img src="docs/assets/screenshots/reports.webp" alt="Reports with key figures and charts"><br><b>Reports</b></td>
  </tr>
  <tr>
    <td><img src="docs/assets/screenshots/website-home.webp" alt="Website of the restaurant"><br><b>Website for guests</b></td>
    <td><img src="docs/assets/screenshots/website-takeaway.webp" alt="Ordering takeaway on the website"><br><b>Online ordering</b></td>
  </tr>
</table>

![RestroFlow on phones](docs/assets/screenshots/phones.webp)

## Quality goal Q03: Improve Usability

| Feature | In RestroFlow |
| --- | --- |
| **Dark mode** | Midnight Dark from the start, light with one tap |
| **Custom themes** | Five colour themes in eight looks, kept with each account |
| **Dashboard overview** | A dashboard for the business and a start page for each role |
| **Search filters** | On orders, menu, guests, stock, recipes and reports |
| **Calendar** | Bookings and guests by month, week and day |

![The eight looks of RestroFlow](docs/assets/screenshots/themes.webp)

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) and Git.

```sh
git clone https://github.com/harshpant110/BBAT104_TQM_AU_24_5964.git restroflow
cd restroflow
cp .env.example .env                          # fill in SECRET_KEY and POSTGRES_PASSWORD
docker compose up --build --detach --wait
docker compose logs app                       # shows the setup token
```

Open <http://localhost:8000/staff/>, type the setup token and create the Owner. The website for guests is at <http://localhost:8000/>.

**To look around first**, fill the empty system with an example restaurant:

```sh
docker compose exec app python manage.py fill_demo
docker compose exec app python manage.py assign_menu_photos
```

Never run `docker compose down --volumes`: it deletes the database. More in the [installation guide](docs/guides/installation.md).

## How it is built

![System architecture](docs/assets/diagrams/architecture.svg)

| Folder | What is in it |
| --- | --- |
| [`server`](server) | The server: 15 modules in Python and Django |
| [`web`](web) | The staff app and the website in React and TypeScript |
| [`deploy`](deploy) | Backup, restore and printers by USB |
| [`docs`](docs) | The documentation |
| [`scripts`](scripts) | The licence check |

## Documentation

Click a title to see what is inside. The complete list is in [docs](docs/README.md).

### Project

<details>
<summary><b>Project report</b>: The whole project in one document</summary>
<br>

Abstract, introduction, review of TQM concepts, method, results, conclusion, references and abbreviations. The place to begin for a review.

| | Before | After |
| --- | ---: | ---: |
| Sum of all risk numbers | 8,577 | 1,896 |
| Risks of 200 points or more | 11 | 0 |
| Highest risk number | 360 | 96 |

**[Open: Project report](docs/project/project-report.md)**

</details>

<details>
<summary><b>Project scope</b>: Purpose, objectives and functions</summary>
<br>

Five objectives, all functions by area, the five features of Q03, and which document belongs to which course review.

**[Open: Project scope](docs/project/scope.md)**

</details>

<details>
<summary><b>Software Requirements Specification</b>: 51 functional and 10 non-functional requirements</summary>
<br>

Users, use cases, requirements with their priority, interfaces and acceptance. Each requirement names the test that proves it.

| Example | Requirement | Verified by |
| --- | --- | --- |
| FR-13 | Send each dish to the ticket of its kitchen station, once, also after a double tap | `service` |
| FR-28 | Issue GST invoices with numbers that have no gaps | `money` |
| NFR-06 | Every call of the server is on the permission list | 567 of 567 |

**[Open: Software Requirements Specification](docs/project/srs.md)**

</details>

### Design

<details>
<summary><b>System architecture</b>: Modules, technology, deployment, security</summary>
<br>

One server program with 15 modules, one PostgreSQL database and small helpers. With diagrams of a call and of the deployment, and the reasons for each decision.

**[Open: System architecture](docs/design/system-architecture.md)**

</details>

<details>
<summary><b>Process flowcharts</b>: Twelve processes from the order to the backup</summary>
<br>

Order at the table, kitchen, bill and payment, approvals, booking, takeaway, till and day closing, purchasing, sign-in, work without a connection, backup.

```mermaid
flowchart LR
    a([Guests arrive]) --> b[Order] --> c[Kitchen cooks] --> d[Waiter serves] --> e[GST bill] --> f[Payment] --> g([Stock, points and reports are up to date])
```

**[Open: Process flowcharts](docs/design/process-flowcharts.md)**

</details>

<details>
<summary><b>Data flow diagrams</b>: Levels 0, 1 and 2</summary>
<br>

The system in its surroundings, its six main processes, and billing in detail, with all data stores.

**[Open: Data flow diagrams](docs/design/data-flow.md)**

</details>

<details>
<summary><b>Database design</b>: ER diagrams and all 126 tables</summary>
<br>

Orders, bills, stock and people as ER diagrams, the principles behind them, and the 31 tables whose records the database itself protects.

```mermaid
erDiagram
    TABLE ||--o{ ORDER : serves
    ORDER ||--|{ ORDER_LINE : contains
    DISH ||--o{ ORDER_LINE : "is ordered as"
    ORDER ||--o{ TICKET : sends
    ORDER ||--o{ BILL : "is billed by"
    BILL ||--o{ PAYMENT : "is paid by"
```

**[Open: Database design](docs/design/database-design.md)**

</details>

<details>
<summary><b>User interface and Q03</b>: Dark mode, themes, dashboard, search, calendar</summary>
<br>

The five features of the quality goal with pictures, the principles of the screens, and the contrast of all eight looks.

![Reservation calendar](docs/assets/screenshots/reservation-calendar.webp)

**[Open: User interface and Q03](docs/design/user-interface.md)**

</details>

<details>
<summary><b>Roles and permissions</b>: Six roles and 39 permissions</summary>
<br>

The menu of each role, the full table of permissions, and how the server checks a right.

| Role | Main work |
| --- | --- |
| Owner | Finance, reports, limits, roles |
| Manager | Floor, menu, stock, staff, approvals |
| Cashier | Bills, payments, own till |
| Waiter | Own tables and orders |
| Chef and kitchen staff | Tickets, sold-out dishes, allergens |

**[Open: Roles and permissions](docs/design/roles-and-permissions.md)**

</details>

<details>
<summary><b>Business rules</b>: 108 rules, the specification of the code</summary>
<br>

What happens in every situation: orders, kitchen, tables, bills, GST, payments, guests, stock, allergens, accounting, staff and backups.

**[Open: Business rules](docs/design/business-rules.md)**

</details>

### Quality management

<details>
<summary><b>Voice of the Customer</b>: 18 stakeholders, 54 statements, House of Quality</summary>
<br>

What each group of people needs, in their words, the 16 needs behind it, and how the House of Quality turns them into technical answers.

| Who | What they say |
| --- | --- |
| Waiter | “I need to take an order in very few taps.” |
| Cashier | “If I press Pay twice, the guest must not pay twice.” |
| Customer | “I have a nut allergy. Tell me honestly what is in the dish.” |

**[Open: Voice of the Customer](docs/tqm/voice-of-customer.md)**

</details>

<details>
<summary><b>SIPOC</b>: The core process on one page</summary>
<br>

Suppliers, inputs, process, outputs and customers, from the order to the payment, and what must be right at each step.

![SIPOC diagram](docs/assets/diagrams/sipoc.svg)

**[Open: SIPOC](docs/tqm/sipoc.md)**

</details>

<details>
<summary><b>CTQ tree</b>: From needs to figures that can be measured</summary>
<br>

Nine requirements with their targets and results. All targets are met.

![Critical-to-Quality tree](docs/assets/diagrams/ctq-tree.svg)

**[Open: CTQ tree](docs/tqm/ctq.md)**

</details>

<details>
<summary><b>FMEA</b>: 54 risks before and after the controls</summary>
<br>

Every failure with its effect, cause, ratings and control. The sum of all risk numbers went down by 77.9 %.

![FMEA before and after](docs/assets/diagrams/fmea-rpn.svg)

**[Open: FMEA](docs/tqm/fmea.md)**

</details>

<details>
<summary><b>Defect log and checksheets</b>: 34 defects found, 34 corrected</summary>
<br>

Each defect with its module, cause, severity and correction, and the test that keeps it closed. Two checksheets count them by cause and by module.

**[Open: Defect log and checksheets](docs/tqm/defect-log.md)**

</details>

<details>
<summary><b>Pareto analysis</b>: Three causes carry 80 % of the impact</summary>
<br>

The defects counted by frequency and weighted by severity, and what was done about the vital few.

![Pareto chart](docs/assets/diagrams/pareto-impact.svg)

**[Open: Pareto analysis](docs/tqm/pareto.md)**

</details>

<details>
<summary><b>Fishbone diagrams</b>: Causes of billing errors and lost time</summary>
<br>

Two Ishikawa diagrams with the answer to each main cause, and the five whys of one defect.

![Fishbone diagram](docs/assets/diagrams/fishbone-billing.svg)

**[Open: Fishbone diagrams](docs/tqm/fishbone.md)**

</details>

<details>
<summary><b>PDCA log and Poka-Yoke</b>: Five rounds of improvement</summary>
<br>

What was planned, done, checked and kept in each round, twelve mistakes that the design prevents, and the TQM principles in the project.

![PDCA cycle](docs/assets/diagrams/pdca.svg)

**[Open: PDCA log and Poka-Yoke](docs/tqm/pdca.md)**

</details>

### Testing

<details>
<summary><b>Test report</b>: 871 server tests and 18 browser walkthroughs</summary>
<br>

Strategy, results by module, what each walkthrough does, and the measured speed, steps, contrast and security.

![Time to open each screen](docs/assets/diagrams/page-times.svg)

**[Open: Test report](docs/testing/test-report.md)**

</details>

### Guides

<details>
<summary><b>Installation</b>: From an empty computer to the first order</summary>
<br>

Docker, settings, the first Owner, an own domain with HTTPS, updates, and how to work on the code.

**[Open: Installation](docs/guides/installation.md)**

</details>

<details>
<summary><b>User manual</b>: The daily work of each role, with pictures</summary>
<br>

Waiter, kitchen, cashier, Manager, Owner and guests, step by step.

![Waiter workspace](docs/assets/screenshots/waiter-workspace.webp)

**[Open: User manual](docs/guides/user-manual.md)**

</details>

<details>
<summary><b>Operations</b>: Backups, printers, kiosk, phones</summary>
<br>

The services, backup and restore, receipt printers, scanner, table buzzers and tags, the app on phones, and work without a connection.

**[Open: Operations](docs/guides/operations.md)**

</details>

<details>
<summary><b>Demo guide</b>: A demonstration in ten minutes</summary>
<br>

The example restaurant, who is who, a plan in seven steps, and answers to questions that may come.

**[Open: Demo guide](docs/guides/demo-guide.md)**

</details>

<details>
<summary><b>Integrations</b>: Keys, webhooks, delivery apps, MCP</summary>
<br>

How other software reads the menu, sends orders, makes bookings and gets signed messages.

**[Open: Integrations](docs/guides/integrations.md)**

</details>

<details>
<summary><b>Credits and licences</b>: Software, typefaces and photos by others</summary>
<br>

Every part that was made by somebody else, with its licence.

**[Open: Credits and licences](docs/credits.md)**

</details>

## Tests

| Check | Result on 27 December 2026 |
| --- | --- |
| **Server tests** | 871 of 871 passed |
| **Browser walkthroughs** | 18 of 18 passed |

```sh
cd server && python manage.py test            # rules, money, permissions, security
cd web && npm run build && npm run e2e        # the finished app in a real browser
```

Every push to `restroflow` runs them on GitHub, together with the licence check, a start with Docker, and a backup that is put back. More in the [test report](docs/testing/test-report.md).

## Credit

**RestroFlow by Harsh Pant**, Amrapali Institute of Technology and Sciences, Haldwani, session 2026-27.

Software, typefaces and photos made by others are named in [credits and licences](docs/credits.md).
