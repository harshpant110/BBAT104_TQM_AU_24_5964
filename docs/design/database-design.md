# Database design

[Documentation](../README.md) / Design

RestroFlow keeps everything in one PostgreSQL database with **125 tables in 15 modules**. The diagrams show the main tables of each area and how they belong together.

## Principles

| Principle | What it means |
| --- | --- |
| **Whole paise** | Money is a whole number of paise, never a decimal fraction |
| **A copy where it matters** | A bill carries its own names, prices, rates and seller details, so a later menu change never touches it |
| **Add, do not overwrite** | Stock moves, points, deposits, petty cash and statements about allergens are lines that are only added |
| **A key for each action** | A payment, order or stock entry has a unique key, so sending it twice counts once |
| **The database guards itself** | 33 triggers refuse a change or deletion of permanent records |

## Orders and kitchen

```mermaid
erDiagram
    CATEGORY ||--o{ DISH : holds
    DISH ||--o{ OPTION_GROUP : offers
    OPTION_GROUP ||--|{ OPTION : contains
    FLOOR ||--o{ TABLE : has
    TABLE ||--o{ ORDER : serves
    STAFF ||--o{ ORDER : "looks after"
    CUSTOMER |o--o{ ORDER : places
    ORDER ||--|{ ORDER_LINE : contains
    DISH ||--o{ ORDER_LINE : "is ordered as"
    ORDER ||--o{ TICKET : sends
    STATION ||--o{ TICKET : cooks
    TICKET ||--|{ ORDER_LINE : lists
    TABLE ||--o{ BOOKING : "is held for"
    BOOKING |o--o| ORDER : becomes

    ORDER {
        int id PK
        string kind "dine-in or takeaway"
        string source "staff, website, kiosk, app"
        date day "working day"
        int number
        string status
        bool is_paid
    }
    ORDER_LINE {
        int id PK
        int order_id FK
        string name "as ordered"
        int unit_price "paise"
        int quantity
        string status "new to served"
    }
    TICKET {
        int id PK
        int number "starts at 1 each day"
        datetime sent_at
        bool is_priority
    }
    BOOKING {
        int id PK
        datetime starts_at
        int guests
        string status
    }
    DISH {
        int id PK
        string name
        int price "paise"
        string food_type
        bool is_available
    }
```

## Bills, payments and cash

```mermaid
erDiagram
    ORDER ||--o{ BILL : "is billed by"
    BILL ||--|{ BILL_LINE : lists
    BILL ||--o{ BILL_TAX : "sums GST in"
    BILL ||--o{ DISCOUNT : has
    BILL ||--o{ PAYMENT : "is paid by"
    BILL ||--o{ REFUND : "is lowered by"
    APPROVAL |o--o{ DISCOUNT : allows
    APPROVAL |o--o{ REFUND : allows
    STAFF ||--o{ SHIFT : opens
    SHIFT ||--o{ PAYMENT : takes
    SHIFT ||--o{ CASH_MOVE : records
    SHIFT ||--o{ TILL_COUNT : "is counted in"
    ORDER ||--o{ ONLINE_PAYMENT : "is paid online by"
    ONLINE_PAYMENT |o--o| PAYMENT : becomes
    BOOKING ||--o{ DEPOSIT : holds

    BILL {
        int id PK
        string number "no gaps, per financial year"
        date day
        int taxable "paise"
        int cgst
        int sgst
        int total
        string status "draft, issued, cancelled"
    }
    PAYMENT {
        int id PK
        uuid key "counts once"
        string method
        int amount
        int tip
    }
    REFUND {
        int id PK
        string credit_note
        int amount
        string reason
    }
    APPROVAL {
        int id PK
        string kind
        string status
        bool needs_owner
    }
    TILL_COUNT {
        int id PK
        int counted
        int expected
        bool is_approved
    }
```

## Stock and purchasing

```mermaid
erDiagram
    SUPPLIER ||--o{ ITEM : supplies
    ITEM ||--o{ BATCH : "is kept in"
    ITEM ||--o{ MOVE : changes
    DISH ||--o| RECIPE : "is made by"
    RECIPE ||--|{ RECIPE_LINE : needs
    ITEM ||--o{ RECIPE_LINE : "is used in"
    SUPPLIER ||--o{ PURCHASE : receives
    PURCHASE ||--|{ PURCHASE_LINE : orders
    PURCHASE ||--o{ DELIVERY : "arrives as"
    DELIVERY ||--|{ DELIVERY_LINE : brings
    DELIVERY_LINE ||--o{ MOVE : adds
    ENTRY ||--|{ ENTRY_LINE : "waste, count, production"
    ENTRY ||--o{ MOVE : posts
    ORDER_LINE ||--o{ MOVE : "takes by recipe"
    SUPPLIER ||--o{ INVOICE : sends
    INVOICE ||--o{ INVOICE_PAYMENT : "is paid by"
    ITEM ||--o{ STATEMENT : "has allergens in"
    STATEMENT ||--o{ CONFIRMATION : "is reviewed by"

    ITEM {
        int id PK
        string name
        string unit
        decimal on_hand
        decimal cost
        decimal lowest "warns below"
    }
    MOVE {
        int id PK
        string kind
        decimal amount
        decimal balance
        datetime at
    }
    BATCH {
        int id PK
        string number
        date use_by
        decimal left
    }
    STATEMENT {
        int id PK
        json says "contains, may contain, free of"
        string source
    }
```

## People, guests and records

```mermaid
erDiagram
    DEPARTMENT |o--o{ STAFF : groups
    STAFF ||--o{ PERSON_GRANT : "has extra or fewer rights"
    STAFF ||--o{ STINT : "clocks"
    STAFF ||--o{ PLANNED : "is planned for"
    STAFF ||--o{ LEAVE : asks
    STAFF ||--o{ PAY_LINE : earns
    PAY_RUN ||--|{ PAY_LINE : contains
    STAFF ||--o{ AUDIT_ENTRY : causes
    STAFF ||--o{ PHONE : uses
    CUSTOMER ||--o{ POINTS_MOVE : collects
    CUSTOMER ||--o{ GIFT_CARD : owns
    CUSTOMER ||--o{ BOOKING : makes
    EXPENSE_CATEGORY ||--o{ EXPENSE : sorts
    EXPENSE_CATEGORY ||--o{ BUDGET : limits
    EXPENSE |o--o| BANK_LINE : matches

    STAFF {
        int id PK
        string username
        string role
        string language
        string theme "one of five"
        string theme_mode "dark or light"
    }
    AUDIT_ENTRY {
        int id PK
        datetime at
        string actor_name
        string action
        string reason
    }
    CUSTOMER {
        int id PK
        string name
        int points
        int credit "paise"
    }
    STINT {
        int id PK
        date day
        datetime started_at
        datetime ended_at
    }
```

## All tables

| Module | Tables |
| --- | --- |
| **`people`** (8)<br>Staff, roles and records | Department, Staff, RoleGrant, PersonGrant, SharedDevice, EmergencyAccess, AuditEntry, Attempt |
| **`restaurant`** (7)<br>Restaurant and settings | Restaurant, SpecialDay, Closure, Backup, BackupJob, Storage, Counter |
| **`service`** (17)<br>Menu, tables, orders, kitchen | Category, Station, Course, Photo, Dish, MealPart, OptionGroup, Option, Floor, Table, Layout, Order, Ticket, TicketTalk, OrderLine, Waiting, Booking |
| **`guests`** (11)<br>Guests online and at the table | Customer, SignIn, Device, TableVisit, Seat, Tag, Touch, Tap, Rating, Issue, SitePhoto |
| **`stock`** (26)<br>Stock, recipes, buying, allergens | Place, Supplier, Item, Placed, Batch, Recipe, KeptRecipe, RecipeLine, Entry, EntryLine, Wanted, Purchase, Offer, WantedLine, OfferLine, PurchaseLine, Invoice, InvoicePayment, Delivery, DeliveryLine, GoneBack, GoneBackLine, Sold, Move, Statement, Confirmation |
| **`money`** (17)<br>Bills, payments, cash | Bill, BillLine, BillTax, Approval, Voucher, HappyHour, Discount, Shift, TillCount, Payment, Refund, CashMove, Deposit, ProviderKeys, OnlinePayment, OnlineRefund, DayClose |
| **`staffing`** (6)<br>Working times and wages | Stint, Planned, Leave, Pay, PayRun, PayLine |
| **`regulars`** (5)<br>Points, gift cards, campaigns | GiftCard, Move, Letter, Campaign, Recipient |
| **`books`** (5)<br>Expenses, budgets, bank | Category, Expense, BoxEntry, Budget, BankLine |
| **`reports`** (2)<br>Emails and alerts | ReportMail, SeenAlert |
| **`devices`** (6)<br>Screens, printers, buzzers | CustomerScreen, Clip, Advert, Printer, PrintJob, Buzzer |
| **`office`** (5)<br>Equipment, documents, notes | Machine, Upkeep, Paper, PaperFile, Note |
| **`connections`** (6)<br>Keys, webhooks, delivery apps | Key, PersonalKey, Address, Message, Platform, NotTaken |
| **`phones`** (2)<br>Phones of the staff | Phone, SenderKey |
| **`offline`** (2)<br>Work without a connection | Sent, PriceList |

## Records that can never be changed

These triggers live in the database, so they hold for every program and every person.

| Area | Protected tables |
| --- | --- |
| **Bills and money** | Bill, BillLine, BillTax, CashMove, DayClose, Deposit, Discount, Payment, Refund, TillCount |
| **Accounting** | BoxEntry, Expense |
| **Stock, buying and allergens** | Confirmation, Delivery, DeliveryLine, Entry, EntryLine, GoneBack, GoneBackLine, Invoice, InvoicePayment, Move, Sold, Statement |
| **Audit** | AuditEntry |
| **Customers** | GiftCard, Move |
| **Finished wages and their working times** | PayLine, PayRun, Planned, Stint |

33 triggers guard 31 tables. A bill can be prepared freely; it locks at the moment it is issued. The same holds for wages, which lock when the run is finished.
