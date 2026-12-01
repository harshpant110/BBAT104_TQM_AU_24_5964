# Supplier Management, Purchase Orders & Goods Receiving Lifecycle

## Overview

This workflow defines how suppliers are managed, purchase orders are created, reviewed, approved, sent to suppliers, received, verified and recorded in inventory.

The procurement workflow integrates with inventory management, stock costing, financial records and audit logging.

Creating a purchase order does not automatically increase inventory. Inventory quantities and associated costing records are updated when accepted goods are received and recorded.

## Workflow Diagram

```mermaid
flowchart TD
    A[Create or Select Supplier] --> B[Create Purchase Order]
    B --> C[Add Items and Quantities]
    C --> D[Review Prices and Terms]
    D --> E{Approval Required?}
    E -->|Yes| F[Authorized Review]
    F --> G{Approved?}
    G -->|No| H[Rejected or Revised]
    G -->|Yes| I[Purchase Order Confirmed]
    E -->|No| I
    I --> J[Send Purchase Order to Supplier]
    J --> K[Supplier Delivers Goods]
    K --> L[Goods Receiving]
    L --> M[Verify Items, Quantities and Quality]
    M --> N{Accepted?}
    N -->|Partial or Rejected| O[Record Discrepancies]
    O --> P[Return, Reject or Resolve]
    N -->|Yes| Q[Record Accepted Goods]
    P --> Q
    Q --> R[Update Inventory and Cost]
    R --> S[Update Purchase Order Status]
    S --> T[Record Receiving History]
```

## 1. Supplier Management

1. An authorized user creates or selects a supplier.
2. Supplier information is entered and validated.
3. The supplier record is saved.
4. The supplier becomes available for procurement operations.

Supplier information may include:

- Supplier ID
- Supplier name
- Contact person
- Phone number
- Email address
- Address
- Business information, where applicable
- Supplier status
- Notes
- Creation timestamp

Supplier records may be updated or deactivated by authorized users.

Supplier deactivation must not invalidate historical purchase orders or receiving records.

## 2. Supplier Selection

1. An authorized user accesses the supplier catalogue.
2. The supplier is selected.
3. Supplier status is validated.
4. The supplier is associated with the purchase order.

Inactive suppliers must not be selected for new purchase orders through normal procurement operations.

Existing historical transactions must remain associated with their original supplier records.

## 3. Purchase Order Creation

1. An authorized user initiates purchase order creation.
2. A supplier is selected.
3. Inventory items are added.
4. Requested quantities are entered.
5. Unit prices are recorded.
6. Applicable purchase details are configured.
7. The purchase order is validated.
8. The purchase order is saved.

Purchase order information may include:

- Purchase order ID
- Supplier reference
- Inventory items
- Requested quantities
- Unit prices
- Estimated total
- Order date
- Expected delivery date
- Created by
- Approval status
- Purchase order status
- Notes

## 4. Purchase Order Item Details

Each purchase order item should include:

- Inventory item reference
- Item name
- Requested quantity
- Measurement unit
- Unit price
- Estimated line total
- Received quantity
- Outstanding quantity

The system must validate item references, quantities, units and applicable pricing information.

## 5. Purchase Order Validation

Before confirmation, the system validates:

- Supplier existence and status
- Inventory item validity
- Requested quantities
- Measurement units
- Unit prices
- Purchase order completeness
- Applicable approval requirements

Invalid purchase orders must not be confirmed until required corrections are made.

## 6. Purchase Order Approval

1. The purchase order is submitted for approval when required.
2. An authorized approver reviews the purchase order.
3. The approver approves, rejects or requests revision.
4. The decision is recorded.
5. Approved purchase orders become eligible for supplier submission.
6. Rejected purchase orders remain traceable.

Approval rules may be configurable based on:

- Purchase order total
- Supplier
- Inventory category
- Business policy
- User permission
- Other configured restrictions

Purchase order approval records should include:

- Purchase order reference
- Approving user
- Decision
- Timestamp
- Reason, where applicable

## 7. Purchase Order Confirmation

1. The purchase order passes validation.
2. Required approval is obtained.
3. The purchase order is confirmed.
4. The purchase order is assigned its applicable lifecycle status.
5. The order is prepared for supplier submission.

Purchase order confirmation does not increase stock quantities.

## 8. Purchase Order Submission

1. The confirmed purchase order is sent or communicated to the supplier.
2. The system records the submission status.
3. Applicable supplier communication information may be recorded.
4. The purchase order remains available for tracking.

The system may support manual supplier communication initially.

Automated email or supplier integration may be introduced later if required.

## 9. Purchase Order Status

Purchase orders may use the following lifecycle statuses:

- DRAFT
- PENDING_APPROVAL
- APPROVED
- REJECTED
- SENT
- PARTIALLY_RECEIVED
- RECEIVED
- CANCELLED

Status transitions must be validated.

A purchase order must not be marked fully received if outstanding quantities remain unresolved.

## 10. Goods Receiving

1. The supplier delivers goods.
2. An authorized receiving user selects the applicable purchase order.
3. Delivered items are inspected.
4. Delivered quantities are recorded.
5. Item condition and quality are reviewed.
6. Accepted and rejected quantities are determined.
7. Receiving information is saved.

Receiving information may include:

- Receiving record ID
- Purchase order reference
- Supplier reference
- Received items
- Delivered quantities
- Accepted quantities
- Rejected quantities
- Receiving date
- Receiving user
- Notes
- Supporting documentation, where applicable

## 11. Quantity Verification

The receiving user compares delivered quantities with purchase order quantities.

The system must support:

- Full receiving
- Partial receiving
- Excess quantity handling according to configured rules
- Short deliveries
- Damaged items
- Rejected items

Receiving quantities must be validated against the purchase order and applicable business rules.

## 12. Quality and Discrepancy Handling

Discrepancies may include:

- Missing items
- Short quantities
- Excess quantities
- Damaged items
- Expired or unsuitable goods
- Incorrect items
- Quality concerns

1. The discrepancy is identified.
2. The affected quantity is recorded.
3. The receiving user records the reason.
4. The discrepancy is submitted for review or resolution where required.
5. The applicable goods are accepted, rejected, returned or otherwise resolved.
6. The resolution is recorded.

Rejected goods must not increase usable inventory.

## 13. Partial Receiving

A purchase order may be received across multiple deliveries.

1. The purchase order is selected.
2. The delivered quantities are recorded.
3. Accepted quantities are validated.
4. Accepted goods are recorded.
5. Inventory is updated for accepted quantities.
6. The purchase order's received quantities are updated.
7. Outstanding quantities remain tracked.

The purchase order is marked PARTIALLY_RECEIVED when accepted receiving records do not satisfy the purchase order's outstanding quantities.

The purchase order is marked RECEIVED when its applicable quantities are fully resolved according to configured receiving rules.

## 14. Inventory Update

Inventory is updated only for accepted goods that are recorded through the receiving workflow.

1. Accepted quantities are validated.
2. Inventory receiving transactions are created.
3. Stock quantities are updated.
4. Inventory ledger entries are recorded.
5. Applicable inventory costs are updated.
6. Purchase order received quantities are updated.

Inventory updates and receiving records must remain transactionally consistent.

The system must prevent duplicate receiving operations from unintentionally increasing stock.

## 15. Inventory Costing Integration

Accepted goods may affect inventory valuation.

The system initially uses weighted-average costing.

Inventory costing updates must consider:

- Existing inventory quantity
- Existing inventory cost
- Newly accepted quantity
- Newly accepted unit cost

Rejected goods must not be included in accepted inventory quantities or inventory costing calculations.

Historical receiving and costing records must remain traceable.

## 16. Supplier Returns

Where accepted goods subsequently require return:

1. The supplier return is initiated.
2. The applicable receiving or inventory item reference is selected.
3. Return quantities are validated.
4. The return reason is recorded.
5. The return is authorized where required.
6. Inventory quantities are adjusted through a traceable inventory transaction.
7. The supplier return record is saved.

Supplier returns must not silently modify original receiving records.

Returns must be recorded as separate traceable operations.

## 17. Purchase Order Cancellation

1. An authorized user initiates cancellation.
2. The system validates the purchase order status.
3. Applicable approval or restrictions are checked.
4. The purchase order is cancelled.
5. The cancellation reason is recorded.
6. The cancellation event is audited.

Purchase orders with recorded receiving transactions must follow appropriate resolution rules before cancellation.

Cancellation must not silently reverse already received goods.

## 18. Business Rules

- Suppliers must be valid for new procurement operations.
- Purchase orders must reference valid suppliers.
- Purchase order items must reference valid inventory items.
- Requested quantities must be valid.
- Unit measurements must be compatible.
- Purchase orders must pass applicable validations.
- Approval must follow configured procurement rules.
- Purchase order confirmation must not increase inventory.
- Receiving must reference an applicable purchase order where required.
- Received quantities must be recorded accurately.
- Accepted and rejected quantities must be distinguished.
- Rejected goods must not increase usable inventory.
- Partial receiving must be supported.
- Inventory must be updated only for accepted and recorded goods.
- Receiving and inventory updates must be transactionally consistent.
- Duplicate receiving operations must not unintentionally increase stock.
- Supplier returns must be traceable.
- Purchase order cancellation must preserve historical records.
- Sensitive procurement and receiving operations must follow RBAC.
- Applicable procurement and receiving operations must be audited.

## 19. Integration

This workflow integrates with:

- Supplier Management
- Inventory Management
- Inventory Costing
- Expense Management
- Financial Reporting
- User Management
- RBAC and Approval System
- Audit Logging
- Notifications

## Diagram Export

![Supplier Management, Purchase Orders and Goods Receiving Lifecycle](images/supplier-purchase-receiving-lifecycle.png)

