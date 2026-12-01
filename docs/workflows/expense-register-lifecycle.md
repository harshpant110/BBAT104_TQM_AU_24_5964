# Expense Management & Cash Register Lifecycle

## Overview

This workflow defines how cash registers are opened, operated, reconciled and closed, and how restaurant expenses are submitted, approved and recorded.

The system maintains traceable cash transactions, records expenses, calculates expected cash balances, compares expected and actual cash during register closing and supports discrepancy review.

## Workflow Diagram

```mermaid
flowchart TD
    A[Staff Opens Register] --> B[Record Opening Balance]
    B --> C[Register Open]
    C --> D[Record Cash Transactions]

    D --> E[Cash Sales]
    D --> F[Cash Expenses]
    D --> G[Cash Inflows or Outflows]

    E --> H[Update Expected Cash]
    F --> H
    G --> H

    C --> I[Expense Submitted]
    I --> J{Approval Required?}
    J -->|Yes| K[Manager Review]
    K --> L{Approved?}
    L -->|No| M[Expense Rejected]
    L -->|Yes| N[Record Approved Expense]
    J -->|No| N

    N --> O{Cash Expense?}
    O -->|Yes| H
    O -->|No| P[Record Expense Financially]

    H --> Q[Register Closing]
    Q --> R[Count Actual Cash]
    R --> S[Calculate Expected Cash]
    S --> T[Compare Actual and Expected]
    T --> U{Discrepancy?}
    U -->|No| V[Register Reconciled]
    U -->|Yes| W[Record Discrepancy]
    W --> X[Manager Review]
    X --> Y[Reconciliation Completed]

    V --> Z[Register Closed]
    Y --> Z
```

## 1. Cash Register Opening

1. An authorized staff member initiates register opening.
2. The opening cash balance is counted and recorded.
3. The system records the opening balance.
4. The register is marked as open.
5. The register is associated with the responsible staff member and opening timestamp.

Register opening records should include:

- Register ID
- Opening user
- Opening balance
- Opening timestamp
- Notes, where applicable

The system should prevent unauthorized or duplicate register opening operations.

## 2. Register Operations

While a register is open, applicable transactions are associated with the register.

Register transactions may include:

- Cash sales
- Cash refunds
- Cash expenses
- Cash deposits
- Cash withdrawals
- Other authorized cash inflows or outflows

Cash register transactions must be traceable to their corresponding business operations wherever applicable.

## 3. Expected Cash Calculation

Expected register cash is calculated from the opening balance and applicable cash movements.

The calculation follows:

Expected Cash = Opening Balance + Cash Inflows - Cash Outflows

Cash inflows may include:

- Cash payments received from customers
- Authorized cash deposits
- Other valid cash additions

Cash outflows may include:

- Cash refunds
- Cash expenses paid from the register
- Authorized withdrawals
- Other valid cash removals

Non-cash transactions such as UPI and card payments must not increase the physical cash balance.

The system must maintain the distinction between cash transactions and non-cash payment transactions.

## 4. Expense Management

The expense module records operational expenses incurred by the restaurant.

Expense categories may include:

- Rent
- Utilities
- Salaries and wages
- Maintenance
- Supplies
- Transportation
- Marketing
- Food-related operational costs
- Other configurable categories

Expense records should include:

- Expense ID
- Expense category
- Amount
- Expense date
- Description
- Payment method
- Submitted by
- Approval status
- Approver, where applicable
- Supporting attachment, where applicable
- Related register reference, where applicable

## 5. Expense Submission

1. A staff member submits an expense record.
2. The expense details are validated.
3. The system determines whether approval is required.
4. The expense is submitted for review or recorded according to configured rules.
5. The expense status is updated.

Expenses must not automatically affect physical register cash unless the expense was actually paid from the relevant cash register.

## 6. Expense Approval

1. An expense requiring approval is submitted.
2. An authorized manager reviews the expense.
3. The manager approves or rejects the expense.
4. The system records the decision.
5. Approved expenses are eligible for recording according to the expense and payment workflow.
6. Rejected expenses remain traceable and must not be treated as approved expenses.

Expense approval records should include:

- Expense reference
- Approving user
- Approval or rejection result
- Timestamp
- Reason or notes, where applicable

Expense approval permissions and thresholds may be configured.

## 7. Register-Based Cash Expenses

When an expense is paid using cash from an open register:

1. The expense is recorded.
2. Approval is obtained where required.
3. The cash payment is recorded.
4. The applicable register cash balance is updated.
5. The cash movement is associated with the expense.
6. The transaction is included in register reconciliation.

An expense recorded for financial reporting purposes must not automatically be treated as a cash outflow if it was paid using a non-cash payment method or another payment source.

## 8. Cash Withdrawals and Deposits

The system may support authorized cash deposits and withdrawals.

Each operation should record:

- Transaction type
- Amount
- Reason
- Register reference
- Responsible user
- Timestamp
- Approval, where applicable

Cash deposits increase expected cash.

Cash withdrawals decrease expected cash.

These transactions must be traceable and included in register reconciliation.

## 9. Register Closing

1. An authorized staff member initiates register closing.
2. The system retrieves the opening balance and applicable register transactions.
3. The system calculates expected cash.
4. The staff member physically counts the cash.
5. The actual cash balance is recorded.
6. The system compares actual cash with expected cash.
7. Any discrepancy is calculated and recorded.
8. The register closing record is created.
9. The register is closed or submitted for reconciliation review according to configured rules.

## 10. Register Reconciliation

The system calculates:

- Opening balance
- Cash sales
- Cash refunds
- Cash expenses
- Cash deposits
- Cash withdrawals
- Other applicable cash movements
- Expected cash
- Actual cash
- Cash discrepancy

Cash discrepancy is calculated as:

Cash Discrepancy = Actual Cash - Expected Cash

A positive discrepancy indicates excess cash.

A negative discrepancy indicates a cash shortage.

A zero discrepancy indicates that actual cash matches expected cash.

## 11. Cash Discrepancy Handling

1. A discrepancy is identified during register closing.
2. The discrepancy amount is recorded.
3. Staff provide an explanation where required.
4. The discrepancy is submitted for review if configured.
5. An authorized manager reviews the discrepancy.
6. The review outcome is recorded.
7. The register reconciliation is completed.

Discrepancies must not be silently corrected by altering historical cash transactions.

## 12. Register Closing Records

Register closing records should include:

- Register ID
- Opening user
- Closing user
- Opening balance
- Expected cash
- Actual cash
- Cash discrepancy
- Register transactions
- Closing timestamp
- Reconciliation status
- Review details, where applicable

Register records must preserve the history of cash operations.

## 13. Business Rules

- Register opening balances must be recorded.
- Only authorized users may open or close registers.
- A register must not have conflicting active sessions.
- Cash transactions must be associated with the appropriate register where applicable.
- Cash and non-cash payments must be recorded distinctly.
- Expected cash must be calculated from recorded cash movements.
- Cash expenses must affect register balances only when cash is actually paid from that register.
- Expenses must follow configured approval rules.
- Rejected expenses must not be treated as approved expenses.
- Cash withdrawals and deposits must be recorded and traceable.
- Register closing must record actual cash.
- Cash discrepancies must be calculated and recorded.
- Discrepancies must not be silently corrected.
- Sensitive register and expense operations must be auditable.
- Historical register transactions must not be silently overwritten or deleted.
- Register reconciliation must preserve the opening balance and associated cash transaction history.

## 14. Integration

This workflow integrates with:

- Billing and Payments
- Order Management
- Expense Management
- Financial Reporting
- User Management
- RBAC and Approval System
- Audit Logging
- Notifications

## Diagram Export

![Expense Management and Cash Register Lifecycle](images/expense-register-lifecycle.png)
