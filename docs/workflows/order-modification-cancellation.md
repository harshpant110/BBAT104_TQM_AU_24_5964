# Order Modification & Cancellation Workflow

## Overview

This workflow defines how restaurant orders and individual order items can be modified or cancelled after submission. It ensures that changes remain traceable and properly reflect kitchen operations, inventory reservations, billing and authorization.

## Workflow Diagram

```mermaid
flowchart TD
    A[Submitted Order] --> B{Modification or Cancellation?}

    B -->|Modification| C{Kitchen Accepted?}
    B -->|Cancellation| D{Kitchen Accepted?}

    C -->|No| E[Validate Amendment]
    E --> F[Apply Modification]
    F --> G[Update Inventory and Billing]
    G --> H[Record Amendment]
    H --> I[Notify Kitchen]

    C -->|Yes| J[Request Amendment]
    J --> K{Authorized?}
    K -->|No| L[Reject Request]
    K -->|Yes| M[Apply Approved Amendment]
    M --> N[Update Inventory and Billing]
    N --> O[Record Approval and Amendment]
    O --> P[Notify Kitchen]

    D -->|No| Q[Validate Cancellation]
    Q --> R[Cancel Eligible Items]
    R --> S[Release Reserved Inventory]
    S --> T[Update Billing]
    T --> U[Record Cancellation]

    D -->|Yes| V[Request Cancellation]
    V --> W{Authorized?}
    W -->|No| X[Reject Request]
    W -->|Yes| Y[Cancel Eligible Items]
    Y --> Z[Adjust Inventory and Billing]
    Z --> AA[Record Approval and Reason]
    AA --> AB[Notify Kitchen and Staff]
```

## Modification Lifecycle

1. A staff member or permitted user requests an order modification.
2. The backend validates the order and its current state.
3. Modifications before kitchen acceptance may be processed according to configured rules.
4. Modifications after kitchen acceptance require authorized handling.
5. The system updates affected order items, pricing and inventory reservations.
6. The amendment is recorded with relevant details.
7. The kitchen and relevant staff are notified.

## Cancellation Lifecycle

1. A cancellation request is initiated for an order or specific items.
2. The system checks the current order and item statuses.
3. Cancellation before kitchen acceptance is processed according to configured rules.
4. Cancellation after kitchen acceptance requires authorized handling.
5. Items being prepared or already ready require appropriate approval or override.
6. Cancelled items are excluded from applicable billing calculations.
7. Inventory reservations are released or inventory movements are appropriately reversed.
8. The cancellation is recorded and relevant staff are notified.

## Amendment and Cancellation Records

The system should record:

- Order and order item references
- Action performed
- Original and updated values where applicable
- User initiating the action
- Approving user, where applicable
- Reason for modification or cancellation
- Timestamp
- Outcome of the action

## Business Rules

- Order modifications must not silently overwrite historical information.
- Modifications after kitchen acceptance require authorized handling.
- Cancellation of items being prepared or already ready requires appropriate approval or override.
- Served or collected items cannot be cancelled through the ordinary order cancellation workflow.
- Cancelled items must not be incorrectly charged.
- Inventory changes must remain consistent with the actual preparation and cancellation state.
- Sensitive modifications and cancellations must be auditable.
- Rejected requests must not modify the order.
- Duplicate requests must not produce duplicate amendments or cancellation transactions.
- Price changes must not silently alter the historical price of previously submitted items.

## Integration

This workflow integrates with:

- Order Management
- Kitchen Display System (KDS)
- Inventory Management
- Billing and Payments
- RBAC and Approval System
- Audit Logging
- Notifications

## Diagram Export

![Order Modification and Cancellation Workflow](images/order-modification-cancellation.png)
