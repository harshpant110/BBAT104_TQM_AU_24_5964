# Process flowcharts

[Documentation](../README.md) / Design

The daily work of the restaurant as it runs in RestroFlow. Each chart shows who acts, what the system checks and where the work goes next.

1. [From the guest to the bill](#1-from-the-guest-to-the-bill)
2. [Order at the table by QR code](#2-order-at-the-table-by-qr-code)
3. [A dish in the kitchen](#3-a-dish-in-the-kitchen)
4. [Bill and payment](#4-bill-and-payment)
5. [Discount and refund approval](#5-discount-and-refund-approval)
6. [Table booking](#6-table-booking)
7. [Takeaway from the website](#7-takeaway-from-the-website)
8. [Till and day closing](#8-till-and-day-closing)
9. [Purchase and stock](#9-purchase-and-stock)
10. [Staff sign-in](#10-staff-sign-in)
11. [Work without a connection](#11-work-without-a-connection)
12. [Backup](#12-backup)

## 1. From the guest to the bill

```mermaid
flowchart TB
    start([Guests arrive]) --> how{How do they order?}
    how -->|With the waiter| table[Waiter picks the table]
    how -->|On their phone| qr[Guest opens the table's code]
    how -->|To take away| away[Cashier or website takes the order]
    table --> dishes[Choose dishes, options and notes]
    qr --> dishes
    away --> dishes
    dishes --> server[Server checks prices, availability and rights]
    server --> tickets[One ticket for each kitchen station]
    tickets --> cook[Kitchen accepts, cooks and marks ready]
    cook --> serve[Waiter serves]
    serve --> more{Anything else?}
    more -->|Yes| dishes
    more -->|No| bill[Cashier issues the GST bill]
    bill --> pay[Payment by cash, UPI, card or others]
    pay --> after[Stock goes down, points are earned, table is free]
    after --> done([Reports are up to date])
```

## 2. Order at the table by QR code

```mermaid
sequenceDiagram
    autonumber
    actor W as Waiter
    actor G as Guest
    participant R as RestroFlow
    actor K as Kitchen
    W->>R: Opens the table
    R-->>W: Six-character code for further phones
    G->>R: Scans the QR code on the table
    R-->>G: Menu in the guest's language, with allergens
    G->>R: Sends dishes and a way to pay
    alt The Owner wants a waiter to confirm
        R-->>W: Order waits for confirmation
        W->>R: Confirms
    end
    alt Pay on the phone
        R-->>G: Payment page of the provider
        G->>R: Pays, and the provider confirms the amount
    end
    R->>K: Tickets
    K->>R: Preparing, then ready
    R-->>G: Progress on the phone
    R-->>W: Ready to serve
```

## 3. A dish in the kitchen

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Waiting: later course or planned
    [*] --> New: sent
    Waiting --> New: sent by the waiter or the clock
    New --> Accepted: kitchen takes it
    Accepted --> Preparing
    Preparing --> Ready
    Ready --> Served
    New --> Cancelled: with a reason
    Accepted --> Cancelled: Manager approves
    Served --> [*]
    Cancelled --> [*]
```

A ticket can also be put first, held for a while, or planned for a time. Every ticket shows how long it has been waiting and is highlighted when it passes the target of the kitchen.

## 4. Bill and payment

```mermaid
flowchart TB
    open([Order is ready to be billed]) --> prepare[Bill is prepared]
    prepare --> offers[Best offer applies by itself: happy hour or coupon]
    offers --> hand{Discount by hand?}
    hand -->|Yes| approval[See chart 5]
    hand -->|No| sums
    approval --> sums[Server works out discount, CGST, SGST, service charge and rounding]
    sums --> issue[Bill is issued with the next number]
    issue --> locked[(Bill is locked in the database)]
    locked --> pay[Take a payment]
    pay --> cash{Cash?}
    cash -->|Yes| till{Till open?}
    till -->|No| opentill[Open the till] --> record
    till -->|Yes| record
    cash -->|No| record[Payment is recorded once, also after a double tap]
    record --> full{Paid in full?}
    full -->|No| pay
    full -->|Yes| finish[Receipt, stock, points]
    finish --> close([Order is closed])
```

## 5. Discount and refund approval

```mermaid
flowchart TB
    ask([Cashier asks for a discount or refund]) --> own{Within the cashier's limit?}
    own -->|Yes| give[Applied at once]
    own -->|No| where{Is a Manager at the till?}
    where -->|Yes| pin[Manager enters a PIN]
    where -->|No| queue[Request waits in the approval queue]
    queue --> threshold{Above the Owner's threshold?}
    pin --> threshold
    threshold -->|No| manager[Manager decides]
    threshold -->|Yes| owner[Owner decides]
    manager --> decision{Approved?}
    owner --> decision
    decision -->|Yes| again[Limits are checked once more with everything on the bill] --> give
    decision -->|No| refuse[Refused, with a note]
    give --> log[(Audit log: who, when, why, how much)]
    refuse --> log
```

Nobody can approve their own request. A refund makes a credit note, and the first bill stays as it was issued.

## 6. Table booking

```mermaid
stateDiagram-v2
    direction LR
    state "No show" as NoShow
    [*] --> Asked: the Owner wants to accept each one
    [*] --> Confirmed: website or staff
    Asked --> Confirmed: accepted
    Asked --> Declined
    Confirmed --> Arrived: guests are seated
    Arrived --> Completed
    Confirmed --> Cancelled: by guest or staff
    Confirmed --> NoShow: 90 minutes after the time
    Completed --> [*]
    Declined --> [*]
    Cancelled --> [*]
    NoShow --> [*]
```

```mermaid
flowchart TB
    a([Guest picks a day and a number of people]) --> b[Opening hours, special days and closures]
    b --> c[Tables that are large enough]
    c --> d[One free hour before and after each booking]
    d --> e[Free times are shown]
    e --> f[Guest books, table is held]
    f --> g[Confirmation and reminder by email]
```

Staff and website use the same check, so both always see the same free times.

## 7. Takeaway from the website

```mermaid
flowchart TB
    a([Guest fills the basket]) --> b{All dishes available?}
    b -->|No| c[Sold-out dish is shown and taken out] --> a
    b -->|Yes| d{Pay now?}
    d -->|At the counter| e[Order waits for the staff]
    d -->|UPI or card| f[Provider's payment page]
    f --> g{Exact amount confirmed?}
    g -->|Yes| e
    g -->|Not within 30 minutes| h[Order is cancelled by itself]
    e --> i{Accepted?}
    i -->|Yes| j[Kitchen cooks, guest follows the progress] --> k([Handed over])
    i -->|No| l[Guest reads the reason, money goes back]
```

## 8. Till and day closing

```mermaid
flowchart TB
    a([Cashier opens the till with the opening cash]) --> b[Payments, refunds, tips, cash in and out]
    b --> c[Cashier counts notes and coins]
    c --> d[System compares the count with the expected cash]
    d --> e{Another person checks it}
    e -->|Sends it back| c
    e -->|Approves| f{Next cashier named?}
    f -->|Yes| g[Cash and open bills are handed over]
    f -->|No| h[Till is closed]
    g --> i
    h --> i[All tills of the day are approved]
    i --> j[Manager or Owner counts the cash of the day]
    j --> k([Day is closed and locked])
```

## 9. Purchase and stock

```mermaid
flowchart TB
    low[Item runs low] --> list[Shopping list]
    list --> want[Request by the kitchen or Manager]
    want --> ok{Approved?}
    ok -->|Yes| order[Purchase order as PDF]
    order --> in[Delivery, also in parts]
    in --> batch[Batch with use-by date, average cost]
    batch --> stock[(Stock)]
    in --> back[Return to the supplier] --> stock
    stock --> sale[Paid dish takes its recipe]
    stock --> waste[Waste with a reason]
    stock --> made[Production of sauces and doughs] --> stock
    count[Stock count] --> stock
    in --> invoice[Supplier invoice] --> paid[Payment, matched with the bank]
```

## 10. Staff sign-in

```mermaid
flowchart TB
    a([Open the staff page]) --> b{Is this tab signed in?}
    b -->|Yes| home[Start page of the role]
    b -->|No| c[Username, email or phone, and password]
    c --> d{Correct?}
    d -->|No| e[Plain message, waiting time grows] --> c
    d -->|Yes| f{Code app switched on?}
    f -->|Yes| g[Six-digit code or recovery code] --> h
    f -->|No| h{First sign-in?}
    h -->|Yes| i[Choose an own password] --> home
    h -->|No| home
    home --> j[Session belongs to this tab only]
    j --> k[Ends after 30 quiet minutes or 12 hours]
```

## 11. Work without a connection

```mermaid
sequenceDiagram
    autonumber
    actor C as Cashier
    participant D as Device
    participant S as Server
    S->>D: Menu, prices and open amounts while connected
    Note over D,S: The connection breaks
    D-->>C: Says so, and offers to go on
    C->>D: Sells, collects, counts
    D->>D: Keeps each step with a key and its time
    Note over D,S: The connection is back
    D->>S: Sends every step in order
    S->>S: Checks prices again, counts each key once
    S-->>D: Bill numbers, or the reason of a refusal
    D-->>C: All sent
```

## 12. Backup

```mermaid
flowchart TB
    a([Planned time]) --> b[Copy of the database]
    b --> c[Restore into a spare database]
    c --> d{Same tables and rows?}
    d -->|Yes| e[Copy counts as good] --> f[Send to outside storage] --> g[Remove the oldest]
    d -->|No| h[Copy does not count, the Owner is told]
```
