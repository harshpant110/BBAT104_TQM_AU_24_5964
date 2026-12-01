
# Takeaway Order Lifecycle

## Overview

The takeaway workflow handles customer orders intended for collection
rather than dine-in service.

Takeaway orders use the same unified order processing system as dine-in
and customer QR orders. They do not require a table or table session.

## Workflow

```mermaid id="jve1kz"
flowchart TD
    A[Customer requests takeaway] --> B[Create takeaway order]
    B --> C[Select items and modifiers]
    C --> D[Submit order]
    D --> E[Backend validates order]
    E --> F[Order created]
    F --> G[Kitchen receives order]
    G --> H[Prepare items]
    H --> I[Mark order ready]
    I --> J[Customer notified]
    J --> K[Customer collects order]
    K --> L[Mark collected]
    L --> M[Complete order]
```

## Lifecycle Steps

1. Customer or staff initiates a takeaway order.
2. Menu items, quantities and modifiers are selected.
3. Order is submitted.
4. Backend validates the order.
5. Order is created through the unified order engine.
6. Relevant items enter the KDS.
7. Kitchen staff prepare the items.
8. Items are marked ready for collection.
9. Customer is notified or staff communicate readiness.
10. Customer collects the order.
11. Order is marked collected and completed.

## Core Components

- Order Interface: Used to create takeaway orders.
- Unified Order Engine: Validates and creates orders.
- Kitchen Display System: Receives and manages preparation.
- Order Status: Tracks preparation and collection.
- Billing and Payment: Handles applicable payment records.

## Order Status Considerations

Takeaway orders use the shared order lifecycle.

Collection-specific handling includes:

- READY: Order is ready for collection.
- COLLECTED: Customer has collected the order.

## Business Rules

- Takeaway orders do not require a table or table session.
- Takeaway orders use the unified order engine.
- Item prices and availability must be validated server-side.
- Duplicate submissions must not create duplicate orders.
- Relevant items enter the KDS after successful submission.
- Preparation status is tracked at the order-item level.
- Customers or staff should be able to identify orders ready for collection.
- An order must not be marked collected before it is ready, except through an authorized exceptional workflow.
- Collection status must be traceable.
- Takeaway orders must follow applicable inventory and billing rules.

## Integration

Takeaway orders share the same processing infrastructure as dine-in
and customer QR orders.

They integrate with:

- Unified order processing
- Kitchen Display System
- Inventory
- Billing and payments
- Reporting

No separate takeaway order processing engine is required.

## Diagram Export

![Takeaway Order Lifecycle](images/takeaway-lifecycle.png)
