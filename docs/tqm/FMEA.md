# Failure Mode and Effects Analysis (FMEA)

## 1. Purpose

FMEA is used in this project to identify potential failures in important restaurant workflows, understand their effects and prioritize preventive controls.

The analysis supports the TQM objective of preventing defects through systematic risk identification and improvement.

## 2. Assessment Method

Each failure mode is assessed using three factors:

| Factor | Meaning | Scale |
|---|---|---|
| Severity (S) | Impact if the failure occurs | 1–10 |
| Occurrence (O) | Estimated likelihood of occurrence | 1–10 |
| Detection (D) | Difficulty of detecting the failure before impact | 1–10 |

Risk Priority Number:

**RPN = Severity × Occurrence × Detection**

The ratings below are preliminary engineering assessments for this academic project. They are prioritization estimates, not measured production incident statistics.

## 3. FMEA Register

| Process | Potential failure mode | Effect | Preventive or detection control | S | O | D | RPN |
|---|---|---|---|---:|---:|---:|---:|
| Authentication | Unauthorized access | Exposure of protected operations | Password hashing, JWT authentication and backend authorization | 9 | 3 | 3 | 81 |
| Role management | Unauthorized privilege escalation | Access beyond assigned responsibility | Protected Owner permissions and controlled role delegation | 10 | 3 | 3 | 90 |
| Order processing | Invalid order data | Incorrect order records | Server-side validation and business-rule checks | 8 | 4 | 3 | 96 |
| Order ownership | Access to another customer's order | Customer data exposure | Actor ownership checks on order retrieval | 9 | 3 | 3 | 81 |
| Kitchen workflow | Invalid status transition | Incorrect preparation workflow | Explicit transition validation and permission checks | 7 | 4 | 3 | 84 |
| Billing | Unauthorized bill or payment access | Financial data exposure | Permission checks and ownership validation | 9 | 3 | 3 | 81 |
| Reservation handling | Conflicting reservation allocation | Scheduling inconsistency | Reservation validation and conflict checks | 8 | 3 | 4 | 96 |
| Database migration | Schema inconsistency | Application startup or data-operation failure | Alembic migration management and deployment validation | 8 | 3 | 3 | 72 |
| Frontend navigation | Incorrect role access to a page | Confusing or unauthorized interface access | Role-aware routing and permission-based navigation | 7 | 3 | 3 | 63 |
| Deployment | Service configuration error | Application unavailability | Container health checks and dependency-based startup ordering | 8 | 3 | 3 | 72 |

## 4. Risk Prioritization

The initial assessment identifies role escalation, order validation and reservation allocation as high-priority areas for preventive engineering controls.

The project incorporates security checks, server-side validation, workflow-state validation and automated tests to address these risk categories.

## 5. TQM Improvement Cycle

1. Identify a potential failure in a business workflow.
2. Assess its effect and prioritize it using RPN.
3. Implement a preventive or detection control.
4. Verify the control through testing or inspection.
5. Review the result and update the analysis when the design changes.

## 6. Conclusion

FMEA provides a structured approach to anticipating failures before they affect restaurant operations. Its use supports risk-based development, stronger validation and continuous quality improvement.
