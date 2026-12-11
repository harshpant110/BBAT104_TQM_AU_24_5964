# Restaurant Management & Smart POS Web Application

## 1. Document Information

| Field | Value |
|---|---|
| Project | Restaurant Management & Smart POS Web Application |
| Document | System Requirements Specification (SRS) |
| Version | 0.1 — Initial Draft |
| Status | Draft |
| Architecture Direction | Modular Monolith |
| Primary Backend | Python / FastAPI |
| Primary Database | PostgreSQL |
| Primary Frontend | React / TypeScript |

---

## 2. Project Overview

The Restaurant Management & Smart POS Web Application is a web-based platform designed to manage restaurant operations through a centralized system.

The system will support dine-in service, waiter-assisted ordering, customer QR ordering, takeaway orders, kitchen operations, table reservations, billing, payment recording, ingredient-based inventory management, staff permissions, and business reporting.

The application will provide different interfaces and capabilities according to the responsibilities and permissions of its users.

The initial deployment will support a single restaurant location.

---

## 3. Problem Statement

Restaurants may rely on disconnected systems or manual processes for managing orders, tables, reservations, inventory, kitchen operations, billing, expenses and business performance.

These disconnected processes can lead to:

- Order processing errors.
- Delays in kitchen communication.
- Poor visibility into table availability.
- Ingredient shortages and excessive wastage.
- Inaccurate inventory records.
- Billing inconsistencies.
- Unauthorized operational changes.
- Difficulty monitoring business performance.
- Limited visibility into actual profitability.

The proposed system will centralize these operations and provide consistent, traceable workflows.

---

## 4. Project Objectives

The system aims to:

1. Centralize restaurant operations.
2. Support dine-in and takeaway order workflows.
3. Allow customers to order through table-specific QR codes.
4. Provide public table availability and reservation functionality.
5. Improve communication between waiters, kitchen staff and cashiers.
6. Track ingredient inventory through recipes and stock movements.
7. Provide reliable billing and payment records.
8. Implement configurable role-based and user-specific permissions.
9. Maintain traceable records of important business actions.
10. Provide meaningful operational and financial reports.
11. Support a responsive web interface across desktop, tablet and mobile devices.
12. Provide a maintainable, testable and deployable application.

---

## 5. Project Scope

### 5.1 Included in Initial Release

- Single restaurant location.
- Dine-in operations.
- Table and floor management.
- Waiter-assisted ordering.
- Customer QR menu and ordering.
- Takeaway counter orders.
- Public table availability.
- Table reservations.
- Kitchen order management.
- Menu and category management.
- Customer management.
- Billing and payment records.
- Cash, UPI and card payment recording.
- Online payment gateway integration, subject to provider configuration.
- Recipe-based ingredient inventory.
- Stock reservations and consumption tracking.
- Supplier management.
- Purchase orders and goods receiving.
- Inventory adjustment and wastage tracking.
- Expenses.
- Cash register management and reconciliation.
- Staff accounts.
- Configurable roles and permissions.
- User-specific permission overrides.
- Audit logs.
- Operational and financial reporting.
- Notifications.
- Responsive web application.
- Automated testing.
- Docker-based deployment.

### 5.2 Excluded from Initial Release

- Multi-branch restaurant management.
- Delivery fleet management.
- Third-party delivery platform integrations.
- Native Android or iOS applications.
- Payroll processing.
- Advanced accounting or statutory accounting software.
- Automated supplier marketplace.
- Franchise management.
- Advanced loyalty and reward programs.
- AI-based demand forecasting.
- Automated tax filing.

These may be considered for future versions.

---

## 6. Stakeholders and User Types

### 6.1 Owner

The Owner has ultimate business authority.

Responsibilities include:

- Monitoring business performance.
- Reviewing revenue, costs and profitability.
- Managing capital and financial records.
- Reviewing operational reports.
- Managing business settings.
- Managing ownership-level permissions.
- Delegating administrative authority.
- Reviewing audit records.

### 6.2 Admin

The Admin manages system users, roles and delegated permissions.

Responsibilities include:

- Creating and managing staff accounts.
- Assigning roles.
- Configuring role permissions.
- Granting or denying individual permissions where authorized.
- Managing account activation and deactivation.
- Reviewing permission change history.

Admin privileges must not automatically provide unrestricted financial or ownership authority.

### 6.3 Manager

The Manager oversees day-to-day restaurant operations.

Responsibilities include:

- Monitoring orders and tables.
- Managing reservations.
- Monitoring kitchen operations.
- Managing staff operational assignments.
- Managing menu availability.
- Reviewing stock alerts.
- Approving delegated discounts, voids and refunds.
- Managing purchasing workflows.
- Reviewing operational reports.
- Managing register operations within delegated permissions.

### 6.4 Waiter

The Waiter manages assigned or permitted dine-in operations.

Responsibilities include:

- Viewing table status.
- Opening table sessions.
- Creating orders.
- Adding or modifying order items within permitted stages.
- Sending orders to the kitchen.
- Receiving kitchen readiness notifications.
- Marking orders as served.
- Requesting bills.
- Transferring tables when authorized.

### 6.5 Chef

The Chef manages kitchen preparation.

Responsibilities include:

- Viewing kitchen tickets.
- Accepting preparation tasks.
- Updating preparation status.
- Marking individual items ready.
- Marking orders ready.
- Viewing item instructions.
- Reporting unavailable ingredients.
- Reporting wastage.
- Requesting stock replenishment.

### 6.6 Cashier

The Cashier handles billing and payment operations.

Responsibilities include:

- Viewing orders awaiting billing.
- Generating bills.
- Recording payments.
- Processing permitted payment combinations.
- Issuing receipts.
- Managing register transactions.
- Performing cash reconciliation.
- Processing refunds when authorized.

### 6.7 Customer

Customers may use the public-facing application without creating a staff account.

Responsibilities and capabilities include:

- Viewing the menu.
- Viewing bookable table availability.
- Creating reservations.
- Accessing table-specific QR menus.
- Placing orders.
- Providing order instructions.
- Tracking their own orders.
- Requesting bills.
- Making online payments where enabled.
- Providing feedback.

---

## 7. Functional Requirements

### 7.1 Authentication and User Management

- FR-001: The system shall allow authorized staff to authenticate.
- FR-002: The system shall allow staff to log out.
- FR-003: The system shall allow authorized administrators to create staff accounts.
- FR-004: The system shall allow authorized administrators to activate or deactivate staff accounts.
- FR-005: The system shall associate staff accounts with roles.
- FR-006: The system shall support configurable role permissions.
- FR-007: The system shall support authorized user-specific permission overrides.
- FR-008: The system shall record permission changes.
- FR-009: The system shall prevent unauthorized privilege escalation.
- FR-010: The system shall protect ownership-level permissions.
- FR-011: The system shall prevent removal or deactivation of the last active Owner without an authorized ownership transfer procedure.

### 7.2 Role and Permission Management

- FR-012: The system shall provide a configurable permission catalogue.
- FR-013: The system shall allow authorized administrators to assign permissions to roles.
- FR-014: The system shall allow authorized administrators to override selected permissions for individual users.
- FR-015: The system shall support permission grants and explicit denials where applicable.
- FR-016: The system shall enforce permissions at the backend.
- FR-017: The system shall record changes to roles and permissions in audit records.
- FR-018: The system shall protect restricted Owner-level permissions from unauthorized delegation.

### 7.3 Restaurant and Table Management

- FR-019: The system shall support restaurant tables.
- FR-020: Each table shall have a unique table identifier.
- FR-021: Each table shall support a seating capacity.
- FR-022: Each table shall support an assigned section.
- FR-023: Each table shall have a secure QR ordering token.
- FR-024: Authorized staff shall be able to view the restaurant floor plan.
- FR-025: The system shall support table states including Available, Reserved, Occupied, Ordering, Bill Requested, Cleaning and Out of Service.
- FR-026: Authorized staff shall be able to change table states according to operational rules.
- FR-027: The system shall support table sessions.
- FR-028: A table session shall support multiple orders during the same dining session.
- FR-029: The system shall prevent unauthorized access to table sessions.
- FR-030: The system shall support table transfer where authorized.

### 7.4 Reservations and Public Availability

- FR-031: Customers shall be able to check public bookable table availability.
- FR-032: Customers shall be able to select a date, time and party size.
- FR-033: The system shall calculate available reservation slots.
- FR-034: Customers shall be able to submit reservations.
- FR-035: The system shall support reservation confirmation policies.
- FR-036: The system shall support reservation modification and cancellation according to policy.
- FR-037: The system shall prevent conflicting reservations.
- FR-038: The system shall consider table capacity.
- FR-039: The system shall account for configured dining duration and cleaning buffer.
- FR-040: Authorized staff shall be able to manage reservations.
- FR-041: Reservation overrides shall be authorized and audited.
- FR-042: Public availability shall not expose private customer information or unrestricted live occupancy data.

### 7.5 Menu Management

- FR-043: Authorized staff shall be able to create menu categories.
- FR-044: Authorized staff shall be able to create menu items.
- FR-045: Menu items shall have names, descriptions, prices and availability information.
- FR-046: Menu items shall be associated with categories.
- FR-047: Authorized staff shall be able to update menu items.
- FR-048: Menu items shall support activation and deactivation.
- FR-049: Menu items shall support availability controls.
- FR-050: Customers shall be able to view available menu items.
- FR-051: The system shall preserve historical item prices in completed orders.

### 7.6 Customer Management

- FR-052: Authorized staff shall be able to manage customer records.
- FR-053: The system shall support customer search.
- FR-054: Customer records shall support relevant contact information.
- FR-055: Customer data shall be protected against unauthorized access.
- FR-056: Public customers shall not be required to create an account for basic QR ordering.

### 7.7 Order Management

- FR-057: The system shall support dine-in orders.
- FR-058: The system shall support waiter-created orders.
- FR-059: The system shall support customer QR orders.
- FR-060: The system shall support takeaway orders.
- FR-061: The system shall use a unified order processing workflow across supported channels.
- FR-062: Orders shall contain one or more order items.
- FR-063: Order items shall preserve the selling price at the time of order.
- FR-064: Orders shall support quantity and customer instructions.
- FR-065: The system shall validate menu item availability before order confirmation.
- FR-066: The system shall validate inventory availability according to inventory reservation rules.
- FR-067: The system shall assign unique order identifiers.
- FR-068: The system shall support order cancellation according to authorization and business rules.
- FR-069: The system shall record order status history.
- FR-070: The system shall support additional orders within an active dine-in session.
- FR-071: The system shall support order tracking for authorized staff and customers.

### 7.8 Kitchen Management

- FR-072: The system shall create kitchen tickets for confirmed orders.
- FR-073: The system shall display kitchen orders through a kitchen interface.
- FR-074: Kitchen staff shall be able to accept preparation tasks.
- FR-075: Kitchen staff shall be able to update preparation status.
- FR-076: The system shall support item-level preparation status.
- FR-077: Kitchen staff shall be able to mark individual items ready.
- FR-078: The system shall support order-level readiness.
- FR-079: The system shall notify relevant staff when items are ready.
- FR-080: The system shall support kitchen instructions.
- FR-081: Kitchen staff shall be able to report unavailable ingredients.

### 7.9 Billing

- FR-082: The system shall generate bills for orders.
- FR-083: Bills shall include applicable order items, quantities, prices, discounts and taxes.
- FR-084: The system shall calculate totals using defined calculation rules.
- FR-085: The system shall preserve billing records.
- FR-086: The system shall support authorized bill adjustments.
- FR-087: The system shall support bill requests from dine-in customers.
- FR-088: The system shall support billing for takeaway orders.
- FR-089: The system shall support split payments where permitted.
- FR-090: The system shall support discounts subject to permissions.
- FR-091: The system shall support refunds subject to authorization.
- FR-092: The system shall record billing history.

### 7.10 Payment Management

- FR-093: The system shall support Cash payment records.
- FR-094: The system shall support UPI payment records.
- FR-095: The system shall support Card payment records.
- FR-096: The system shall support online payment integration where configured.
- FR-097: The system shall distinguish payment method from payment status.
- FR-098: The system shall support pending, paid, partially paid, failed, refunded and partially refunded payment states where applicable.
- FR-099: The system shall support multiple payment records against a bill where permitted.
- FR-100: The system shall verify online payment results server-side.
- FR-101: The system shall prevent duplicate payment processing.
- FR-102: The system shall maintain payment and refund history.

### 7.11 Inventory Management

- FR-103: The system shall maintain an ingredient catalogue.
- FR-104: Ingredients shall have defined units of measurement.
- FR-105: The system shall support appropriate unit conversions.
- FR-106: The system shall maintain inventory quantities.
- FR-107: The system shall support recipe definitions for menu items.
- FR-108: Recipes shall specify ingredient quantities.
- FR-109: The system shall support recipe versioning.
- FR-110: The system shall calculate ingredient requirements for orders.
- FR-111: The system shall reserve ingredient stock during order confirmation according to defined rules.
- FR-112: The system shall release stock reservations when eligible orders are cancelled.
- FR-113: The system shall record stock consumption.
- FR-114: The system shall maintain stock movement history.
- FR-115: The system shall support inventory adjustments.
- FR-116: The system shall support wastage records.
- FR-117: The system shall support low-stock alerts.
- FR-118: The system shall support expiry tracking where applicable.
- FR-119: The system shall support inventory valuation.
- FR-120: The system shall prevent unauthorized stock changes.
- FR-121: The system shall handle concurrent stock reservations without allowing the same available quantity to be reserved twice.

### 7.12 Purchasing and Suppliers

- FR-122: The system shall support supplier records.
- FR-123: Authorized staff shall be able to create purchase requests.
- FR-124: The system shall support purchase orders.
- FR-125: The system shall support goods receiving.
- FR-126: Received goods shall update inventory according to receiving rules.
- FR-127: The system shall record purchase history.
- FR-128: The system shall support purchase approvals where configured.
- FR-129: The system shall maintain purchasing records.

### 7.13 Expenses and Cash Registers

- FR-130: The system shall support expense recording.
- FR-131: Expenses shall support categories.
- FR-132: Expenses shall support dates, amounts and relevant descriptions.
- FR-133: Authorized staff shall be able to manage expenses.
- FR-134: The system shall support cash register opening records.
- FR-135: The system shall support cash register closing records.
- FR-136: The system shall support register transaction records.
- FR-137: The system shall support cash reconciliation.
- FR-138: Reconciliation differences shall be recorded.
- FR-139: Financial records shall not be destructively deleted by unauthorized users.

### 7.14 Owner Financial Management

- FR-140: The Owner shall be able to review revenue reports.
- FR-141: The Owner shall be able to review Cost of Goods Sold (COGS).
- FR-142: The Owner shall be able to review gross profit.
- FR-143: The Owner shall be able to review operating expenses.
- FR-144: The Owner shall be able to review operating profit according to defined calculations.
- FR-145: The Owner shall be able to review net profit according to defined calculations.
- FR-146: The Owner shall be able to review profit margins.
- FR-147: The Owner shall be able to review inventory valuation.
- FR-148: The Owner shall be able to record capital contributions.
- FR-149: The Owner shall be able to record investments and capital expenditure.
- FR-150: The Owner shall be able to record owner withdrawals.
- FR-151: The Owner shall be able to record liabilities and repayments where applicable.
- FR-152: The Owner shall be able to review cash flow information.
- FR-153: The Owner shall be able to review ROI and break-even reports where sufficient data exists.
- FR-154: The Owner shall be able to review menu profitability.
- FR-155: The system shall distinguish revenue, expenses, capital, liabilities, tax collections and owner withdrawals.

### 7.15 Reporting

- FR-156: The system shall support daily sales reports.
- FR-157: The system shall support date-range reports.
- FR-158: The system shall support order reports.
- FR-159: The system shall support menu performance reports.
- FR-160: The system shall support inventory reports.
- FR-161: The system shall support wastage reports.
- FR-162: The system shall support purchase reports.
- FR-163: The system shall support expense reports.
- FR-164: The system shall support cash register reports.
- FR-165: The system shall support authorized financial reports.
- FR-166: The system shall support report exports where authorized.

### 7.16 Audit Logging

- FR-167: The system shall record important administrative and business actions.
- FR-168: Audit records shall identify the responsible actor where possible.
- FR-169: Audit records shall include action, target and timestamp.
- FR-170: Audit records shall support relevant change information.
- FR-171: Audit records shall cover permission changes, stock adjustments, discounts, refunds, cancellations, menu changes and financial changes.
- FR-172: Unauthorized users shall not be able to alter or delete audit records.

### 7.17 Notifications

- FR-173: The system shall notify relevant staff about new orders.
- FR-174: The system shall notify waiters about ready items.
- FR-175: The system shall notify relevant staff about order changes.
- FR-176: The system shall support low-stock notifications.
- FR-177: The system shall support reservation notifications.
- FR-178: The system shall support payment-related notifications where applicable.

### 7.18 Customer Feedback

- FR-179: Customers shall be able to submit feedback through supported interfaces.
- FR-180: The system shall associate feedback with relevant order information where permitted.
- FR-181: Authorized staff shall be able to review feedback.

---

## 8. Business Rules

### 8.1 Orders

- BR-001: All order channels shall use a unified order processing engine.
- BR-002: A confirmed order shall have an identifiable order history.
- BR-003: Selling prices shall be preserved at order time.
- BR-004: Menu availability shall be validated before confirmation.
- BR-005: Order cancellation shall follow defined authorization and inventory rules.

### 8.2 Inventory

- BR-006: Inventory shall be tracked at ingredient level.
- BR-007: Recipe requirements shall determine ingredient consumption.
- BR-008: Adding items to a cart shall not deduct stock.
- BR-009: Stock reservation shall occur during order confirmation according to the finalized workflow.
- BR-010: Eligible cancellations shall release reservations.
- BR-011: Stock reservation shall be concurrency-safe.
- BR-012: Stock movements shall be recorded rather than silently overwritten.
- BR-013: Unit conversions shall be explicitly defined.
- BR-014: Historical order costs shall not be silently rewritten by recipe changes.

### 8.3 Tables and Reservations

- BR-015: A table shall not have conflicting reservations for the same time period.
- BR-016: Table capacity shall be considered during availability calculation.
- BR-017: Reservation duration and cleaning buffers shall be configurable.
- BR-018: A table session may contain multiple orders.
- BR-019: Closing a dining session shall not immediately make a table available if cleaning is required.
- BR-020: Public availability shall not reveal private occupancy information.

### 8.4 Billing and Payments

- BR-021: A bill and its payment records shall be separate entities.
- BR-022: One bill may have multiple payment records where permitted.
- BR-023: Payment method and payment status shall be separate.
- BR-024: Online payment confirmation shall be verified server-side.
- BR-025: Refunds shall be recorded rather than deleting original payments.
- BR-026: Financial modifications shall be authorized and audited.
- BR-027: Applicable taxes shall be calculated according to configured rules.

### 8.5 Financial Reporting

- BR-028: Revenue shall not be treated as equivalent to cash received.
- BR-029: Capital contributions shall not be classified as sales revenue.
- BR-030: Owner withdrawals shall not automatically be classified as operating expenses.
- BR-031: Taxes collected on behalf of authorities shall not automatically be classified as restaurant revenue.
- BR-032: COGS shall be based on defined ingredient cost calculation rules.
- BR-033: Profit reports shall clearly identify their calculation basis.

### 8.6 Permissions

- BR-034: Backend authorization shall be mandatory for protected operations.
- BR-035: Frontend visibility alone shall not be considered authorization.
- BR-036: User-specific overrides shall follow the finalized permission evaluation rules.
- BR-037: Protected Owner permissions shall not be granted through unauthorized delegation.
- BR-038: Permission changes shall be audited.
- BR-039: Admin shall not automatically have unrestricted financial or ownership permissions.

---

## 9. Non-Functional Requirements

### 9.1 Security

- NFR-001: Passwords shall be stored using an appropriate password hashing algorithm.
- NFR-002: Authentication shall use secure session management.
- NFR-003: Protected endpoints shall enforce authorization.
- NFR-004: Sensitive information shall not be exposed unnecessarily.
- NFR-005: Online payment verification shall be server-side.
- NFR-006: Public QR access shall use secure, unguessable identifiers.
- NFR-007: The system shall validate user input.
- NFR-008: The system shall protect against common web application vulnerabilities.
- NFR-009: Secrets shall not be committed to source control.
- NFR-010: Important administrative and financial actions shall be auditable.

### 9.2 Reliability and Integrity

- NFR-011: Database transactions shall protect critical operations.
- NFR-012: Order confirmation and stock reservation shall maintain integrity.
- NFR-013: Reservation operations shall prevent conflicting allocations.
- NFR-014: Payment processing shall avoid duplicate transaction effects.
- NFR-015: Financial and stock movement records shall preserve historical integrity.
- NFR-016: Database backups shall be supported.
- NFR-017: Recovery procedures shall be documented.

### 9.3 Performance

- NFR-018: Normal application operations should provide responsive feedback.
- NFR-019: Order confirmation shall avoid unnecessary blocking operations.
- NFR-020: Reports shall use appropriate database queries and indexing.
- NFR-021: Real-time updates shall not require excessive polling where an appropriate real-time mechanism can be used.
- NFR-022: Performance targets shall be established and measured before release.

### 9.4 Usability

- NFR-023: The application shall provide interfaces appropriate to each role.
- NFR-024: The application shall support desktop, tablet and mobile layouts.
- NFR-025: Important operational states shall be visually distinguishable.
- NFR-026: Validation errors shall be understandable.
- NFR-027: Critical actions shall provide feedback.
- NFR-028: Operational workflows shall minimize unnecessary steps.

### 9.5 Maintainability

- NFR-029: The backend shall use a modular architecture.
- NFR-030: The frontend shall use maintainable component structures.
- NFR-031: Database changes shall be managed through migrations.
- NFR-032: Business logic shall be separated from transport and presentation logic.
- NFR-033: The project shall have automated tests.
- NFR-034: Technical documentation shall be maintained.
- NFR-035: The application shall avoid unnecessary architectural complexity.

### 9.6 Compatibility

- NFR-036: The application shall support modern browsers.
- NFR-037: The application shall provide responsive web access.
- NFR-038: Deployment shall support containerized environments.

### 9.7 Observability

- NFR-039: The application shall produce useful application logs.
- NFR-040: Errors shall be identifiable and diagnosable.
- NFR-041: Important business events shall be traceable.
- NFR-042: Health checks shall be available for deployment and monitoring.

---

## 10. System Constraints

- SC-001: The initial release shall support one restaurant location.
- SC-002: The system shall use a web-based architecture.
- SC-003: The backend technology direction is Python and FastAPI.
- SC-004: The database technology direction is PostgreSQL.
- SC-005: The frontend technology direction is React and TypeScript.
- SC-006: The architecture shall initially be a modular monolith.
- SC-007: The system shall not require a native mobile application for initial release.
- SC-008: External payment gateway capabilities shall depend on provider availability and configuration.
- SC-009: Delivery management is excluded from the initial release.
- SC-010: Advanced accounting functionality is excluded from the initial release.

---

## 11. Success Criteria

The initial release shall be considered successful when:

1. Staff can authenticate securely.
2. Permissions are enforced at the backend.
3. Admins can manage delegated staff permissions.
4. Owners retain protected business authority.
5. Tables and table sessions operate correctly.
6. Customers can view public reservation availability.
7. Reservation conflicts are prevented.
8. Customers can place QR orders.
9. Waiters can create and manage permitted orders.
10. Takeaway orders can be processed.
11. Kitchen staff can process tickets.
12. Item-level kitchen readiness is supported.
13. Bills can be generated accurately.
14. Supported payment records can be processed.
15. Refund workflows are authorized and auditable.
16. Inventory is tracked through ingredients and recipes.
17. Stock reservations are concurrency-safe.
18. Inventory movements and wastage are traceable.
19. Purchasing and receiving workflows operate correctly.
20. Owner and manager reports use defined business calculations.
21. Important business operations are auditable.
22. Automated tests cover critical workflows.
23. The application can be deployed using documented procedures.
24. The application and its operational procedures are documented.

---

## 12. Requirement Status

This document is an initial requirements draft.

The following areas require detailed design and approval before implementation:

- Permission catalogue and authorization rules.
- Reservation allocation rules.
- Order and kitchen state transitions.
- Inventory reservation and consumption policies.
- Unit conversion rules.
- Recipe costing and inventory valuation.
- Tax and discount calculation policies.
- Refund and cancellation rules.
- Financial reporting definitions.
- Online payment integration details.
- Performance targets.
- Backup and recovery objectives.

These details shall be finalized through subsequent Phase 1 design documents.

---

## 13. Additional System Requirements

### 13.1 Network and Connectivity

- NFR-043: The system shall document its dependency on network connectivity for operational functionality.
- NFR-044: The system shall communicate connectivity-related failures clearly to users.
- NFR-045: The system shall not silently lose confirmed transactions during network failures.
- NFR-046: The initial release shall not claim full offline POS functionality unless an offline workflow is explicitly designed, implemented and tested.
- NFR-047: The system shall support appropriate retry and recovery mechanisms for interrupted requests.

### 13.2 Transaction Safety and Idempotency

- NFR-048: Critical operations shall be designed to prevent unintended duplicate effects when requests are retried.
- NFR-049: Order confirmation shall protect against duplicate order creation caused by repeated requests.
- NFR-050: Payment operations shall protect against duplicate payment effects.
- NFR-051: Inventory reservation operations shall preserve stock integrity during retries.
- NFR-052: Critical transaction outcomes shall be recoverable and traceable.

### 13.3 Data Privacy and Protection

- NFR-053: Customer and staff information shall be accessible only to authorized users and processes.
- NFR-054: The system shall collect only information necessary for defined functionality.
- NFR-055: Sensitive information shall not be unnecessarily included in application logs.
- NFR-056: Public interfaces shall not expose internal staff, financial, operational or customer information.
- NFR-057: Data retention and deletion policies shall be defined for relevant data categories.
- NFR-058: Financial, transaction and audit records shall follow applicable retention requirements.

### 13.4 Time and Date Handling

- NFR-059: The system shall use a consistent internal timestamp storage policy.
- NFR-060: The restaurant's configured timezone shall be used for operational date and time presentation.
- NFR-061: Reservations, business reports, register shifts and operational records shall use consistent timezone rules.
- NFR-062: Date-range reports shall define their time boundaries consistently.

### 13.5 Accessibility

- NFR-063: The frontend shall aim to follow WCAG 2.2 AA accessibility guidelines where applicable.
- NFR-064: Interfaces shall support keyboard navigation where applicable.
- NFR-065: Important status information shall not rely solely on color.
- NFR-066: Form fields shall have understandable labels and validation feedback.
- NFR-067: The application shall support readable layouts across relevant screen sizes.

### 13.6 Recovery and Continuity

- NFR-068: The system shall support documented database backup procedures.
- NFR-069: Database recovery procedures shall be documented and tested.
- NFR-070: Recovery testing shall verify data integrity after restoration.
- NFR-071: Backup retention policies shall be defined.
- NFR-072: Recovery objectives shall be defined before production deployment.

---

## 14. Additional Business Rules

- BR-040: Changes to confirmed orders shall follow defined amendment rules.
- BR-041: Changes to orders already accepted by the kitchen shall be traceable.
- BR-042: Confirmed transaction records shall not be silently overwritten.
- BR-043: Duplicate requests shall not create unintended duplicate business transactions.
- BR-044: Reservation allocation, walk-in allocation and table assignment shall use consistent availability rules.
- BR-045: Completed transactions shall retain the relevant historical prices, discounts, tax calculations and other transaction details.
- BR-046: Data retention and deletion shall not violate financial, audit or other applicable record-retention requirements.
- BR-047: The system shall distinguish between operationally reversible actions and actions requiring corrective transactions or authorized reversal procedures.

<!-- VERIFIED_IMPLEMENTATION_BASELINE -->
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
