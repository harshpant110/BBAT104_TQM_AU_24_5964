# Data flow diagrams

[Documentation](../README.md) / Design

Where data comes from, which process works on it, and where it is kept. Rounded shapes are people, boxes are processes and cylinders are data stores.

## Level 0: context

```mermaid
flowchart LR
    guest([Guest]) -->|Orders, bookings, payments, ratings| RF
    RF -->|Menu, progress, bill| guest
    floor([Waiter and Cashier]) -->|Orders, payments, counts| RF
    RF -->|Tables, bills, receipts| floor
    kitchen([Kitchen]) -->|Progress, sold-out dishes, waste| RF
    RF -->|Tickets, allergies| kitchen
    manager([Manager]) -->|Menu, stock, staff, approvals| RF
    RF -->|Alerts, lists, reports| manager
    owner([Owner]) -->|Limits, roles, settings| RF
    RF -->|Dashboard, profit, audit log| owner
    RF["0<br/>RestroFlow"]
    supplier([Supplier]) -->|Deliveries, invoices| RF
    RF -->|Purchase orders| supplier
    provider([Payment provider]) <-->|Payment pages, confirmations| RF
    other([Other software]) <-->|Orders, signed messages| RF
```

## Level 1: main processes

```mermaid
flowchart TB
    guest([Guest])
    staff([Waiter and Cashier])
    kitchen([Kitchen])
    manager([Manager])
    owner([Owner])

    p1["1<br/>Take orders and bookings"]
    p2["2<br/>Cook"]
    p3["3<br/>Bill and collect"]
    p4["4<br/>Manage stock"]
    p5["5<br/>Manage people"]
    p6["6<br/>Report"]

    d1[("D1 Menu and tables")]
    d2[("D2 Orders and tickets")]
    d3[("D3 Bills and payments")]
    d4[("D4 Stock and recipes")]
    d5[("D5 Staff and rights")]
    d6[("D6 Audit log")]

    guest --> p1
    staff --> p1
    d1 --> p1
    p1 --> d2
    d2 --> p2
    kitchen --> p2
    p2 --> d2
    d2 --> p3
    staff --> p3
    p3 --> d3
    p3 -->|paid dishes| p4
    manager --> p4
    p4 <--> d4
    manager --> d1
    owner --> p5
    manager --> p5
    p5 --> d5
    d5 -->|rights| p1 & p3
    d3 --> p6
    d4 --> p6
    d5 --> p6
    p6 --> owner
    p6 --> manager
    p3 & p4 & p5 --> d6
```

## Level 2: bill and collect

```mermaid
flowchart LR
    d2[("D2 Orders")] --> a["3.1<br/>Prepare the bill"]
    offers[("Offers and limits")] --> a
    a --> b["3.2<br/>Work out GST and total"]
    tax[("GST settings")] --> b
    b --> c["3.3<br/>Issue with a number"]
    counter[("Number counter")] <--> c
    c --> d3[("D3 Bills, locked")]
    d3 --> d["3.4<br/>Record payments"]
    till[("Till shift")] <--> d
    provider([Payment provider]) --> d
    d --> e["3.5<br/>Finish the order"]
    e --> stock[("D4 Stock")]
    e --> points[("Points")]
    d3 --> f["3.6<br/>Refund with a credit note"]
    approval([Manager or Owner]) --> f
    f --> d3
```

## What is kept, and where

| Store | Main records | Who changes it |
| --- | --- | --- |
| **D1 Menu and tables** | Category, Dish, Option, Table, Floor | Manager |
| **D2 Orders and tickets** | Order, OrderLine, Ticket, Booking | Floor staff, kitchen, guests |
| **D3 Bills and payments** | Bill, BillLine, Payment, Refund, Shift | Cashier and Manager; issued records are locked |
| **D4 Stock and recipes** | Item, Recipe, Entry, Move, Purchase | Manager and kitchen; moves are only added |
| **D5 Staff and rights** | Staff, RoleGrant, Stint, PayRun | Owner and Manager |
| **D6 Audit log** | AuditEntry | Nobody; the system only adds |

The tables behind these stores are in the [database design](database-design.md).
