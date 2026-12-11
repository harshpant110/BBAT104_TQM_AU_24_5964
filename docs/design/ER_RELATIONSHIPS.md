# ER Relationship Baseline

## Core Business Relationship Overview

![Core Business ER Diagram](images/er-relationships.png)

## 1. Purpose

This document defines the initial entity relationships and cardinalities for the Restaurant Management & Smart POS application.

This is a preliminary ER baseline derived from the documented workflows and entity inventory. Detailed column definitions, foreign keys, constraints and normalization will be finalized during schema design.

## 2. Identity and Access Relationships

```mermaid
erDiagram
    USERS }o--|| ROLES : assigned
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : defines
    USERS ||--o{ USER_PERMISSION_OVERRIDES : overrides
    PERMISSIONS ||--o{ USER_PERMISSION_OVERRIDES : targets
    USERS ||--o{ SESSIONS : authenticates
```

- Each user is assigned a role.
- A role contains permission assignments.
- Permissions are reusable across roles.
- Users may have individual permission overrides.
- Users may have multiple session records over time.

## 3. Tables and Reservations

```mermaid
erDiagram
    DINING_TABLES ||--o{ TABLE_SESSIONS : hosts
    TABLE_SESSIONS ||--o{ ORDERS : contains
    RESERVATIONS ||--o{ RESERVATION_TABLE_ASSIGNMENTS : assigned
    DINING_TABLES ||--o{ RESERVATION_TABLE_ASSIGNMENTS : allocated
    CUSTOMERS ||--o{ RESERVATIONS : books
```

- A physical table may have multiple table sessions over time.
- A table session represents a particular dining occupancy session.
- A table session may contain multiple orders.
- A reservation may be associated with one or more table assignments where operationally required.
- A table may be assigned to multiple reservations across different time periods, subject to reservation conflict rules.
- Reservation table assignments must respect reservation timing and table capacity rules.

## 4. Customer and Order Relationships

```mermaid
erDiagram
    CUSTOMERS ||--o{ ORDERS : places
    TABLE_SESSIONS ||--o{ ORDERS : contains
    ORDERS ||--|{ ORDER_ITEMS : contains
    MENU_ITEMS ||--o{ ORDER_ITEMS : ordered
    MENU_ITEM_VARIANTS ||--o{ ORDER_ITEMS : selected
    ORDER_ITEMS ||--o{ ORDER_ITEM_ADDONS : customized
    MENU_ITEM_ADDONS ||--o{ ORDER_ITEM_ADDONS : selected
    USERS ||--o{ ORDERS : creates
```

- A customer may place multiple orders.
- An order may optionally belong to a table session.
- Orders must also support takeaway and other non-table ordering contexts.
- An order contains one or more order items.
- Order items reference menu items.
- Variants and add-ons must be recorded where selected.
- Order records must preserve historical pricing and item details.
- The user who creates an order may be recorded for traceability.

## 5. Kitchen Relationships

```mermaid
erDiagram
    ORDERS ||--o{ KITCHEN_TICKETS : generates
    KITCHEN_TICKETS ||--|{ KITCHEN_TICKET_ITEMS : contains
    ORDER_ITEMS ||--o{ KITCHEN_TICKET_ITEMS : referenced
    USERS ||--o{ KITCHEN_TICKETS : manages
```

- Orders may generate kitchen tickets.
- Kitchen tickets contain kitchen work items.
- Kitchen ticket items reference the relevant order items.
- Kitchen tracking must not replace the original order lifecycle.
- Kitchen processing must support traceability of preparation and completion.

## 6. Billing and Payment Relationships

```mermaid
erDiagram
    ORDERS ||--o{ BILLS : billed
    BILLS ||--|{ BILL_ITEMS : contains
    ORDER_ITEMS ||--o{ BILL_ITEMS : referenced
    BILLS ||--o{ PAYMENTS : receives
    PAYMENTS ||--o{ REFUNDS : refunded
    USERS ||--o{ PAYMENTS : records
    USERS ||--o{ REFUNDS : processes
```

- Orders may have billing records according to the billing model.
- Bills contain bill line items.
- Bill items reference the applicable order items.
- A bill may receive multiple payment records.
- Payment records must preserve payment method and transaction information.
- Refunds must reference the original payment where applicable.
- Billing and payment history must not be silently overwritten.

## 7. Menu and Recipe Relationships

```mermaid
erDiagram
    MENU_CATEGORIES ||--o{ MENU_ITEMS : categorizes
    MENU_ITEMS ||--o{ MENU_ITEM_VARIANTS : offers
    MENU_ITEMS ||--o{ MENU_ITEM_ADDON_GROUPS : supports
    MENU_ITEM_ADDON_GROUPS ||--o{ MENU_ITEM_ADDONS : contains
    MENU_ITEMS ||--o{ RECIPES : uses
    RECIPES ||--|{ RECIPE_ITEMS : contains
    INGREDIENTS ||--o{ RECIPE_ITEMS : required
```

- Categories organize menu items.
- Menu items may have multiple variants.
- Menu items may offer configurable add-on groups.
- Recipes define ingredient requirements for menu items or variants where applicable.
- Recipe items specify ingredient quantities.
- Recipe versioning must preserve historical costing and consumption calculations.

## 8. Inventory Relationships

```mermaid
erDiagram
    INGREDIENTS ||--o{ INVENTORY_STOCK : stocked
    INVENTORY_LOCATIONS ||--o{ INVENTORY_STOCK : stores
    INGREDIENTS ||--o{ INVENTORY_TRANSACTIONS : affected
    INVENTORY_LOCATIONS ||--o{ INVENTORY_TRANSACTIONS : location
    ORDERS ||--o{ STOCK_RESERVATIONS : triggers
    STOCK_RESERVATIONS ||--o{ INVENTORY_TRANSACTIONS : affects
    INGREDIENTS ||--o{ STOCK_RESERVATIONS : reserved
    INVENTORY_LOCATIONS ||--o{ STOCK_RESERVATIONS : location
    INGREDIENTS ||--o{ WASTAGE_RECORDS : wasted
```

- Stock quantities are tracked by ingredient and inventory location.
- Inventory transactions form the stock movement ledger.
- Stock reservations support inventory allocation for applicable orders.
- Reservations must support release and consumption.
- Wastage must be traceable.
- Inventory changes must not be silently overwritten.

## 9. Purchasing and Receiving Relationships

```mermaid
erDiagram
    SUPPLIERS ||--o{ PURCHASE_ORDERS : receives
    PURCHASE_ORDERS ||--|{ PURCHASE_ORDER_ITEMS : contains
    INGREDIENTS ||--o{ PURCHASE_ORDER_ITEMS : ordered
    PURCHASE_ORDERS ||--o{ GOODS_RECEIPTS : received
    GOODS_RECEIPTS ||--|{ GOODS_RECEIPT_ITEMS : contains
    PURCHASE_ORDER_ITEMS ||--o{ GOODS_RECEIPT_ITEMS : references
    INGREDIENTS ||--o{ GOODS_RECEIPT_ITEMS : received
    GOODS_RECEIPTS ||--o{ INVENTORY_TRANSACTIONS : creates
    SUPPLIERS ||--o{ SUPPLIER_RETURNS : receives
```

- Suppliers may receive multiple purchase orders.
- Purchase orders contain ingredient purchase lines.
- Goods receipts record actual received quantities.
- Partial receiving must be supported.
- Goods receipts may reference purchase order items.
- Receiving generates applicable inventory movements.
- Supplier returns must be traceable to the supplier and applicable stock records.

## 10. Expenses and Cash Management

```mermaid
erDiagram
    EXPENSE_CATEGORIES ||--o{ EXPENSES : classifies
    EXPENSES ||--o{ EXPENSE_APPROVALS : reviewed
    USERS ||--o{ EXPENSES : records
    USERS ||--o{ EXPENSE_APPROVALS : approves
    CASH_REGISTERS ||--o{ REGISTER_SESSIONS : operates
    USERS ||--o{ REGISTER_SESSIONS : opens
    REGISTER_SESSIONS ||--o{ REGISTER_TRANSACTIONS : records
    REGISTER_SESSIONS ||--o{ REGISTER_RECONCILIATIONS : reconciles
    USERS ||--o{ REGISTER_RECONCILIATIONS : performs
```

- Expenses are categorized.
- Expense approvals preserve approval history.
- Register sessions represent operational cash sessions.
- Register transactions track cash movements.
- Register reconciliations record actual versus expected values.
- Register sessions must have traceable opening and closing records.

## 11. Notifications and Feedback

```mermaid
erDiagram
    USERS ||--o{ NOTIFICATIONS : receives
    NOTIFICATIONS ||--o{ NOTIFICATION_DELIVERY_LOGS : delivery
    CUSTOMERS ||--o{ CUSTOMER_FEEDBACK : submits
    ORDERS ||--o{ CUSTOMER_FEEDBACK : associated
```

- Notifications may be directed to staff users.
- Notification delivery attempts may be recorded.
- Customers may submit feedback.
- Feedback may be associated with an order where applicable.

## 12. Audit and System Events

```mermaid
erDiagram
    USERS ||--o{ AUDIT_LOGS : acts
    USERS ||--o{ SYSTEM_EVENTS : associated
```

- Audit records may reference the responsible user.
- System events may reference a user where applicable.
- Audit logs must preserve traceability.
- Audit records must not be editable or deletable through normal application operations.

## 13. Relationship Design Rules

- Foreign keys must enforce appropriate referential integrity.
- Relationship cardinalities must be validated during detailed schema design.
- Historical business records must remain traceable.
- Financial records must preserve transaction history.
- Inventory records must preserve movement history.
- Order items must preserve historical item pricing and configuration.
- Reservation assignments must respect scheduling and table capacity.
- Critical operations must use appropriate transaction boundaries.
- Nullable relationships must be intentional and documented.
- Delete behavior must be evaluated for each relationship.
- Hard deletion of historical business records must be restricted where traceability is required.
- Entity relationships must not introduce unnecessary circular dependencies.

## 14. Design Status

Status: Preliminary ER relationship baseline.

The diagrams are conceptual relationship diagrams. They do not yet represent the finalized physical database schema.

The following remain subject to detailed schema design:

- Primary keys
- Foreign keys
- Unique constraints
- Check constraints
- Indexes
- Nullable columns
- Delete and update behavior
- Transaction boundaries
- Normalization
- Historical snapshot fields
- Concurrency control
- Migration strategy

<!-- VERIFIED_RELATIONSHIP_ADDITIONS -->
### Verified customer-account relationship

`customers.user_id` is a nullable, unique foreign key to `users.id`.
The foreign key uses `ON DELETE SET NULL`. A user account can therefore be
linked to at most one customer profile, while customer profiles can remain
independently stored after account deletion.

### Verified bill calculation attributes

The `bills` entity stores the service-charge mode, configured value and
calculated amount; optional custom tax name, rate and amount; and the final
rounding adjustment. These persisted values provide a historical record of
the billing components applied to each bill.
