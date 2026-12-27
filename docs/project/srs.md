# Software Requirements Specification (SRS)

[Documentation](../README.md) / Project

## 1. Introduction

### 1.1 Purpose

This document says what RestroFlow does, for whom, and how each requirement is verified. It is written for the course reviewers, for the restaurant, and for everybody who works on the code.

### 1.2 Product in one paragraph

RestroFlow is a web application for one restaurant. Staff use it on phones, tablets and computers; guests use the restaurant's own website, the QR code on their table or a kiosk. All of them work on one database, so an order that a guest sends from a phone is on the kitchen screen, on the bill and in the reports without being typed again.

### 1.3 Source of the requirements

The requirements come from a tracker with 372 role-wise entries (Owner, Manager, Cashier, Waiter, Chef, Customer and common), from the [Voice of Customer](../tqm/voice-of-customer.md) and from the [risk analysis](../tqm/fmea.md). The detailed rules behind each function are in the [business rules](../design/business-rules.md).

### 1.4 Terms

| Term | Meaning |
| --- | --- |
| **KOT, ticket** | Kitchen order ticket: what one kitchen station has to cook |
| **KDS** | Kitchen display, the screen that shows the tickets |
| **POS** | Point of sale, the screen where orders are taken |
| **Till** | The cash of one cashier during one shift |
| **Credit note** | The document of a refund; the first bill stays as it is |
| **GSTIN** | Registration number for the Goods and Services Tax |

## 2. Overall description

### 2.1 Users

| User | Main work |
| --- | --- |
| **Owner** | Finance, reports, critical settings, permissions, sensitive approvals |
| **Manager** | Runs the floor, menu, stock, staff, offers and approvals |
| **Cashier** | Orders, bills, payments, refunds, own till, customers |
| **Waiter** | Own tables and orders, sends to the kitchen, asks for the bill |
| **Chef** | Kitchen display, availability of dishes, allergen statements, production |
| **Kitchen staff** | Kitchen display, preparation, waste |
| **Guest** | Menu, table ordering, takeaway, booking, bill, account |

### 2.2 Use cases

```mermaid
flowchart LR
    Guest([Guest])
    Waiter([Waiter])
    Kitchen([Chef and kitchen staff])
    Cashier([Cashier])
    Manager([Manager])
    Owner([Owner])

    subgraph RestroFlow
        A(Order at the table or for takeaway)
        B(Book a table)
        C(Take an order)
        D(Cook and mark ready)
        E(Issue the GST bill)
        F(Take a payment)
        G(Approve discounts and refunds)
        H(Manage menu, stock and staff)
        I(See reports and profit)
        J(Set roles, limits and settings)
        K(Read the audit log)
    end

    Guest --> A & B
    Waiter --> C
    Kitchen --> D
    Cashier --> C & E & F
    Manager --> C & G & H
    Owner --> G & I & J & K
```

### 2.3 Operating environment

| Part | Requirement |
| --- | --- |
| **Server** | Any computer with Docker: Linux, Windows or macOS |
| **Browser** | A current Chrome, Edge, Firefox or Safari |
| **Screens** | From a phone 390 px wide to a large monitor |
| **Printer** | Receipt printers with 58 or 80 mm paper on the network, by USB, on Windows or by Bluetooth |

## 3. Functional requirements

Priority: **M** must, **S** should. "Verified by" names the server test folder and the browser walkthrough; both run on every push, see the [test report](../testing/test-report.md).

### 3.1 Accounts, roles and access

| ID | The system shall | Priority | Verified by |
| --- | --- | :---: | --- |
| FR-01 | create the first Owner with a setup token that only the server's log shows | M | `people`, foundations |
| FR-02 | sign people in with username, email or phone number and a password | M | `people`, foundations |
| FR-03 | give each of the six roles its own permissions, which the Owner can change | M | `people`, foundations |
| FR-04 | refuse on the server every call that is not explicitly allowed | M | `people` (gate tests) |
| FR-05 | keep a separate sign-in for each browser tab, so several people can work at one computer | M | `people`, tabs |
| FR-06 | offer PIN sign-in on shared devices and a code app as a second step | S | `people`, safety |
| FR-07 | end a session after 30 quiet minutes and at the latest after 12 hours | M | `people`, tabs |
| FR-08 | record every sensitive action in an audit log that nobody can change | M | `people`, foundations |
| FR-09 | lend the Owner named operational permissions for up to four hours, with a reason | S | `people`, service |

### 3.2 Menu, orders and kitchen

| ID | The system shall | Priority | Verified by |
| --- | --- | :---: | --- |
| FR-10 | create, show, change and remove categories, dishes, options and set meals, with photos and hours | M | `service`, floor |
| FR-11 | import a menu from Excel or CSV after showing every line | S | `service`, floor |
| FR-12 | take dine-in and takeaway orders with search, categories, notes, seats and allergies | M | `service`, service |
| FR-13 | send each dish to the ticket of its kitchen station, once, also after a double tap | M | `service`, service |
| FR-14 | show live tickets as new, accepted, preparing and ready, with their waiting time | M | `service`, service |
| FR-15 | let the kitchen hold, prioritise, refuse and plan tickets | S | `service`, floor |
| FR-16 | mark a dish as sold out on every menu at once | M | `service`, service |
| FR-17 | ask for a reason and a Manager when something is cancelled after it went to the kitchen | M | `service`, service |
| FR-18 | split, join and move orders without losing what the kitchen is doing | S | `money`, floor |

### 3.3 Tables, bookings and guests

| ID | The system shall | Priority | Verified by |
| --- | --- | :---: | --- |
| FR-19 | show a floor plan and a live board with the state of every table | M | `service`, floor |
| FR-20 | take bookings from the website and from staff with the same free times | M | `guests`, guests |
| FR-21 | show the bookings of a month, a week or a day in a calendar | M | `guests`, guests |
| FR-22 | keep a waiting list and give a table to one party only | S | `service`, floor |
| FR-23 | let guests order at the table by QR code or NFC tag without an account | M | `guests`, guests |
| FR-24 | take takeaway orders and show their progress to the guest | M | `guests`, guests |
| FR-25 | speak 20 languages to guests, and English and Hindi to staff | S | words check, languages |
| FR-26 | show what a dish contains and may contain, and never call something unknown safe | M | `stock`, guests |

### 3.4 Bills, payments and cash

| ID | The system shall | Priority | Verified by |
| --- | --- | :---: | --- |
| FR-27 | work out every price, discount, tax and total on the server | M | `money`, service |
| FR-28 | issue GST invoices with numbers that have no gaps and restart each financial year | M | `money`, service |
| FR-29 | charge no GST while the restaurant is not registered | M | `money` |
| FR-30 | take several payments on one bill and record each of them once | M | `money`, service |
| FR-31 | hold discounts and refunds to limits and send what is above them for approval | M | `money`, service |
| FR-32 | make a credit note for every refund and keep the first bill unchanged | M | `money`, service |
| FR-33 | open, count and approve a till for each cashier, never by the cashier alone | M | `money`, money |
| FR-34 | take UPI and card payments online and confirm them with the provider | S | `money`, `guests`, paying |
| FR-35 | sell, collect and count without a connection and send everything once afterwards | S | `offline`, offline |

### 3.5 Stock, staff and business

| ID | The system shall | Priority | Verified by |
| --- | --- | :---: | --- |
| FR-36 | take ingredients from stock by recipe when an order is paid | M | `stock`, stock |
| FR-37 | warn when an item runs low and prepare the shopping list | M | `stock`, stock |
| FR-38 | handle requests, purchase orders, deliveries, returns, invoices and supplier payments | S | `stock`, stock |
| FR-39 | record waste, production, transfers and counts with a reason and a person | M | `stock`, stock |
| FR-40 | record working times, shifts, leave and wages | S | `staffing`, staff |
| FR-41 | keep customers with points, coupons, gift cards and store credit | S | `regulars`, customers |
| FR-42 | show one identical revenue figure on the dashboard and in every report | M | `reports`, service |
| FR-43 | give reports for any dates on the screen and as Excel, CSV or PDF | M | `reports`, money |
| FR-44 | show profit and loss, balance, budgets, bank matching and a journal | S | `books`, money |
| FR-45 | connect other software with limited keys and signed messages | S | `connections`, connections |
| FR-46 | copy the database every day, restore each copy and compare it | M | `restaurant`, safety |

### 3.6 Usability, quality goal Q03

| ID | The system shall | Priority | Verified by |
| --- | --- | :---: | --- |
| FR-47 | offer a dark and a light look on every page | M | `people`, guests |
| FR-48 | offer five colour themes and keep the choice with the account | M | `people`, foundations |
| FR-49 | open a start page with the figures, lists and buttons of each role | M | `service`, service |
| FR-50 | offer search or filters on the main lists | M | `service`, `reports`, service |
| FR-51 | show reservations in a calendar to every role, with the details each role may see | M | `guests`, languages |

## 4. Non-functional requirements

| ID | Quality | Requirement | Result |
| --- | --- | --- | --- |
| NFR-01 | **Usability** | A waiter sends a simple order with 5 taps or fewer | 4 taps |
| NFR-02 | **Accessibility** | Text contrast of at least 4.5 : 1 (WCAG AA) in every look | 5.2 : 1 or better in all eight looks |
| NFR-03 | **Performance** | A main screen opens in 2 seconds or less | 0.5 seconds at most |
| NFR-04 | **Live data** | A new ticket is on the kitchen screen within 2 seconds | 0.6 seconds |
| NFR-05 | **Correctness** | Money is kept in whole paise; the parts of a bill always add up | All billing tests pass |
| NFR-06 | **Security** | Every call of the server is on the permission list | 566 of 566 calls |
| NFR-07 | **Integrity** | Issued bills, payments, counts and the audit log cannot be changed | 33 database triggers |
| NFR-08 | **Reliability** | Each backup is restored and compared before it counts | Built into every backup |
| NFR-09 | **Maintainability** | Separate modules, automatic checks on every push | 15 modules, 864 server tests |
| NFR-10 | **Portability** | Starts with one command on any computer with Docker | Docker Compose |

How the figures were measured: [test report](../testing/test-report.md#measured-quality).

## 5. External interfaces

| Interface | Form |
| --- | --- |
| **Staff app** | Browser, or installed on the phone from the restaurant's own address |
| **Guest website** | Browser, no installation and no account needed |
| **Payment providers** | Razorpay, Cashfree and Stripe payment pages; UPI codes |
| **Other software** | Keys with chosen rights, signed webhooks, orders from delivery apps, MCP ([integrations](../guides/integrations.md)) |
| **Files** | Excel, CSV and PDF |

## 6. Acceptance

A requirement is accepted when its server tests pass, its browser walkthrough passes on the real server with a real database, and its rule is written in the [business rules](../design/business-rules.md).
