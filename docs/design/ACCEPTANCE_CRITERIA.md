# Restaurant Management & Smart POS Web Application
# Acceptance Criteria

## 1. Document Information

| Field | Value |
|---|---|
| Document | Acceptance Criteria |
| Project | Restaurant Management & Smart POS Web Application |
| Version | 0.1 |
| Status | Draft |
| Purpose | Define measurable conditions for feature acceptance and validation |

---

## 2. Purpose

This document defines testable acceptance criteria for the core modules
of the Restaurant Management & Smart POS Web Application.

A feature is considered acceptable when its relevant criteria are satisfied,
validated through testing, and verified against the approved requirements.

---

## 3. Acceptance Criteria

### 3.1 Authentication and Access Control

- AC-001: Users must be able to log in using valid credentials.
- AC-002: Invalid credentials must not grant access.
- AC-003: Users must be able to log out and invalidate their active session.
- AC-004: Authenticated users must only access features permitted by their role and individual permission overrides.
- AC-005: Unauthorized API requests must return an appropriate HTTP error response.
- AC-006: Permission changes must be reflected in subsequent authorization checks.
- AC-007: Protected Owner actions must not be accessible through unauthorized roles or privilege escalation.
- AC-008: Sensitive authentication and permission actions must generate audit records.

### 3.2 User Management

- AC-009: Authorized users must be able to create, view, update and deactivate staff accounts.
- AC-010: Each staff account must have an assigned role.
- AC-011: User account creation must reject duplicate identifiers where uniqueness is required.
- AC-012: Deactivated users must not be able to authenticate.
- AC-013: Administrators must not be able to transfer ownership or remove the last active Owner.
- AC-014: User and permission changes must be traceable through audit records.

### 3.3 Table Management

- AC-015: Authorized staff must be able to create, edit and manage restaurant tables.
- AC-016: Each table must have a unique table identifier or number within the restaurant.
- AC-017: The system must display the current operational status of tables.
- AC-018: Tables must not be assigned to overlapping active sessions.
- AC-019: Tables must transition through valid operational states.
- AC-020: Tables must become available for reuse after the applicable session closure and cleanup process.

### 3.4 Reservations

- AC-021: Customers must be able to view available reservation slots.
- AC-022: Customers must be able to submit reservations with valid details.
- AC-023: The system must reject conflicting reservations according to configured capacity, duration and buffer rules.
- AC-024: Reservation confirmation must provide a reservation identifier.
- AC-025: Authorized staff must be able to view, manage, confirm, cancel and update reservations.
- AC-026: Reservation status changes must be recorded.
- AC-027: Reservation allocation must not expose confidential information about other customers.

### 3.5 Menu Management

- AC-028: Authorized users must be able to create, update and deactivate menu categories and menu items.
- AC-029: Menu items must contain required information, including name and selling price.
- AC-030: Menu items must support availability management.
- AC-031: Unavailable menu items must not be accepted in new orders.
- AC-032: Menu items must support applicable variants and add-ons.
- AC-033: Menu price changes must not alter the historical selling price of existing orders.

### 3.6 Customer Management

- AC-034: Authorized staff must be able to create, view, update and search customer records.
- AC-035: Customer records must reject duplicate identifiers where uniqueness is configured.
- AC-036: Customer information must only be accessible to authorized users.
- AC-037: Customers must be able to place orders without registration where the business permits guest ordering.
- AC-038: Customer feedback must be associated with the relevant customer or order when applicable.

### 3.7 Order Management

- AC-039: Orders must be creatable through waiter-assisted, QR and takeaway ordering channels.
- AC-040: Orders must contain valid menu items, quantities and applicable customizations.
- AC-041: The system must calculate order totals using configured prices and applicable charges.
- AC-042: The system must reject invalid or unavailable order items.
- AC-043: Orders must maintain a traceable lifecycle.
- AC-044: Multiple orders must be supported within an applicable table session.
- AC-045: Order amendments must preserve traceability of the original and modified information.
- AC-046: Duplicate submissions must not create unintended duplicate orders.
- AC-047: Authorized users must be able to cancel orders subject to configured authorization rules.
- AC-048: Order cancellation and amendment actions must record applicable reasons and audit information.

### 3.8 Kitchen Management

- AC-049: Confirmed kitchen-relevant orders must appear on the Kitchen Display System.
- AC-050: Kitchen staff must be able to update item preparation statuses.
- AC-051: Kitchen item statuses must follow valid lifecycle transitions.
- AC-052: Kitchen status updates must be reflected for authorized operational users.
- AC-053: Completed items must be identifiable as ready for serving or collection.
- AC-054: Kitchen staff must not have unauthorized access to financial or administrative features.

### 3.9 Billing and Payments

- AC-055: Authorized users must be able to generate bills for eligible orders.
- AC-056: Bills must correctly calculate item totals, discounts, applicable taxes and additional charges.
- AC-057: Bill calculations must be validated server-side.
- AC-058: The system must support recording permitted payment methods, including Cash, UPI and Card.
- AC-059: The system must support partial payments when permitted.
- AC-060: A bill must reflect its payment status accurately.
- AC-061: Payment records must be retained independently of the bill's calculated amount.
- AC-062: Refunds must require authorized access and applicable validation.
- AC-063: Refunds and voids must be traceable and must not silently overwrite payment history.
- AC-064: Online payments must only be marked successful after trusted server-side verification.
- AC-065: Duplicate payment submissions must not create unintended duplicate payment records.

### 3.10 Inventory Management

- AC-066: Authorized users must be able to create, update and manage ingredient records.
- AC-067: Inventory quantities must be tracked using configured measurement units.
- AC-068: Inventory transactions must record stock additions, consumption, wastage, adjustments and applicable reversals.
- AC-069: Inventory balances must be derived or reconciled against recorded inventory transactions.
- AC-070: Stock reservations must prevent unintended concurrent over-reservation.
- AC-071: Invalid stock operations must not produce inconsistent inventory balances.
- AC-072: Authorized users must be able to view stock levels and applicable inventory history.
- AC-073: Stock adjustments and wastage records must include applicable reasons and authorization.
- AC-074: Inventory operations must preserve transaction integrity.

### 3.11 Recipe and Cost Management

- AC-075: Authorized users must be able to create and manage recipes for applicable menu items.
- AC-076: Recipes must specify ingredients and quantities.
- AC-077: Recipe quantities must use compatible or convertible measurement units.
- AC-078: Recipe-based inventory consumption must be calculated using the applicable recipe version.
- AC-079: Recipe changes must not silently alter historical consumption or costing records.
- AC-080: The system must calculate ingredient-based recipe cost using recorded ingredient costs.
- AC-081: Menu items with missing or invalid recipe configurations must not produce falsely calculated inventory consumption.

### 3.12 Supplier and Purchasing

- AC-082: Authorized users must be able to create, view, update and manage supplier records.
- AC-083: Purchase orders must contain valid supplier and item information.
- AC-084: Purchase orders must support applicable order statuses.
- AC-085: Goods receiving must record received quantities.
- AC-086: Received stock must update inventory through traceable transactions.
- AC-087: Receiving must prevent unintended duplicate stock additions.
- AC-088: Supplier returns must be recorded and reflected in inventory where applicable.
- AC-089: Purchasing and receiving records must remain traceable.

### 3.13 Expenses

- AC-090: Authorized users must be able to record business expenses.
- AC-091: Expenses must contain required fields, including amount, category and date.
- AC-092: Expenses must support applicable approval statuses.
- AC-093: Expense approval must be restricted to authorized users.
- AC-094: Approved expenses must be included in applicable financial reporting.
- AC-095: Expense modifications and approvals must be traceable.

### 3.14 Cash Register Management

- AC-096: Authorized cashiers must be able to open register sessions.
- AC-097: Register sessions must record opening cash balances.
- AC-098: Cash transactions must be associated with applicable register sessions.
- AC-099: Authorized users must be able to close and reconcile register sessions.
- AC-100: Closing balances must be calculated from recorded register transactions.
- AC-101: Cash discrepancies must be identifiable during reconciliation.
- AC-102: Register reconciliation must preserve traceable records.
- AC-103: Unauthorized users must not be able to modify or close protected register sessions.

### 3.15 Reporting and Financial Analytics

- AC-104: Authorized users must be able to view reports based on recorded business transactions.
- AC-105: Reports must support applicable date and period filters.
- AC-106: Sales reports must reflect the applicable bill and payment records.
- AC-107: Revenue, payments received, refunds, expenses and profit must be represented as distinct financial concepts.
- AC-108: Gross profit must be calculated using net sales and applicable Cost of Goods Sold.
- AC-109: Profit calculations must account for configured applicable expenses.
- AC-110: Financial reports must not treat capital contributions as operating revenue.
- AC-111: Financial report access must be restricted according to permissions.
- AC-112: Report calculations must be reproducible from underlying transactional data.

### 3.16 Notifications and Alerts

- AC-113: The system must generate applicable notifications for configured operational events.
- AC-114: Notifications must be delivered to the intended users or roles.
- AC-115: Notification delivery failures must be identifiable where delivery logging is implemented.
- AC-116: Notifications must not disclose sensitive information to unauthorized recipients.
- AC-117: Duplicate event processing must not produce unintended duplicate notifications.

### 3.17 Feedback Management

- AC-118: Customers must be able to submit feedback through supported interfaces.
- AC-119: Feedback submission must validate applicable input constraints.
- AC-120: Authorized staff must be able to view and manage feedback.
- AC-121: Feedback records must preserve their association with relevant orders or customers where applicable.
- AC-122: Unauthorized users must not be able to access restricted feedback records.

### 3.18 Audit Logging

- AC-123: Sensitive actions must generate audit records.
- AC-124: Audit records must identify the actor, action, target and timestamp.
- AC-125: Applicable audit records must contain reason, result or before-and-after data where required.
- AC-126: Normal application users must not be able to modify or delete audit records.
- AC-127: Authorized users must be able to search and view applicable audit records.
- AC-128: Audit access must be restricted according to permissions.

### 3.19 System Reliability and Data Integrity

- AC-129: Failed transactional operations must not leave partially committed business data.
- AC-130: Concurrent operations must preserve applicable data integrity constraints.
- AC-131: API requests must return consistent error responses for handled failures.
- AC-132: Critical business operations must support applicable idempotency protections.
- AC-133: The application must recover from supported temporary service failures without silently corrupting business data.
- AC-134: Database constraints must enforce applicable uniqueness and relationship integrity.
- AC-135: Critical business records must not be silently deleted where historical traceability is required.

### 3.20 Backup, Recovery and Deployment

- AC-136: The application must be deployable using the documented deployment procedure.
- AC-137: Deployment configuration must separate environment-specific settings from application code.
- AC-138: Sensitive credentials must not be committed to the repository.
- AC-139: Database backups must be created using the documented backup procedure.
- AC-140: Backup restoration must be validated through a documented recovery test.
- AC-141: Application services must expose appropriate health-check functionality.
- AC-142: Deployment and recovery procedures must be documented and verifiable.

### 3.21 Interface and Usability

- AC-143: The interface must provide appropriate navigation for authorized roles.
- AC-144: Forms must validate required fields and invalid input.
- AC-145: Users must receive understandable feedback for successful and failed actions.
- AC-146: Loading, empty and error states must be handled for relevant interfaces.
- AC-147: The application must support the intended desktop and mobile-responsive layouts.
- AC-148: Interactive components must support appropriate keyboard navigation.
- AC-149: Important information must not rely exclusively on color to communicate status.
- AC-150: Critical workflows must be usable without unnecessary navigation or repeated data entry.

---

## 4. Acceptance and Verification Process

Each acceptance criterion must be verified through one or more applicable methods:

- Unit testing
- Integration testing
- API testing
- End-to-end testing
- Manual functional testing
- Security testing
- Data integrity testing
- Recovery testing

Criteria may be marked as:

| Status | Description |
|---|---|
| NOT TESTED | Verification has not been performed |
| PASS | Criterion verified successfully |
| FAIL | Criterion does not meet its defined condition |
| BLOCKED | Verification cannot proceed due to a dependency |
| NOT APPLICABLE | Criterion is outside the implemented or approved scope |

---

## 5. Acceptance Definition

A module is considered accepted when:

1. All applicable acceptance criteria have been verified.
2. Critical and high-severity defects affecting the module are resolved.
3. Required authorization and data integrity checks pass.
4. Applicable tests are documented.
5. The implementation is consistent with the approved requirements and workflows.

The project is considered ready for final demonstration when the critical business workflows have been verified end-to-end and all release-blocking defects have been resolved.

---

## 6. Document Status

This document establishes the initial acceptance criteria baseline.

Criteria may be refined during implementation and testing when necessary, provided changes remain consistent with the approved project scope and requirements.

<!-- VERIFIED_ACCEPTANCE_BASELINE -->
## Verified implementation baseline

The current deployed application uses React, TypeScript, Vite and Tailwind CSS
for the frontend; Python 3.12, FastAPI and SQLAlchemy 2.x for the backend;
PostgreSQL 16 for persistent data; Alembic for schema migrations; and Nginx
within a four-service Docker Compose deployment (`db`, `migrate`, `backend`,
`frontend`).

The application exposes REST endpoints under `/api/v1` and delivers
real-time operational events using Server-Sent Events at
`/api/v1/events/stream`.

Verified billing capabilities include configurable percentage/fixed service
charges, named custom tax, persisted bill calculation snapshots, rounding
adjustments, multiple and partial payments, outstanding-balance calculation,
and visible unpaid/partially-paid/paid states.
