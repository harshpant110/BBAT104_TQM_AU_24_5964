# API Specification

## 1. Overview

The application exposes a REST API through FastAPI. Real-time operational updates are delivered through Server-Sent Events (SSE).

The API supports authentication, restaurant operations, orders, kitchen management, billing, inventory, purchasing, finance, reporting and administration.

## 2. API Conventions

| Property | Convention |
|---|---|
| API style | REST |
| API version | `/api/v1` |
| Request format | JSON |
| Response format | JSON |
| Authentication | Server-managed sessions |
| Authorization | Server-side RBAC and permission overrides |
| Real-time communication | Server-Sent Events (SSE) |
| HTTP transport | HTTPS in production |
| Error handling | Consistent structured responses |

## 3. Authentication

### Base Path

`/api/v1/auth`

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/login` | Authenticate user |
| POST | `/logout` | Terminate session |
| GET | `/me` | Retrieve authenticated user |
| POST | `/change-password` | Change password |
| POST | `/forgot-password` | Initiate password recovery where configured |
| POST | `/reset-password` | Complete password reset where configured |

Authentication must be enforced on protected endpoints.

Sessions must be securely managed and appropriately invalidated.

## 4. Users and Permissions

### Users

Base path: `/api/v1/users`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List users |
| POST | `/` | Create user |
| GET | `/{user_id}` | Retrieve user |
| PATCH | `/{user_id}` | Update user |
| PATCH | `/{user_id}/status` | Change user status |
| PATCH | `/{user_id}/role` | Assign role |
| GET | `/{user_id}/permissions` | Retrieve effective permissions |
| PUT | `/{user_id}/permission-overrides` | Manage permission overrides |

### Roles

Base path: `/api/v1/roles`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List roles |
| GET | `/{role_id}` | Retrieve role |
| GET | `/{role_id}/permissions` | Retrieve role permissions |

### Permissions

Base path: `/api/v1/permissions`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List available permission definitions |

Role and permission changes must be subject to protected authorization rules.

## 5. Restaurant Settings

Base path: `/api/v1/settings`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | Retrieve restaurant settings |
| PATCH | `/` | Update permitted settings |
| GET | `/tax-rates` | List tax configuration |
| POST | `/tax-rates` | Create tax configuration |
| PATCH | `/tax-rates/{tax_rate_id}` | Update tax configuration |
| GET | `/service-settings` | Retrieve operational configuration |
| PATCH | `/service-settings` | Update operational configuration |

## 6. Tables

Base path: `/api/v1/tables`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List tables |
| POST | `/` | Create table |
| GET | `/{table_id}` | Retrieve table |
| PATCH | `/{table_id}` | Update table |
| PATCH | `/{table_id}/status` | Update operational status |
| POST | `/{table_id}/sessions` | Start table session |
| GET | `/{table_id}/sessions` | Retrieve table sessions |
| POST | `/{table_id}/sessions/{session_id}/close` | Close table session |

Table state changes must follow operational rules.

## 7. Reservations

Base path: `/api/v1/reservations`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List reservations |
| POST | `/` | Create reservation |
| GET | `/{reservation_id}` | Retrieve reservation |
| PATCH | `/{reservation_id}` | Update reservation |
| POST | `/{reservation_id}/confirm` | Confirm reservation |
| POST | `/{reservation_id}/cancel` | Cancel reservation |
| POST | `/{reservation_id}/check-in` | Check in customer |
| POST | `/{reservation_id}/assign-tables` | Assign tables |
| GET | `/availability` | Retrieve bookable availability |

Availability must not expose unauthorized internal occupancy or customer information.

## 8. Menu

Base path: `/api/v1/menu`

### Categories

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/categories` | List categories |
| POST | `/categories` | Create category |
| PATCH | `/categories/{category_id}` | Update category |
| DELETE | `/categories/{category_id}` | Delete where permitted |

### Menu Items

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/items` | List menu items |
| POST | `/items` | Create menu item |
| GET | `/items/{item_id}` | Retrieve menu item |
| PATCH | `/items/{item_id}` | Update menu item |
| PATCH | `/items/{item_id}/availability` | Update availability |

### Variants and Add-ons

Additional endpoints may be provided under menu item resources for managing variants, add-on groups and add-ons.

Historical orders must preserve the applicable item pricing and configuration.

## 9. Customers

Base path: `/api/v1/customers`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List/search customers |
| POST | `/` | Create customer |
| GET | `/{customer_id}` | Retrieve customer |
| PATCH | `/{customer_id}` | Update customer |
| GET | `/{customer_id}/orders` | Retrieve customer order history |

Customer data access must follow applicable permissions.

## 10. Orders

Base path: `/api/v1/orders`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List/search orders |
| POST | `/` | Create order |
| GET | `/{order_id}` | Retrieve order |
| PATCH | `/{order_id}` | Amend permitted order details |
| POST | `/{order_id}/items` | Add items |
| PATCH | `/{order_id}/items/{item_id}` | Modify item |
| DELETE | `/{order_id}/items/{item_id}` | Remove item where permitted |
| POST | `/{order_id}/submit` | Submit order |
| POST | `/{order_id}/cancel` | Cancel order |
| POST | `/{order_id}/discounts` | Apply permitted discount |
| GET | `/{order_id}/history` | Retrieve order history |

Orders must support applicable ordering sources:

- Waiter-assisted dine-in
- Customer QR ordering
- Takeaway

Order amendments and cancellations must respect lifecycle and approval rules.

## 11. Kitchen

Base path: `/api/v1/kitchen`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/tickets` | Retrieve kitchen tickets |
| GET | `/tickets/{ticket_id}` | Retrieve ticket |
| PATCH | `/tickets/{ticket_id}/items/{item_id}/status` | Update kitchen item status |
| POST | `/tickets/{ticket_id}/hold` | Hold ticket where supported |
| POST | `/tickets/{ticket_id}/resume` | Resume ticket where supported |

Kitchen operations must maintain traceability and follow the kitchen lifecycle.

## 12. Bills

Base path: `/api/v1/bills`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List bills |
| POST | `/` | Generate bill |
| GET | `/{bill_id}` | Retrieve bill |
| POST | `/{bill_id}/finalize` | Finalize bill where applicable |
| POST | `/{bill_id}/discounts` | Apply authorized discount |

Bill generation must follow order and billing rules.

## 13. Payments and Refunds

Base path: `/api/v1/payments`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List payments |
| POST | `/` | Record payment |
| GET | `/{payment_id}` | Retrieve payment |
| POST | `/{payment_id}/refunds` | Initiate or record refund |
| GET | `/{payment_id}/refunds` | Retrieve refund history |

Payment records must preserve transaction history.

Payment and refund operations must be appropriately authorized and validated.

External payment integrations must verify payment results server-side.

## 14. Inventory

Base path: `/api/v1/inventory`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/ingredients` | List ingredients |
| POST | `/ingredients` | Create ingredient |
| GET | `/ingredients/{ingredient_id}` | Retrieve ingredient |
| PATCH | `/ingredients/{ingredient_id}` | Update ingredient |
| GET | `/stock` | Retrieve stock |
| GET | `/transactions` | Retrieve inventory ledger |
| POST | `/adjustments` | Record stock adjustment |
| POST | `/wastage` | Record wastage |
| GET | `/reservations` | Retrieve stock reservations |

Inventory modifications must create appropriate traceable inventory transactions.

## 15. Recipes

Base path: `/api/v1/recipes`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List recipes |
| POST | `/` | Create recipe |
| GET | `/{recipe_id}` | Retrieve recipe |
| PATCH | `/{recipe_id}` | Update recipe |
| GET | `/{recipe_id}/versions` | Retrieve recipe versions |

Recipe changes must preserve historical costing and applicable transaction integrity.

## 16. Suppliers and Purchasing

### Suppliers

Base path: `/api/v1/suppliers`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List suppliers |
| POST | `/` | Create supplier |
| GET | `/{supplier_id}` | Retrieve supplier |
| PATCH | `/{supplier_id}` | Update supplier |

### Purchase Orders

Base path: `/api/v1/purchase-orders`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List purchase orders |
| POST | `/` | Create purchase order |
| GET | `/{purchase_order_id}` | Retrieve purchase order |
| PATCH | `/{purchase_order_id}` | Update permitted purchase order |
| POST | `/{purchase_order_id}/submit` | Submit purchase order |
| POST | `/{purchase_order_id}/cancel` | Cancel purchase order where permitted |

## 17. Goods Receiving

Base path: `/api/v1/goods-receipts`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List receipts |
| POST | `/` | Record goods receipt |
| GET | `/{receipt_id}` | Retrieve receipt |

Receiving must support appropriate partial receiving and inventory transaction generation.

## 18. Expenses

Base path: `/api/v1/expenses`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List expenses |
| POST | `/` | Record expense |
| GET | `/{expense_id}` | Retrieve expense |
| PATCH | `/{expense_id}` | Update permitted expense |
| POST | `/{expense_id}/submit` | Submit expense for approval |
| POST | `/{expense_id}/approve` | Approve expense |
| POST | `/{expense_id}/reject` | Reject expense |

Expense approval must follow authorization rules.

## 19. Registers

Base path: `/api/v1/registers`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | List registers |
| POST | `/sessions/open` | Open register session |
| GET | `/sessions` | List register sessions |
| GET | `/sessions/{session_id}` | Retrieve session |
| POST | `/sessions/{session_id}/transactions` | Record register movement |
| POST | `/sessions/{session_id}/reconcile` | Reconcile register |
| POST | `/sessions/{session_id}/close` | Close register session |

Register opening, closing and reconciliation must follow the defined cash management workflow.

## 20. Reports

Base path: `/api/v1/reports`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/sales` | Sales report |
| GET | `/orders` | Order report |
| GET | `/inventory` | Inventory report |
| GET | `/expenses` | Expense report |
| GET | `/registers` | Register report |
| GET | `/financial` | Financial report |
| GET | `/profitability` | Profitability report where authorized |
| GET | `/purchasing` | Purchasing report |

Reports must follow authorization rules and use consistent financial definitions.

## 21. Notifications

Base path: `/api/v1/notifications`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | Retrieve notifications |
| PATCH | `/{notification_id}/read` | Mark notification as read |
| PATCH | `/read-all` | Mark applicable notifications as read |

## 22. Feedback

Base path: `/api/v1/feedback`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | Retrieve feedback where authorized |
| POST | `/` | Submit feedback |
| GET | `/{feedback_id}` | Retrieve feedback |

## 23. Audit Logs

Base path: `/api/v1/audit-logs`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | Search and retrieve audit records |
| GET | `/{audit_id}` | Retrieve audit record |

Audit records must not be modified or deleted through normal application API operations.

## 24. System

Base path: `/api/v1/system`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Application health |
| GET | `/ready` | Readiness check |
| GET | `/version` | Application version |

Health endpoints must not unnecessarily expose sensitive internal configuration.

## 25. Real-Time Event Streaming (Server-Sent Events)

The application delivers real-time operational updates using Server-Sent
Events (SSE).

- Endpoint: `GET /api/v1/events/stream`
- Transport: HTTP Server-Sent Events (`text/event-stream`)
- The browser receives a one-way event stream from the backend.
- Nginx proxies the stream through its dedicated event-stream location.
- Proxy buffering is disabled so events can be delivered as they are emitted.
- The event stream uses an extended proxy read timeout for long-lived
  connections.

Persisted application state remains stored in the database. SSE provides
event delivery to connected clients; it is not a replacement for persistence
or the REST API.

## 26. Request Conventions

- Request bodies use JSON where applicable.
- Resource identifiers must be validated.
- Input validation must occur server-side.
- Protected operations must require authorization.
- State-changing operations must follow business rules.
- Pagination must be supported for applicable collection endpoints.
- Search and filtering must be supported where operationally useful.
- Date/time handling must follow the system's defined timezone strategy.
- Sensitive data must not be unnecessarily returned.

## 27. Pagination and Filtering

Collection endpoints may support:

- `page`
- `page_size`
- `search`
- `sort_by`
- `sort_order`
- Resource-specific filters
- Date-range filters

Pagination limits must be enforced.

Filtering and sorting must use supported fields.

## 28. Standard Error Handling

The API must return consistent error structures.

Example:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request could not be processed.",
    "details": [
      {
        "field": "quantity",
        "message": "Quantity must be greater than zero."
      }
    ]
  }
}
```

### Expected HTTP Status Codes

| Status | Meaning |
|---|---|
| 200 | Successful request |
| 201 | Resource created |
| 204 | Successful request with no response body |
| 400 | Invalid request |
| 401 | Unauthenticated |
| 403 | Unauthorized operation |
| 404 | Resource not found |
| 409 | Conflict with current state |
| 422 | Validation failure |
| 429 | Rate limit exceeded where configured |
| 500 | Internal server error |

Error responses must not expose stack traces, credentials or sensitive internal information.

## 29. Authorization

- Authorization must be enforced server-side.
- Permission checks must use the RBAC system.
- User permission overrides must be evaluated according to the defined rules.
- Protected ownership restrictions must be evaluated.
- Unauthorized operations must not succeed through direct API access.
- Sensitive operations must be audited where required.

## 30. Transaction and Idempotency Requirements

Critical business operations must preserve transaction integrity.

Applicable operations must use transactional controls.

Idempotency mechanisms must be evaluated and implemented where duplicate submissions could create unintended effects.

Examples include:

- Order submission
- Payment recording
- Refund processing
- Inventory adjustments
- Goods receiving

Retrying a critical operation must not unintentionally duplicate business effects.

## 31. API Design Status

Status: Initial API design baseline.

Detailed request and response schemas, validation rules, permission mappings, endpoint implementation and automated API tests will be developed alongside backend implementation.

<!-- VERIFIED_API_TRANSPORT -->
## Verified API transport and operational endpoints

- REST API base path: `/api/v1`
- API root: `GET /api/v1`
- Liveness/health endpoint: `GET /health`
- Readiness endpoint: `GET /health/ready`
- Real-time event stream: `GET /api/v1/events/stream`
- Real-time delivery uses Server-Sent Events (SSE), not WebSockets.

The readiness endpoint reports database connectivity. Nginx proxies the SSE
stream through its dedicated event-stream location with response buffering
disabled and an extended read timeout.
