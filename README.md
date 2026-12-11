# Restaurant Management & Smart POS Web Application

A web-based restaurant management and Point of Sale (POS) system developed as the BBAT104 Total Quality Management (TQM) academic project. The application brings restaurant operations into a centralized platform, with dedicated interfaces for customers and restaurant staff.

**Project ID:** `BBAT104_TQM_AU_24_5964`
**Architecture:** Modular Monolith
**Development approach:** Iterative implementation, automated testing and continuous quality improvement.

## Table of Contents

- [Restaurant Management \& Smart POS Web Application](#restaurant-management--smart-pos-web-application)
  - [Table of Contents](#table-of-contents)
  - [Project Overview](#project-overview)
  - [Project Scope](#project-scope)
  - [Key Achievements](#key-achievements)
    - [Authentication and Access Control](#authentication-and-access-control)
    - [Restaurant Operations](#restaurant-operations)
    - [Billing and Payments](#billing-and-payments)
    - [Role-Specific User Experience](#role-specific-user-experience)
    - [Deployment and Engineering](#deployment-and-engineering)
  - [Technology Stack](#technology-stack)
  - [System Architecture](#system-architecture)
  - [Application Roles](#application-roles)
  - [Project Structure](#project-structure)
  - [Getting Started](#getting-started)
    - [Prerequisites](#prerequisites)
    - [1. Clone the repository](#1-clone-the-repository)
    - [2. Configure environment variables](#2-configure-environment-variables)
    - [3. Build and start the application](#3-build-and-start-the-application)
    - [4. Verify running services](#4-verify-running-services)
    - [5. Access the application](#5-access-the-application)
    - [6. Stop the application](#6-stop-the-application)
  - [Health Checks](#health-checks)
  - [Quality Assurance and Testing](#quality-assurance-and-testing)
    - [Verified Test Results](#verified-test-results)
  - [TQM Documentation](#tqm-documentation)
  - [Technical Documentation](#technical-documentation)
  - [Repository](#repository)
  - [Demonstration Guide](#demonstration-guide)

## Project Overview

The project focuses on improving restaurant operational efficiency through centralized management of users, orders, kitchen workflows, reservations, billing and customer-facing services.

It combines a React frontend, FastAPI backend and PostgreSQL database, with containerized deployment and automated quality checks.

## Project Scope

The implemented application brings together the following functional areas:

- User authentication and role-based access control.
- Staff and user permission management.
- Menu, category and customer management.
- Restaurant table and table-session management.
- Reservation workflows.
- Order creation and order lifecycle management.
- Kitchen queue and preparation status management.
- Bill generation and payment recording.
- Customer and Dine In portals.
- Permission-aware staff dashboard.
- Containerized application deployment.

The Customer portal supports takeaway ordering. The Dine In portal provides its own customer-facing interface and order-history access.

## Key Achievements

### Authentication and Access Control

- Authentication using secure password hashing and JWT-based sessions.
- Refresh-token rotation and reuse detection.
- Eight application roles: Owner, Admin, Manager, Customer, Dine In, Waiter, Chef and Cashier.
- Centralized role-based access control (RBAC).
- Individual user permission overrides with GRANT and DENY support.
- Backend-enforced authorization and permission-change audit logging.
- Controlled administrative delegation and protection of Owner-level privileges.

### Restaurant Operations

- Restaurant table and table-session management.
- Reservation workflows with conflict validation.
- Menu categories, menu items and customer records.
- Order creation and order lifecycle management.
- Dedicated Customer and Dine In portals, with takeaway ordering for Customer accounts.
- Kitchen queue and item-level preparation status management.

### Billing and Payments

- Bill generation and retrieval.
- Payment recording and payment-status management.
- Permission-controlled billing and payment operations.

<!-- VERIFIED_BILLING_ACHIEVEMENTS -->

Additional verified billing and account-security capabilities:

- Configurable bill-level discounts.
- Configurable service charges using either a percentage or a fixed amount.
- Custom named tax with a configurable rate, calculated and stored with the bill.
- Bill records retain applied service-charge and custom-tax snapshots for consistent historical retrieval.
- Configurable bill rounding adjustments are included in the recorded bill totals.
- Partial payments, multiple payments against a bill, and outstanding-balance calculation.
- Payment-status handling for unpaid, partially paid and paid bills, with status visible in the bill list.
- Bill PDF generation with the bill's recorded charges and payment information.
- First-Owner bootstrap utility with input validation, password confirmation, an explicit confirmation phrase, and protection against creating a second Owner.
- Public self-registration is restricted to Customer accounts; staff roles are not selectable through public registration.

### Role-Specific User Experience

- Dedicated Customer Portal.
- Dedicated Dine In Portal.
- Staff dashboard with permission-aware module visibility.
- Operational dashboard metrics for orders, kitchen activity and upcoming reservations.
- Role-aware navigation and access protection.

### Deployment and Engineering

- Docker-based application deployment.
- Docker Compose service orchestration.
- Nginx reverse proxy.
- PostgreSQL database with SQLAlchemy ORM.
- Alembic database migrations.
- Automated backend and frontend testing.
- Git-based version control and structured project documentation.

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React, TypeScript, Vite |
| UI styling | Tailwind CSS |
| Backend | Python 3.12, FastAPI |
| Database | PostgreSQL 16 |
| ORM | SQLAlchemy 2.x |
| Migrations | Alembic |
| Authentication | JWT, Argon2id |
| Reverse proxy | Nginx |
| Containerization | Docker |
| Orchestration | Docker Compose |
| Backend testing | pytest |
| Frontend testing | Vitest, React Testing Library |
| Code quality | Ruff, ESLint |
| Version control | Git, GitHub |

## System Architecture

The application follows a modular monolith architecture. The React and TypeScript frontend communicates with the FastAPI backend through Nginx. The backend organizes business functionality into domain modules and uses PostgreSQL 16 for persistent storage. REST endpoints are served under `/api/v1`; real-time operational events are delivered through Server-Sent Events (SSE).

```mermaid
flowchart TB
    U[Staff and Customers] --> N[Nginx Reverse Proxy]
    N --> F[React + TypeScript Frontend]
    F -->|API requests| N
    N -->|/api/v1| B[FastAPI Backend]
    B --> A[Authentication and RBAC]
    B --> M[Restaurant Business Modules]
    M --> DB[(PostgreSQL 16)]
    B --> L[Audit Logging]
    B -->|SSE response| N
    N -->|Event stream| F
```

The Docker Compose deployment uses four services:

- **db:** PostgreSQL database.
- **migrate:** Runs Alembic database migrations.
- **backend:** FastAPI application.
- **frontend:** Nginx-hosted frontend and API reverse proxy.

See [System Architecture](docs/design/SYSTEM_ARCHITECTURE.md) for the detailed design.

## Application Roles

| Role | Primary responsibility |
|---|---|
| Owner | Ownership and business-level administration |
| Admin | Staff and delegated system administration |
| Manager | Restaurant operations and supervision |
| Customer | Customer-facing ordering and services |
| Dine In | Dine-in customer-facing portal |
| Waiter | Table and order operations |
| Chef | Kitchen preparation workflows |
| Cashier | Billing and payment operations |

Role permissions are centrally evaluated by the backend. Individual permission overrides provide additional access-control flexibility.

## Project Structure

The following is a high-level overview of the repository:

```text
BBAT104_TQM_AU_24_5964/
├── backend/
│   ├── alembic/             # Database migration scripts
│   ├── app/
│   │   ├── api/             # API routes
│   │   ├── core/            # Configuration, security and RBAC
│   │   ├── db/              # Database integration
│   │   ├── models/          # Database models
│   │   ├── modules/         # Business modules
│   │   ├── schemas/         # Request and response schemas
│   │   ├── services/        # Application services
│   │   └── main.py          # FastAPI entry point
│   ├── scripts/             # Backend utility scripts
│   ├── tests/               # Backend automated tests
│   ├── Dockerfile
│   └── requirements.txt
├── database/                # Database-related resources
├── deployment/
│   ├── docker/
│   └── nginx/
├── docs/
│   ├── design/              # Architecture and design documents
│   ├── requirements/        # System requirements
│   ├── workflows/           # Business workflow documentation
│   └── tqm/                 # TQM evidence and quality reports
├── frontend/
│   ├── src/                 # React application source
│   ├── Dockerfile
│   └── nginx.conf
├── compose.yaml             # Docker Compose configuration
├── alembic.ini
├── .env.docker.example      # Docker environment template
├── .env.example             # Application environment template
└── README.md
```

## Getting Started

### Prerequisites

- Docker Engine
- Docker Compose plugin
- Git

### 1. Clone the repository

```bash
git clone https://github.com/harshpant110/BBAT104_TQM_AU_24_5964.git
cd BBAT104_TQM_AU_24_5964
```

### 2. Configure environment variables

Create the Docker environment file from the supplied example:

```bash
cp .env.docker.example .env.docker
```

Edit `.env.docker` and configure the required values for your environment.

In particular:

- Use a strong database password.
- Ensure the database connection URL matches the configured database credentials and Compose service hostname.
- Set a strong, unique JWT secret.
- Review the application environment and security-related settings.

**Security:** Never commit `.env` or `.env.docker` files containing real credentials or secrets. Use the example files as templates only.

### 3. Build and start the application

From the repository root:

```bash
docker compose up -d --build
```

The Compose configuration handles the startup dependencies:

1. PostgreSQL starts and performs its readiness check.
2. The migration service waits for PostgreSQL and applies Alembic migrations.
3. The backend starts after successful migrations and database readiness.
4. The frontend starts after the backend becomes healthy.

### 4. Verify running services

```bash
docker compose ps
```

View service logs:

```bash
docker compose logs --tail=100
```

To inspect an individual service:

```bash
docker compose logs --tail=100 backend
docker compose logs --tail=100 frontend
docker compose logs --tail=100 db
docker compose logs --tail=100 migrate
```

### 5. Access the application

| Resource | URL |
|---|---|
| Web application | http://localhost:8080 |
| Application health | http://localhost:8080/health |
| Application readiness | http://localhost:8080/health/ready |

### 6. Stop the application

```bash
docker compose down
```

To also remove the database volume and its stored data:

```bash
docker compose down -v
```

**Warning:** The second command deletes the persistent PostgreSQL data volume. Use it only when you intentionally want to remove the stored database data.

## Health Checks

The deployment includes health checks at multiple levels:

- PostgreSQL uses `pg_isready` to verify database availability.
- FastAPI exposes `/health` and `/health/ready`.
- The backend readiness check verifies database readiness.
- The frontend container includes an Nginx HTTP health check.
- Compose uses service health and migration completion conditions to control startup dependencies.

These checks help ensure that dependent services start only after their prerequisites are available.

## Quality Assurance and Testing

Quality assurance is integrated into development through automated tests, static analysis, build verification and iterative defect resolution.

### Verified Test Results

| Validation | Result |
|---|---:|
| Backend tests passed | 244 |
| Backend tests skipped | 4 |
| Frontend tests passed | 49 |
| Backend Ruff checks | Passed |
| Frontend ESLint checks | Passed |
| Frontend TypeScript and Vite build | Passed |
| Git whitespace validation | Passed |

**Total automated tests passed: 293 (244 backend and 49 frontend); 4 backend tests were skipped.**

The results above represent the recorded validation run. The detailed evidence and quality-improvement process are documented in `docs/tqm/`.

## TQM Documentation

| Document | Purpose |
|---|---|
| [FMEA](docs/tqm/FMEA.md) | Failure Mode and Effects Analysis |
| [SQC and Continuous Improvement](docs/tqm/SQC_CONTINUOUS_IMPROVEMENT.md) | Quality checks, measurement and PDCA |
| [Test and Validation Report](docs/tqm/TEST_VALIDATION_REPORT.md) | Recorded automated quality results |
| [Review Evidence](docs/tqm/REVIEW_EVIDENCE.md) | Project achievements mapped to review areas |

## Technical Documentation

| Document | Location |
|---|---|
| System Requirements | [SYSTEM_REQUIREMENTS.md](docs/requirements/SYSTEM_REQUIREMENTS.md) |
| Acceptance Criteria | [ACCEPTANCE_CRITERIA.md](docs/design/ACCEPTANCE_CRITERIA.md) |
| API Specification | [API_SPECIFICATION.md](docs/design/API_SPECIFICATION.md) |
| Entity Inventory | [ENTITY_INVENTORY.md](docs/design/ENTITY_INVENTORY.md) |
| ER Relationships | [ER_RELATIONSHIPS.md](docs/design/ER_RELATIONSHIPS.md) |
| System Architecture | [SYSTEM_ARCHITECTURE.md](docs/design/SYSTEM_ARCHITECTURE.md) |
| Business Workflows | [Workflow Documentation](docs/workflows/) |

The workflow documentation covers areas including authentication, orders, takeaway, dine-in, kitchen operations, billing, reservations, inventory, supplier purchasing, notifications, reporting and deployment.

## Repository

**GitHub:** [harshpant110/BBAT104_TQM_AU_24_5964](https://github.com/harshpant110/BBAT104_TQM_AU_24_5964)

---

Developed as part of the BBAT104 Total Quality Management academic project.

<!-- DEMONSTRATION_GUIDE_START -->

## Application Demonstration Workflow

Use this section as a walkthrough when presenting the application. Complete the installation and startup steps in [Getting Started](#getting-started) before beginning.

### Initial Owner Account Setup

The application requires an initial Owner account before administrative
features can be demonstrated.

1. Start the application using the instructions in [Getting Started](#getting-started).
2. Open a terminal in the project root.
3. Run the bootstrap script inside the backend container:

   ```bash
   docker compose exec backend python scripts/bootstrap_owner.py
   ```

4. Enter the requested details:
   - Full name
   - Username
   - Email address
   - Password
   - Password confirmation
5. When prompted, enter the exact confirmation phrase:

   ```text
   CREATE FIRST OWNER
   ```

6. After successful creation, sign in using the Owner account credentials.

**Implementation note:** The backend Docker image includes the `scripts/` directory, so the Owner bootstrap utility is available inside the backend container after the image is built.

### 1. Owner Access and Administration

- Sign in using the initial Owner account.
- Demonstrate staff account creation and role assignment.
- Show role-based access control and individual permission overrides.

### 2. Menu and Customer Management

- Create or update menu categories and items.
- Demonstrate menu availability and pricing.
- Create and search customer records.

### 3. Tables and Reservations

- Demonstrate restaurant table management.
- Create and review reservations.
- Show table-session workflows.

### 4. Order Processing

- Create a dine-in or takeaway order.
- Demonstrate order details and lifecycle management.
- Show how orders move through the operational workflow.

### 5. Kitchen Operations

- Open the Kitchen Display System (KDS).
- Demonstrate the kitchen queue and item-level preparation status updates.

### 6. Billing and Payments

- Generate a bill from an order.
- Demonstrate discounts, configurable service charges and custom tax.
- Record a partial payment and show the remaining balance.
- Complete the outstanding payment and demonstrate the final payment status.
- Generate and review the bill PDF.

### 7. Dashboard and Quality Evidence

- Demonstrate the role-aware dashboard and available operational metrics.
- Refer to the [TQM Documentation](#tqm-documentation) for FMEA, SQC, test validation and review evidence.

