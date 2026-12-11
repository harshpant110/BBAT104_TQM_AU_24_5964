# Billing & Payment Lifecycle

## Overview

This workflow defines how restaurant orders are converted into bills, how payments are recorded and verified, how split payments are handled, and how failed, partial and refunded payments are managed.

The billing system must maintain accurate financial records, prevent duplicate transactions, preserve historical bill information and ensure that payment and refund actions follow authorization rules.

## Workflow Diagram

```mermaid
flowchart TD
    A[Order Ready for Billing] --> B[Generate Bill]
    B --> C[Calculate Items Taxes Discounts]
    C --> D[Bill Generated]
    D --> E{Payment Method}

    E -->|Cash| F[Record Cash Payment]
    E -->|UPI or Card| G[Initiate Payment]
    E -->|Multiple Methods| H[Split Payment]

    G --> I{Payment Verified?}
    I -->|Yes| J[Record Successful Payment]
    I -->|No| K[Record Failure or Pending]

    H --> L[Record Individual Payment Entries]

    F --> M{Bill Fully Paid?}
    J --> M
    L --> M
    K --> N[Retry or Use Another Method]
    N --> E

    M -->|No| O[Bill Partially Paid]
    O --> E

    M -->|Yes| P[Bill Paid]
    P --> Q[Billing Completed]

    P --> R{Refund Requested?}
    R -->|No| Q
    R -->|Yes| S[Refund Authorization]
    S --> T{Approved?}
    T -->|No| U[Reject Refund]
    T -->|Yes| V[Process Refund]
    V --> W[Record Refund Transaction]
    W --> X[Update Refund Status]
```

## 1. Bill Generation

1. Billing is initiated for an eligible order or table session.
2. The backend retrieves the applicable order items and recorded modifications.
3. The system calculates the bill using applicable item prices, authorized discounts, taxes and charges.
4. Cancelled items and applicable adjustments are excluded.
5. The generated bill preserves the applicable pricing and calculation details.
6. The bill is presented to the customer for review.
7. The system prevents duplicate bill generation for the same billing context unless explicitly permitted.

## 2. Bill Components

A bill may contain:

- Order items and quantities
- Item prices
- Subtotal
- Applicable discounts
- Taxes
- Additional charges, where applicable
- Final payable amount
- Payment records
- Outstanding balance, if applicable

Bill calculations must be performed and validated by the backend.

## 3. Payment Lifecycle

The system initially supports the following payment methods:

- Cash
- UPI
- Card

### Cash Payment

1. The cashier receives cash from the customer.
2. The cashier records the amount received.
3. The system validates the payment amount against the outstanding bill balance and applicable rules.
4. The payment is recorded against the bill.
5. Change due, if applicable, is calculated.
6. The bill payment status is updated.

### UPI and Card Payment

1. The cashier or customer initiates the payment.
2. The payment is processed through the configured payment mechanism.
3. The system verifies the payment result.
4. Successful payments are recorded against the bill.
5. Failed or pending payments are not incorrectly treated as successful.
6. The payment and bill statuses are updated based on the verified outcome.

When a payment gateway is integrated, payment success must be verified through trusted server-side mechanisms rather than relying solely on client-side confirmation.

For manually recorded payments, the responsible staff member must record the payment accurately and the action must be traceable.

## 4. Split Payments

The system must support settling a single bill using multiple payment entries.

Examples:

- Cash and UPI
- Cash and Card
- UPI and Card
- Multiple payment entries using the same payment method
- Partial payment followed by settlement of the remaining balance

Each payment entry must be independently recorded and associated with the relevant bill.

The system must calculate:

- Total bill amount
- Total successful payments
- Outstanding balance
- Amount paid using each payment method
- Refund amounts, where applicable

A bill must not be marked fully paid while a valid outstanding balance remains.

## 5. Payment Statuses

Payment and bill settlement statuses must be maintained independently from order and kitchen statuses.

Payment status baseline:

- PENDING
- PAID
- PARTIALLY_PAID
- FAILED
- REFUNDED
- PARTIALLY_REFUNDED

The system must accurately distinguish successful payments, failed attempts, pending transactions and refunded amounts.

## 6. Failed and Pending Payments

1. A payment attempt is initiated.
2. The system determines or awaits the payment result.
3. Failed attempts are recorded where applicable.
4. Pending payments remain pending until their outcome is verified.
5. A customer or cashier may initiate another permitted payment attempt.
6. Duplicate successful transactions must not be created for the same payment attempt.
7. Delayed payment confirmations must be handled appropriately.
8. Payment reconciliation must address uncertain transaction outcomes.

## 7. Refund Lifecycle

1. A refund request is initiated.
2. The backend validates the bill, original payment and refundable amount.
3. The refund request is checked against configured authorization rules.
4. An authorized user approves or processes the refund as required.
5. The refund is processed through the applicable payment mechanism or recorded as a manual refund.
6. The refund transaction is recorded.
7. The system updates the associated payment and refund records.
8. The refund outcome is recorded.
9. Relevant staff are notified where applicable.

Refunds must not exceed the eligible amount paid, subject to applicable business rules.

Refunds must be traceable to their original payments whenever possible.

## 8. Payment Records

Payment records should include:

- Payment ID
- Bill reference
- Payment method
- Amount
- Payment status
- Transaction reference, where applicable
- Payment timestamp
- Recording user, where applicable
- Gateway reference, where applicable

Payment attempts must remain distinguishable when multiple attempts are made.

## 9. Refund Records

Refund records should include:

- Refund ID
- Original payment reference
- Bill reference
- Refund amount
- Refund reason
- Refund status
- Initiating user
- Approving user, where applicable
- Refund timestamp
- Transaction reference, where applicable

Refunds must be recorded as separate financial transactions rather than silently rewriting historical payment records.

## 10. Business Rules

- Bills must be generated from valid order data.
- Bill calculations must be performed and validated by the backend.
- Historical bill information must not be silently overwritten.
- One bill may have multiple payment records.
- A bill may be settled using multiple payment methods.
- A bill must not be marked fully paid if an outstanding balance remains.
- Failed payments must not be treated as successful payments.
- Pending payments must not be treated as successful until their outcome is verified.
- Duplicate payment submissions must not produce duplicate financial transactions.
- Refunds must be validated against the original payment and eligible refundable amount.
- Refunds and sensitive payment operations must follow configured authorization rules.
- Payment records must not be silently deleted.
- Refunds must be recorded as transactions rather than silently rewriting historical payment data.
- Billing, payment and refund actions must be auditable.
- Cash payment records must accurately reflect the amounts received.
- Revenue, payment receipts, refunds and outstanding balances must be reported distinctly.

## 11. Integration

This workflow integrates with:

- Order Management
- Table Sessions
- Customer Management
- Discount and Approval System
- Payment Processing
- Cash Register Management
- Financial Reporting
- RBAC
- Audit Logging
- Notifications

## Diagram Export

![Billing and Payment Lifecycle](images/billing-payment-lifecycle.png)

<!-- VERIFIED_BILLING_IMPLEMENTATION -->
## Verified billing configuration and payment behavior

The bill record retains the applied service-charge and custom-tax values:

- Service charge supports percentage and fixed-value modes.
- Custom tax stores its name, rate and calculated amount on the bill.
- A rounding adjustment is persisted as part of the final bill calculation.
- Multiple payments can be recorded against a bill.
- The outstanding balance is calculated from recorded payments.
- Bill payment states are `UNPAID`, `PARTIALLY_PAID` and `PAID`.
- The bill list displays the payment state directly, without requiring a
  separate detail popup.
- The bill PDF uses the recorded bill charges and payment information.

These stored billing values preserve the calculation context associated with
the issued bill.
