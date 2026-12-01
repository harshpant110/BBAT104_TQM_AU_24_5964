
# Kitchen Order Lifecycle

## Overview

The Kitchen Display System (KDS) manages preparation of order items
received from the unified order processing system.

Orders originating from dine-in, customer QR ordering and takeaway
are processed through the same kitchen workflow.

Preparation status is tracked at the order-item level.

## Workflow

```mermaid
flowchart TD
    A[Order submitted] --> B[Kitchen receives relevant items]
    B --> C[New items queue]
    C --> D[Chef accepts item]
    D --> E[Preparing]
    E --> F{Preparation complete?}
    F -->|No| E
    F -->|Yes| G[Mark item ready]
    G --> H[Waiter or collection staff notified]
    H --> I[Item served or collected]
    I --> J[Item completed]
```

## Item Statuses

- NEW
- ACCEPTED
- PREPARING
- READY
- SERVED
- COLLECTED

## Lifecycle Steps

1. Order is successfully submitted.
2. Relevant order items appear in the KDS.
3. Kitchen staff review new items.
4. Kitchen staff accept items.
5. Preparation begins.
6. Kitchen staff update preparation status.
7. Items are marked ready.
8. Waiter or collection staff are notified.
9. Items are served or collected.
10. Item lifecycle is completed.

## Business Rules

- Kitchen-relevant items enter the KDS after successful order submission.
- Preparation status is tracked at the order-item level.
- Kitchen staff can update authorized kitchen workflow statuses.
- Kitchen staff cannot modify item pricing or financial transactions.
- Modifiers and special instructions must be visible to kitchen staff.
- Kitchen queues should distinguish new, accepted, preparing and ready items.
- Ready items must be visible to service or collection staff.
- Modifications after kitchen acceptance must be traceable.
- Cancelled items must not silently disappear from the kitchen or audit history.
- Kitchen workflow transitions must be timestamped.
- Overall order status may be derived from individual item statuses.

## Integration

The KDS receives items from the unified order processing system.

It supports orders originating from:

- Dine-in
- Customer QR ordering
- Takeaway

Kitchen status updates are reflected in the relevant order tracking
interfaces and operational workflows.

## Diagram Export

![Kitchen Order Lifecycle](images/kitchen-lifecycle.png)
