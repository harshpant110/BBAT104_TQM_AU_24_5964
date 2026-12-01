# Inventory & Stock Lifecycle

## Overview

This workflow defines how restaurant ingredient inventory is managed, from purchasing and receiving stock to ingredient reservations, recipe-based consumption, wastage, stock adjustments and reconciliation.

The inventory system maintains stock balances through recorded inventory movements. It integrates with orders, recipes, suppliers, purchasing and kitchen operations to maintain accurate stock information and support operational decisions.

## Workflow Diagram

```mermaid
flowchart TD
    A[Inventory Requirement] --> B{Purchase Required?}
    B -->|Yes| C[Create Purchase Order]
    C --> D[Send to Supplier]
    D --> E[Receive Stock]
    E --> F[Verify Quantity and Quality]
    F --> G{Accepted?}
    G -->|No| H[Record Rejection or Discrepancy]
    G -->|Yes| I[Update Inventory Ledger]
    I --> J[Update Stock Balance]

    B -->|No| J

    J --> K[Order Submitted]
    K --> L[Calculate Ingredient Requirements]
    L --> M{Stock Available?}
    M -->|No| N[Reject or Restrict Item]
    M -->|Yes| O[Reserve Ingredients]
    O --> P[Kitchen Preparation]
    P --> Q{Preparation Completed?}
    Q -->|Yes| R[Record Ingredient Consumption]
    Q -->|Cancelled| S{Ingredients Already Used?}
    S -->|No| T[Release Reservation]
    S -->|Yes| U[Record Actual Consumption or Loss]

    J --> V[Stock Adjustment or Wastage]
    V --> W[Record Reason and Authorization]
    W --> X[Update Inventory Ledger]
    X --> J

    R --> Y[Update Stock Balance]
    T --> Y
    U --> Y
```

## 1. Inventory Management

The inventory module manages restaurant ingredients and stock items used in food and beverage preparation.

Inventory records should include:

- Ingredient name
- Ingredient identifier
- Category
- Stock quantity
- Unit of measurement
- Minimum stock threshold
- Current stock status
- Cost information
- Supplier information, where applicable
- Stock movement history

Inventory quantities must be maintained using consistent units of measurement.

## 2. Supplier and Purchase Order Lifecycle

1. Staff identify an inventory requirement.
2. An authorized user creates a purchase order.
3. The purchase order contains the supplier, ingredients, quantities and applicable purchase details.
4. The purchase order is submitted to the supplier.
5. The supplier delivers the requested stock.
6. Staff record the received stock against the purchase order.
7. Received quantities and quality are verified.
8. Discrepancies, rejected quantities or damaged goods are recorded.
9. Accepted quantities are added to inventory through inventory ledger transactions.
10. The purchase order receiving status is updated.

## 3. Stock Receiving

The stock receiving process must:

- Reference the applicable purchase order where available.
- Record actual quantities received.
- Support partial deliveries.
- Record damaged, rejected or missing items.
- Record accepted quantities separately from rejected quantities.
- Update stock only for accepted quantities.
- Maintain receiving records.
- Record the responsible user.
- Maintain supplier and purchase references.

Stock must not be increased merely because a purchase order was created.

Inventory must increase only when stock is actually accepted and recorded as received.

## 4. Inventory Ledger

The inventory ledger is the authoritative record of inventory movements.

Inventory movements may include:

- Stock receiving
- Ingredient consumption
- Reservation
- Reservation release
- Wastage
- Stock adjustment
- Supplier return
- Stock correction

Each inventory movement should record:

- Movement ID
- Ingredient reference
- Movement type
- Quantity
- Unit of measurement
- Reference to the related operation
- Timestamp
- Responsible user, where applicable
- Reason, where applicable
- Relevant cost information, where applicable

Stock balances must be derived from or reconciled against recorded inventory movements.

Inventory transactions must not be silently overwritten or deleted.

## 5. Recipe and Ingredient Requirements

Menu items may be associated with recipes containing ingredients and required quantities.

Recipe records should define:

- Menu item reference
- Ingredient references
- Required ingredient quantities
- Measurement units
- Recipe version
- Effective date, where applicable

Ingredient requirements for orders must be calculated using the applicable recipe and ordered quantities.

Recipe changes must not silently alter historical consumption or costing records.

## 6. Inventory Reservation

1. An order is submitted.
2. The backend validates the menu items and applicable recipes.
3. The system calculates the ingredient requirements.
4. Available inventory is checked.
5. The system reserves the required quantities when stock is sufficient.
6. Reserved quantities are tracked separately from unreserved stock.
7. Reservation records are associated with the relevant order or order items.
8. Reservations are released or converted into consumption according to the order and preparation lifecycle.

Reservation operations must be concurrency-safe to prevent multiple orders from reserving the same available stock.

The system must not report reserved stock as freely available inventory.

## 7. Stock Availability

The system should distinguish:

- Physical stock: stock recorded as present.
- Reserved stock: stock allocated to pending or active orders.
- Available stock: stock available for additional reservations.

Available stock must account for existing reservations.

The system must prevent or appropriately restrict orders when ingredient availability is insufficient, according to configured business rules.

## 8. Ingredient Consumption

1. Reserved ingredients are associated with an order.
2. Kitchen preparation begins.
3. Ingredient usage is tracked according to the configured inventory consumption policy.
4. Consumption is recorded when the applicable consumption event occurs.
5. Inventory balances and reservation records are updated.
6. Consumption records are associated with the relevant order or order items where possible.

The system must maintain consistency between reservations, actual consumption and available inventory.

Consumption must not be duplicated if the same order lifecycle event is processed more than once.

## 9. Reservation Release

Reservations may be released when:

- An order is cancelled before ingredient consumption.
- An order item is cancelled before preparation or consumption.
- An order expires or is abandoned, where applicable.
- A reservation is otherwise released through an authorized operation.

Released quantities must become available for future reservations.

Reservation release must not create stock that was already physically consumed.

## 10. Wastage Management

Wastage may occur due to:

- Spoiled ingredients
- Expired stock
- Damaged goods
- Preparation errors
- Overproduction
- Accidental loss
- Other operational causes

Wastage recording should include:

- Ingredient
- Quantity
- Unit
- Wastage category
- Reason
- Timestamp
- Responsible user
- Approval, where required

Wastage must be recorded as an inventory movement.

The system must support configured authorization requirements for sensitive or significant wastage entries.

## 11. Stock Adjustments

Stock adjustments may be required due to:

- Physical stock count discrepancies
- Incorrect previous records
- Unit conversion corrections
- Damaged or missing inventory
- Inventory reconciliation

Stock adjustments must:

- Record the affected ingredient.
- Record the adjustment quantity.
- Identify whether the adjustment increases or decreases stock.
- Require a reason.
- Record the responsible user.
- Follow configured approval rules.
- Create an inventory ledger movement.
- Preserve the previous stock movement history.

Stock adjustments must not silently overwrite inventory balances.

## 12. Supplier Returns

The system should support recording stock returned to suppliers.

Supplier return records may include:

- Supplier
- Ingredient
- Quantity returned
- Return reason
- Related purchase order or receiving reference
- Timestamp
- Responsible user
- Return status

Supplier returns must update inventory through appropriate ledger movements.

## 13. Inventory Costing

The initial inventory costing approach uses weighted-average costing.

Inventory cost information may be updated through accepted stock receiving transactions.

Ingredient consumption may use the applicable inventory cost information for financial and operational reporting.

Historical recipe versions and relevant cost records should be preserved to support historical reporting.

Inventory costing must distinguish stock quantity movements from financial reporting calculations.

## 14. Low Stock Monitoring

The system should support configurable minimum stock thresholds.

When inventory reaches or falls below its configured threshold:

- The ingredient may be marked as low stock.
- Authorized staff may receive a notification.
- The ingredient may appear in inventory alerts.
- Staff may initiate a purchase order.

Low stock notifications must not automatically create purchase orders unless explicitly configured.

## 15. Business Rules

- Stock must be increased only through valid receiving or authorized stock-in transactions.
- Purchase orders must not automatically increase stock.
- Received stock must be verified before inventory is updated.
- Inventory movements must be recorded in the ledger.
- Inventory balances must remain consistent with recorded movements.
- Inventory reservations must be concurrency-safe.
- Reserved stock must not be treated as freely available stock.
- Orders must not reserve unavailable stock unless explicitly permitted by configured policy.
- Reservation release must not create stock that has already been consumed.
- Ingredient consumption must not be duplicated.
- Wastage must be recorded as an inventory movement.
- Stock adjustments must include a reason.
- Sensitive stock adjustments may require approval.
- Inventory movement records must not be silently deleted or overwritten.
- Recipe changes must not silently alter historical consumption records.
- Stock receiving, consumption, wastage and adjustments must be auditable.
- Inventory quantities must use consistent units of measurement.
- Inventory costing must maintain traceable cost information.

## 16. Integration

This workflow integrates with:

- Menu Management
- Recipe Management
- Order Management
- Kitchen Display System
- Supplier Management
- Purchase Order Management
- Billing and Financial Reporting
- RBAC and Approval System
- Audit Logging
- Notifications

## Diagram Export

![Inventory and Stock Lifecycle](images/inventory-stock-lifecycle.png)
