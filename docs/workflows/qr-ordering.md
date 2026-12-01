
# Customer QR Ordering Workflow

## Overview

The customer QR ordering workflow allows dine-in customers to browse the
restaurant menu and submit orders using a table-specific QR code.

QR orders use the same unified order processing system as waiter-created
orders to ensure consistent validation, kitchen processing, inventory
handling and reporting.

## Workflow

```mermaid
flowchart TD
    A[Customer scans table QR] --> B[Open restaurant menu]
    B --> C[Browse menu]
    C --> D[Add items to cart]
    D --> E[Review cart]
    E --> F[Submit order]
    F --> G[Server validates request]
    G --> H{Valid?}
    H -->|No| I[Return errors or updated availability]
    I --> C
    H -->|Yes| J[Create order]
    J --> K[Kitchen receives order]
    K --> L[Customer sees order status]
    L --> M[Items prepared and served]
```

## Lifecycle Steps

1. Customer scans the table-specific QR code.
2. System opens the public menu associated with the table.
3. Customer browses menu categories and available items.
4. Customer selects items, quantities and applicable modifiers.
5. Customer reviews the cart.
6. Customer submits the order.
7. Backend validates the table token, menu items, pricing, availability
   and applicable business rules.
8. Backend creates the order transactionally.
9. Kitchen receives the order through the existing KDS.
10. Customer receives relevant order status updates.
11. Waiter serves the items as part of the dine-in session.

## Core Components

- QR Code: Provides access to the restaurant's public ordering interface.
- Table Token: Secure identifier associated with the designated table.
- Public Menu: Displays available menu items, categories, prices and modifiers.
- Cart: Stores the customer's selections before submission.
- Order Engine: Validates and creates QR orders.
- Kitchen Display System: Receives and processes submitted orders.
- Order Status Interface: Displays relevant order progress to the customer.

## Business Rules

- QR codes must use secure, unguessable table tokens.
- QR ordering must not expose private information about previous customers.
- Customers must not be able to manipulate prices or totals through the frontend.
- Menu availability and pricing must be validated server-side.
- Duplicate submissions must not create duplicate orders.
- QR orders must use the unified order processing system.
- Customers cannot access staff-only functionality.
- Customers must only access appropriately authorized information about their orders.
- Customer identity is not mandatory for basic QR ordering.
- QR ordering can be enabled or disabled by authorized restaurant management.
- QR ordering must not automatically authorize table-session closure.
- QR orders must follow the applicable inventory and order validation rules.

## Architecture

QR ordering, waiter ordering and takeaway ordering use the same unified
order engine.

The unified order engine is responsible for order validation, pricing,
availability checks and order creation.

Created orders are processed through the existing kitchen, inventory,
billing and reporting systems.

## Diagram Export

![Customer QR Ordering Workflow](images/qr-ordering.png)
