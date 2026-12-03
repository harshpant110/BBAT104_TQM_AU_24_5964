# Restaurant Management & Smart POS Web Application

A web-based restaurant management and Point of Sale (POS) system designed to streamline restaurant operations, order processing, kitchen workflows, billing, inventory management and financial reporting.

**Project:** BBAT104_TQM_AU_24_5964  
**Status:** In Development  
**Architecture:** Modular Monolith

---

## Table of Contents

- [Overview](#overview)
- [Objectives](#objectives)
- [Features](#features)
- [User Roles](#user-roles)
- [Technology Stack](#technology-stack)
- [System Architecture](#system-architecture)
- [Project Structure](#project-structure)
- [Documentation](#documentation)
- [Development Roadmap](#development-roadmap)
- [Getting Started](#getting-started)
- [Testing](#testing)
- [Project Scope](#project-scope)

---

## Overview

The Restaurant Management & Smart POS Web Application aims to provide a centralized platform for managing the daily operations of a restaurant.

The system supports dine-in, takeaway and customer QR-based ordering, alongside kitchen management, billing, inventory tracking, purchasing, expense management and financial analytics.

It is designed around a modular architecture with role-based access control, transactional data integrity and auditability.

## Objectives

- Simplify restaurant operations through a centralized system.
- Improve order processing and kitchen coordination.
- Provide accurate billing and payment tracking.
- Maintain ingredient-level inventory and recipe-based stock consumption.
- Manage suppliers, purchases and goods receiving.
- Track operational expenses and cash registers.
- Provide meaningful sales and financial reports.
- Enforce role-based permissions and maintain audit records.
- Deliver a responsive interface for staff and customers.

## Features

### Restaurant Operations
- Table and floor management.
- Table session management.
- Reservation management.
- Dine-in and takeaway orders.
- Customer QR-based ordering.
- Order modification and cancellation.

### Kitchen Management
- Kitchen Display System (KDS).
- Real-time order status updates.
- Item-level preparation tracking.
- Kitchen workflow coordination.

### Menu and Customer Management
- Menu categories and item management.
- Variants and add-ons.
- Menu availability and pricing.
- Customer records and search.
- Customer feedback management.

### Billing and Payments
- Bill generation.
- Cash, UPI and card payment recording.
- Partial payments.
- Refund and payment tracking.
- Discounts and applicable tax calculations.

### Inventory and Purchasing
- Ingredient-level inventory.
- Recipe-based stock calculations.
- Stock reservations and consumption.
- Inventory adjustments and wastage.
- Supplier management.
- Purchase orders and goods receiving.

### Financial Management
- Expense tracking and approvals.
- Cash register sessions.
- Register reconciliation.
- Sales and operational reports.
- Cost of Goods Sold (COGS).
- Gross profit and financial analytics.

### Security and Administration
- Authentication and session management.
- Seven user access types.
- Role-based access control (RBAC).
- Individual permission overrides.
- Audit logging.
- Sensitive action authorization.

## User Roles

The system defines seven primary access types:

| Role | Responsibility |
|---|---|
| Owner | Complete business and ownership control |
| Admin | Administrative and staff management |
| Manager | Restaurant operations and supervision |
| Waiter | Tables and customer orders |
| Chef | Kitchen operations and preparation |
| Cashier | Billing, payments and cash registers |
| Customer | Reservations, QR ordering and feedback |

Access is controlled through role permissions and individual user overrides.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | React, TypeScript |
| Styling | Tailwind CSS |
| Backend | Python, FastAPI |
| Database | PostgreSQL |
| ORM | SQLAlchemy |
| Database Migrations | Alembic |
| Real-time Communication | WebSockets |
| Reverse Proxy | Nginx |
| Containerization | Docker |
| Orchestration | Docker Compose |
| Backend Testing | pytest |
| Frontend Testing | Vitest, Playwright |
| Version Control | Git, GitHub |

*The stack represents the planned implementation. Individual components will be introduced and validated during development.*

## System Architecture

The application follows a modular monolith architecture.

```mermaid
flowchart TB
    U[Staff and Customers] --> N[Nginx Reverse Proxy]

    N --> F[React Frontend]
    N --> B[FastAPI Backend]

    F <--> B

    B --> M[Business Modules]
    M --> DB[(PostgreSQL)]

    B <--> WS[WebSocket Communication]
```

The backend is organized into business modules while sharing a common application and database infrastructure.

For the detailed architecture diagram, see:

[System Architecture](docs/design/SYSTEM_ARCHITECTURE.md)

![System Architecture](docs/design/images/system-architecture.png)

## Project Structure

```text
BBAT104_TQM_AU_24_5964/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   ├── core/
│   │   ├── db/
│   │   ├── modules/
│   │   └── main.py
│   ├── tests/
│   ├── alembic/
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── features/
│   │   ├── hooks/
│   │   ├── services/
│   │   ├── types/
│   │   └── utils/
│   └── tests/
├── database/
├── deployment/
│   ├── nginx/
│   └── docker/
├── docs/
│   ├── requirements/
│   ├── workflows/
│   └── design/
├── .gitignore
├── README.md
└── docker-compose.yml
```

## Documentation

Project documentation is maintained in the `docs/` directory.

| Document | Location |
|---|---|
| System Requirements | `docs/requirements/SYSTEM_REQUIREMENTS.md` |
| Acceptance Criteria | `docs/design/ACCEPTANCE_CRITERIA.md` |
| API Specification | `docs/design/API_SPECIFICATION.md` |
| Entity Inventory | `docs/design/ENTITY_INVENTORY.md` |
| ER Relationships | `docs/design/ER_RELATIONSHIPS.md` |
| System Architecture | `docs/design/SYSTEM_ARCHITECTURE.md` |
| Business Workflows | `docs/workflows/` |

Workflow documentation includes dine-in, QR ordering, reservations, takeaway, kitchen, billing, inventory, purchasing, expenses, authentication, reporting, notifications, backup and deployment.

## Implementation Status

### Day 1 — Requirements and System Design
- Requirements, acceptance criteria, architecture, entity relationships and workflows documented.

### Day 2 — Backend Foundation
- Python environment, FastAPI, PostgreSQL, SQLAlchemy and Alembic configured.
- Initial 19-table database schema migrated.
- Health and database-readiness endpoints implemented.

### Day 3 — Authentication and RBAC
- Argon2id password hashing and JWT access tokens implemented.
- Refresh-token rotation and reuse detection implemented.
- Registration, login, refresh, logout and current-user APIs implemented.
- Seven roles, 52 permissions and 173 role grants seeded.
- Centralized authorization and individual GRANT/DENY overrides implemented.
- Role-permission management and permission-change audit logging implemented.

### Authentication API

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/auth/register | Customer registration |
| POST | /api/v1/auth/login | Login |
| POST | /api/v1/auth/refresh | Refresh session |
| POST | /api/v1/auth/logout | Revoke session |
| GET | /api/v1/auth/me | Current user |

### RBAC API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/v1/roles/ | List roles |
| GET | /api/v1/roles/{role_id} | Role details |
| GET | /api/v1/roles/{role_id}/permissions | Role permissions |
| PUT | /api/v1/roles/{role_id}/permissions | Replace role permissions |
| GET | /api/v1/permissions | List permissions |
| GET | /api/v1/users/{user_id}/permissions | User permissions |
| PUT | /api/v1/users/{user_id}/permission-overrides | Manage overrides |

## Development Roadmap

| Day | Focus | Status |
|---|---|---|
| Day 1 | Requirements and System Design | Completed |
| Day 2 | Backend Foundation and Database | Completed |
| Day 3 | Authentication and RBAC | Completed |
| Day 4 | Restaurant Operations Backend | Planned |
| Day 5 | Frontend Development and Integration | Planned |
| Day 6 | Financial Management, QA and Deployment | Planned |
## Getting Started

### Prerequisites

- Python 3.15.2
- PostgreSQL 18 or compatible
- Git

### Backend Setup

Run from the repository root:

1. Activate the virtual environment:

```bash
source backend/.venv/bin/activate
```

2. Install dependencies:

```bash
pip install -r backend/requirements.txt
```

3. Create `.env` if it does not exist:

```bash
cp .env.example .env
```

Configure your database connection and a unique JWT secret in `.env`. Never commit this file.

4. Apply database migrations:

```bash
PYTHONPATH="$PWD/backend" alembic upgrade head
```

5. Start the API server:

```bash
PYTHONPATH="$PWD/backend" uvicorn app.main:app --reload
```

### Health Checks

Keep the API server running. Open a second terminal in the repository and run:

```bash
curl -i http://127.0.0.1:8000/health
curl -i http://127.0.0.1:8000/health/ready
curl -i http://127.0.0.1:8000/api/v1
```

Expected: HTTP 200 responses. The readiness endpoint should report that the database is connected.

Interactive API documentation: http://127.0.0.1:8000/docs

## Testing

Testing will cover:

- Unit testing.
- API and integration testing.
- Database transaction and integrity testing.
- Authentication and authorization testing.
- Frontend component testing.
- End-to-end workflow testing.
- Security and failure-handling testing.

Test results and validation procedures will be documented during implementation.

## Project Scope

### Included

- Single-location restaurant operations.
- Dine-in, takeaway and QR ordering.
- Reservations and table management.
- Kitchen operations.
- Billing and payment records.
- Inventory and recipe management.
- Supplier purchasing and receiving.
- Expense and cash register management.
- Financial reporting.
- Staff management and RBAC.

### Excluded from Initial Release

- Multi-branch management.
- Delivery fleet management.
- Swiggy and Zomato integrations.
- Native mobile applications.
- Payroll management.
- Advanced statutory accounting software.
- AI-based forecasting.

---

## Repository

**GitHub:** https://github.com/harshpant110/BBAT104_TQM_AU_24_5964

---

*Developed as part of the BBAT104 TQM academic project.*
