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
- Bill records retain the applied service-charge and custom-tax values for consistent retrieval.
- Partial payments, multiple payments against a bill, and outstanding-balance calculation.
- Payment-status handling for unpaid, partially paid and paid bills.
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
| Backend | Python, FastAPI |
| Database | PostgreSQL 16 |
| ORM | SQLAlchemy |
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

The application follows a modular monolith architecture. The frontend communicates with the FastAPI backend through the Nginx reverse proxy. The backend organizes business functionality into modules and uses PostgreSQL for persistent storage.

```mermaid
flowchart TB
    U[Staff and Customers] --> N[Nginx Reverse Proxy]
    N --> F[React + TypeScript Frontend]
    F -->|API requests| N
    N -->|/api| B[FastAPI Backend]
    B --> A[Authentication and RBAC]
    B --> M[Restaurant Business Modules]
    M --> DB[(PostgreSQL)]
    B --> L[Audit Logging]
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
| Backend tests passed | 230 |
| Backend tests skipped | 4 |
| Frontend tests passed | 29 |
| Backend Ruff checks | Passed |
| Frontend ESLint checks | Passed |
| Frontend TypeScript and Vite build | Passed |
| Git whitespace validation | Passed |

**Total executed tests passed: 259.**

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

## Demonstration Guide

This section provides a clean setup path for a reviewer or a new developer cloning the repository. Run the commands from the repository root unless a step says otherwise.

### 1. Prerequisites

Install the following:

- Git
- Docker Engine
- Docker Compose plugin (`docker compose`)

Docker installation instructions:
- [Install Docker Engine](https://docs.docker.com/engine/install/)
- [Install the Docker Compose plugin](https://docs.docker.com/compose/install/linux/)

Verify the installations:

```bash
git --version
docker --version
docker compose version
```

On Linux, ensure your account has permission to run Docker commands. If you have just added your account to the `docker` group, sign out and sign in again before continuing. You can use `sudo` with Docker commands if your system is not configured for non-root Docker access.

### 2. Clone the repository

```bash
git clone https://github.com/harshpant110/BBAT104_TQM_AU_24_5964.git
cd BBAT104_TQM_AU_24_5964
```

### 3. Configure the Docker environment

Create the environment file:

```bash
cp .env.docker.example .env.docker
```

Generate strong random values (hexadecimal output avoids URL-encoding problems in the database URL):

```bash
openssl rand -hex 24
openssl rand -hex 32
```

Edit `.env.docker` and replace the placeholder values:

- `POSTGRES_PASSWORD`: use the first generated value.
- `DATABASE_URL`: use the same database password, database username, database name, and the Compose hostname `db`. The template already shows the expected URL structure:
  `postgresql+psycopg://restaurant_app:YOUR_PASSWORD@db:5432/restaurant_docker`
- `JWT_SECRET_KEY`: use the second generated value (at least 32 characters).

Keep `POSTGRES_DB` and `POSTGRES_USER` consistent with the values used in `DATABASE_URL`. The supplied example contains matching defaults for these two values.

Do not commit `.env.docker` or share real secrets. The committed `.env.docker.example` is a template, not a production credential file.

### 4. Build and start the application

From the repository root:

```bash
docker compose up -d --build
```

The Compose configuration starts PostgreSQL, waits for its health check, runs the Alembic migration service, then starts the backend and frontend after their dependencies are ready.

Check the service state:

```bash
docker compose ps
```

Check the startup logs:

```bash
docker compose logs --tail=100
```

The migration service is expected to finish successfully; it is a one-time job rather than a continuously running server.

### 5. Create the first Owner account

**Important:** Public registration creates Customer accounts only. It cannot create an Owner, Admin, Manager, Waiter, Chef or Cashier account.

Create the first Owner using the repository's bootstrap utility after the database migrations and backend are ready.

First, confirm the script is present inside the running backend container:

```bash
docker compose exec backend sh -lc 'test -f /app/scripts/bootstrap_owner.py && echo "Owner bootstrap script found"'
```

If the check succeeds, run:

```bash
docker compose exec backend python /app/scripts/bootstrap_owner.py
```

Follow the prompts:

1. Enter the Owner's full name.
2. Enter a username (3–80 characters; letters, numbers, underscore, period and hyphen are accepted).
3. Enter a valid email address.
4. Enter and confirm a password (12–128 characters).
5. Type exactly `CREATE FIRST OWNER` when prompted.

The utility refuses to create an Owner if one already exists. It also refuses duplicate usernames or email addresses. Do not run this utility as a routine account-registration method.

If the script-presence check fails, inspect the backend image's `backend/Dockerfile` and its copy instructions before proceeding; do not assume the script exists at a different path.

### 6. Sign in and create staff accounts

Open:

- Web application: [http://localhost:8080](http://localhost:8080)

Sign in using the Owner credentials created in the previous step.

Use the application's staff/user-management functionality to create the staff accounts needed for the demonstration and assign only the roles and permissions required for each person. The exact modules visible to an account depend on its role and permission assignments.

For a customer-facing registration demonstration, use the public registration page. That flow creates a Customer account only.

### 7. Suggested end-to-end project demonstration

The following sequence demonstrates the main restaurant workflow. The exact menu labels may differ slightly from the names used here.

1. **Owner and access control**
   - Sign in as the Owner.
   - Show the role-aware dashboard and navigation.
   - Show staff account and permission management.
   - Explain that backend authorization enforces permissions; hiding a menu item in the frontend is not the security boundary.

2. **Menu and customer management**
   - Create or review menu categories and menu items.
   - Show customer records and the customer-facing ordering flow.
   - Demonstrate that public registration creates a Customer account.

3. **Tables and reservations**
   - Show restaurant table/session management.
   - Create or review a reservation.
   - Explain the reservation conflict validation and the operational workflow.

4. **Order workflow**
   - Create an order using the appropriate customer/table workflow.
   - Show the order lifecycle and its current status.
   - Explain how the order moves into the kitchen workflow.

5. **Kitchen workflow**
   - Open the kitchen queue using an account with the required permissions.
   - Update item preparation statuses.
   - Show how kitchen progress is reflected in the order workflow.

6. **Billing and configurable charges**
   - Open billing for an eligible order.
   - Show the bill calculation and the option to customize tax and discounts.
   - Demonstrate a bill-level discount.
   - Demonstrate a percentage or fixed service charge.
   - Enter a custom tax name and rate, then show the calculated amount.
   - Explain that the bill stores the applied charge values so the recorded bill remains consistent.

7. **Partial and completed payments**
   - Record a payment smaller than the bill total.
   - Show the remaining balance and the partially paid status.
   - Record another payment to settle the outstanding balance.
   - Show the paid status.
   - If demonstrating an unpaid bill, create a bill without recording a payment and show its unpaid status.

8. **Bill PDF and dashboard**
   - Generate/download the bill PDF and show its itemized totals and recorded charges.
   - Return to the dashboard and explain the operational and financial metrics available there.

9. **TQM and quality evidence**
   - Present the FMEA and explain how identified risks are assessed and mitigated.
   - Present the SQC and Continuous Improvement documentation.
   - Show the test and validation report.
   - Explain the iterative defect-fixing and verification process, using the repository's recorded evidence rather than claiming unverified results.

### 8. Health checks and useful operational commands

Open these URLs in a browser:

| Resource | URL |
|---|---|
| Web application | http://localhost:8080 |
| Application health | http://localhost:8080/health |
| Application readiness | http://localhost:8080/health/ready |

Useful commands:

```bash
# List services and their current state
docker compose ps

# Follow logs from all services
docker compose logs -f

# Follow logs from one service
docker compose logs -f backend

# Inspect migration output
docker compose logs migrate

# Restart services without deleting database data
docker compose restart

# Stop services while preserving the database volume
docker compose down

# Start the existing deployment again
docker compose up -d
```

### 9. Updating the application

After pulling newer source changes:

```bash
git pull
docker compose up -d --build
```

The Compose migration service applies pending Alembic migrations during startup. Review the service status and logs after an update:

```bash
docker compose ps
docker compose logs --tail=150 migrate backend
```

### 10. Troubleshooting

**The application does not open**

```bash
docker compose ps
docker compose logs --tail=150 frontend backend
```

Confirm that port `8080` is not already occupied by another application.

**The backend is unhealthy**

```bash
docker compose logs --tail=200 backend
docker compose logs --tail=200 db
```

Check the database health status, `.env.docker` values, and whether `DATABASE_URL` uses `db` as its hostname. `localhost` inside a container refers to that container, not the PostgreSQL service.

**The migration service failed**

```bash
docker compose logs --tail=200 migrate
docker compose logs --tail=200 db
```

Resolve the reported migration or database configuration error before trying to start the backend again. Do not delete the database volume as a first troubleshooting step.

**Environment changes are not reflected**

Recreate the containers after editing `.env.docker`:

```bash
docker compose up -d --build --force-recreate
```

**A container needs rebuilding**

```bash
docker compose up -d --build backend frontend
```

**The Owner bootstrap script is not found**

Check whether the backend Dockerfile copies `backend/scripts/` into `/app/scripts/`. Rebuild the backend image after correcting the copy configuration. Do not create another Owner through public registration; public registration is Customer-only.

### 11. Data persistence and cleanup

Stop the application while keeping the database and its data:

```bash
docker compose down
```

Start it again later:

```bash
docker compose up -d
```

The database is stored in the named volume `postgres_data_v16`. Removing containers does not normally remove this named volume.

**Destructive cleanup — permanently deletes the Compose database volume and its stored data:**

```bash
docker compose down -v
```

Use `down -v` only when intentionally resetting the database and after confirming that no data needs to be retained. It is not required for normal stopping, restarting, rebuilding or updating.

<!-- DEMONSTRATION_GUIDE_END -->
