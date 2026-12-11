# System Architecture

## 1. Overview

The Restaurant Management & Smart POS application uses a modular monolithic architecture.

The system consists of a React frontend, Nginx reverse proxy, FastAPI backend, modular business components, PostgreSQL database and optional external integrations.

The architecture prioritizes maintainability, transaction consistency, security, deployment simplicity and future extensibility.

## 2. Architecture Diagram

```mermaid
flowchart TD
    U[Staff and Customers] --> F[React Frontend]
    F --> N[Nginx Reverse Proxy]
    N --> API[FastAPI Backend]

    API --> AUTH[Authentication and RBAC]
    API --> ORD[Order Management]
    API --> MENU[Menu and Recipe Management]
    API --> INV[Inventory and Purchasing]
    API --> BILL[Billing and Payments]
    API --> RES[Tables and Reservations]
    API --> FIN[Expenses and Finance]
    API --> NOT[Notifications]
    API --> AUD[Audit and System Events]

    AUTH --> DB[(PostgreSQL)]
    ORD --> DB
    MENU --> DB
    INV --> DB
    BILL --> DB
    RES --> DB
    FIN --> DB
    NOT --> DB
    AUD --> DB

    API -->|SSE response| N
    N -->|SSE event stream| F

    API -. Optional Integration .-> PAY[External Payment Provider]

    API --> BG[Background Processing]
    BG --> DB
```

![Restaurant Management System Architecture](images/system-architecture.png)

## 3. Architectural Style

### Modular Monolith

The backend is implemented as a single deployable application with internally separated business modules.

Each module is responsible for a specific domain of the restaurant management system.

The modular monolith approach provides:

- Simpler deployment
- Easier development and debugging
- Centralized transactional management
- Lower infrastructure complexity
- Clear separation of business responsibilities
- Future potential for selective service extraction if justified

Microservices are not introduced initially.

## 4. Frontend Layer

### Technology

- React
- TypeScript
- Tailwind CSS

### Responsibilities

- User interface rendering
- User interaction
- Form validation
- API communication
- Authentication-related UI
- Role-aware interface rendering
- Real-time updates
- Responsive layout

The frontend must not be considered the security enforcement layer.

All access restrictions must be enforced by the backend.

## 5. Reverse Proxy Layer

### Technology

Nginx.

### Responsibilities

- Reverse proxying API requests
- Serving frontend application assets
- Routing requests
- Handling configured connection limits
- Proxying the Server-Sent Events stream at `/api/v1/events/stream` with buffering disabled and extended read timeouts
- Applying applicable request size limits
- Providing a unified application entry point

## 6. Backend Layer

### Technology

FastAPI.

The backend contains the business logic, API endpoints, validation, authorization and transactional operations.

The backend is divided into domain modules.

### 6.1 Authentication and Authorization

Responsibilities:

- Authentication
- Session management
- Role-based access control
- Permission enforcement
- User permission overrides
- Protected ownership controls

### 6.2 Order Management

Responsibilities:

- Order creation
- Order amendments
- Order lifecycle management
- Order cancellation
- Order item management
- Order source handling

### 6.3 Menu and Recipe Management

Responsibilities:

- Menu categories
- Menu items
- Variants
- Add-ons
- Pricing
- Recipe definitions
- Recipe versioning

### 6.4 Inventory and Purchasing

Responsibilities:

- Ingredient management
- Stock management
- Stock reservations
- Stock consumption
- Inventory transactions
- Wastage
- Suppliers
- Purchase orders
- Goods receiving

### 6.5 Billing and Payments

Responsibilities:

- Bill generation
- Bill line items
- Payment recording
- Payment status management
- Refund processing
- Discount handling

### 6.6 Tables and Reservations

Responsibilities:

- Table management
- Table sessions
- Reservation management
- Table assignment
- Reservation availability

### 6.7 Expenses and Finance

Responsibilities:

- Expense recording
- Expense categorization
- Expense approval
- Register management
- Register reconciliation
- Financial calculations
- Financial reporting

### 6.8 Notifications

Responsibilities:

- Application notifications
- Operational alerts
- Notification event handling
- Notification delivery tracking

### 6.9 Audit and System Events

Responsibilities:

- Audit records
- Sensitive operation tracking
- System event records
- Traceability

## 7. Database Layer

### Technology

PostgreSQL.

### Responsibilities

- Persistent business data
- Referential integrity
- Transaction management
- Constraints
- Historical records
- Financial records
- Inventory records

The database acts as the persistent source of truth for business operations.

Critical operations must use appropriate database transactions.

## 8. Real-Time Communication

Server-Sent Events (SSE) provide the real-time event stream through `/api/v1/events/stream`. Nginx uses a dedicated proxy location with response buffering and caching disabled so event data can reach connected clients as it is emitted.

Potential use cases include:

- Kitchen order updates
- Order status updates
- Waiter notifications
- Table status updates
- Operational alerts

Server-Sent Events (SSE) delivers real-time updates; database records remain the source of persisted state.

Persistent business state remains stored in PostgreSQL.

## 9. Background Processing

Background processing is a logical architectural capability.

Potential use cases include:

- Notification delivery
- Scheduled tasks
- Backup-related tasks
- Asynchronous integrations

A dedicated worker, queue or Redis infrastructure will be introduced only when implementation requirements justify it.

Background processing must not compromise transactional consistency.

## 10. External Integrations

External integrations may include:

- Payment providers
- Notification providers
- External services required by configured features

External integrations must be isolated behind appropriate integration interfaces.

The system must not assume that external services are always available.

## 11. Deployment Architecture

The initial deployment architecture is intended to use Docker Compose.

Expected components:

- Frontend
- Nginx
- Backend
- PostgreSQL

Additional components such as dedicated background workers or Redis may be introduced when justified.

Deployment configuration must separate environment-specific settings and sensitive secrets from application code.

## 12. Security Architecture

Security enforcement is primarily handled by the backend.

Security controls include:

- Authentication
- Server-side authorization
- RBAC
- User permission overrides
- Protected ownership restrictions
- Input validation
- Session protection
- Secure secret handling
- Audit logging
- Transaction integrity

Frontend visibility restrictions are not substitutes for backend permission checks.

## 13. Architectural Principles

- Modular monolith
- Separation of responsibilities
- Server-side security enforcement
- Database-backed persistent state
- Transactional consistency
- Traceability of sensitive operations
- Secure configuration
- Maintainable code
- Controlled external integrations
- Incremental infrastructure complexity

## 14. Architectural Decisions

| Decision | Choice |
|---|---|
| Architectural style | Modular monolith |
| Frontend | React + TypeScript |
| UI styling | Tailwind CSS |
| Backend | FastAPI |
| Database | PostgreSQL |
| Reverse proxy | Nginx |
| Real-time communication | Server-Sent Events (SSE) |
| Initial deployment | Docker Compose |
| Background processing | Introduced as justified |
| Microservices | Not initially adopted |

## 15. Diagram Export

![System Architecture](images/system-architecture.png)
