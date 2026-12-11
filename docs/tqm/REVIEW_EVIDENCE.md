# TQM Review-Wise Project Evidence

## Project

Restaurant Management & Smart POS Web Application  
Course: BBAT104 — Total Quality Management  
Project ID: BBAT104_TQM_AU_24_5964

This document organizes the project's engineering and quality achievements for academic review and demonstration.

## Review 1 — Setup and System Requirements

### Achievements
- Defined the restaurant management problem and project objectives.
- Prepared the System Requirements Specification.
- Established system acceptance criteria.
- Designed the modular monolith architecture.
- Documented database entities and relationships.
- Prepared business workflow documentation.

### Evidence
- `docs/requirements/SYSTEM_REQUIREMENTS.md`
- `docs/design/ACCEPTANCE_CRITERIA.md`
- `docs/design/SYSTEM_ARCHITECTURE.md`
- `docs/design/ENTITY_INVENTORY.md`
- `docs/design/ER_RELATIONSHIPS.md`
- `docs/workflows/`

## Review 2 — Base System and Application Functionality

### Achievements
- Established the FastAPI backend and React frontend.
- Integrated PostgreSQL, SQLAlchemy and Alembic.
- Implemented authentication and session handling.
- Implemented role-based access control and user permission overrides.
- Developed restaurant business APIs and frontend integration.
- Implemented role-specific Customer and Dine In portals.
- Developed the permission-aware staff dashboard.
- Integrated Docker Compose and Nginx deployment.

### Evidence
- `backend/app/`
- `backend/tests/`
- `frontend/src/`
- `compose.yaml`
- `compose.yaml`

## Review 3 — FMEA and Risk Analysis

### Achievements
- Identified potential failures in authentication, permissions, ordering, kitchen workflows, billing, reservations and deployment.
- Evaluated risk using Severity, Occurrence and Detection.
- Calculated Risk Priority Numbers.
- Documented preventive and detection controls.
- Established a risk-based improvement process.

### Evidence
- `docs/tqm/FMEA.md`
- Authentication and RBAC implementation.
- Backend validation and authorization tests.

## Review 4 — SQC and Continuous Improvement

### Achievements
- Established automated backend and frontend quality checks.
- Used Ruff and ESLint for static analysis.
- Verified TypeScript compilation and production build.
- Recorded automated test outcomes.
- Corrected identified code-quality issues.
- Re-ran validation after quality improvements.
- Documented a PDCA-based continuous-improvement process.

### Recorded validation evidence
- Backend: 244 passed, 4 skipped.
- Frontend: 49 passed.
- Executed automated tests: 293 passed, 0 failed.
- Ruff: passed.
- ESLint: passed.
- Frontend production build: passed.

### Evidence
- `docs/tqm/SQC_CONTINUOUS_IMPROVEMENT.md`
- `docs/tqm/TEST_VALIDATION_REPORT.md`
- `backend/tests/`
- `frontend/src/**/*.test.tsx`

## Final Demonstration and Viva

### Demonstration areas
1. Application startup and service status.
2. Authentication and role-based access.
3. Staff and customer-facing interfaces.
4. Restaurant operational workflows.
5. Order and kitchen workflow.
6. Billing and payment functionality.
7. Dashboard and permission-aware navigation.
8. Automated testing and quality documentation.

## Documentation and GitHub Health

### Achievements
- Structured repository and source directories.
- Maintained technical and workflow documentation.
- Used Git checkpoints for meaningful development changes.
- Added automated testing and quality documentation.
- Organized TQM evidence by review area.

### Evidence
- `README.md`
- `docs/`
- Git commit history
- GitHub repository: https://github.com/harshpant110/BBAT104_TQM_AU_24_5964

---

This evidence register is intended to support review presentations, project demonstrations and viva preparation.
