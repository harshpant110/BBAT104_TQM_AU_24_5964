# Statistical Quality Control (SQC) and Continuous Improvement

## 1. Purpose

This document describes the quality-control practices used during development of the Restaurant Management & Smart POS Web Application.

The project applies measurable software quality checks to identify defects, verify corrections and improve implementation quality.

## 2. Quality Characteristics

| Quality characteristic | Verification method |
|---|---|
| Functional correctness | Automated backend and frontend tests |
| Authorization correctness | Authentication and RBAC tests |
| Data integrity | API and database-related tests |
| Code consistency | Ruff and ESLint |
| Frontend correctness | TypeScript compilation and production build |
| Change safety | Regression testing and Git diff validation |

## 3. Recorded Quality Check Sheet

The following results are from the recorded project validation run.

| Quality check | Passed | Skipped | Failed |
|---|---:|---:|---:|
| Backend automated tests | 230 | 4 | 0 |
| Frontend automated tests | 29 | 0 | 0 |
| Ruff static analysis | Passed | — | 0 |
| ESLint static analysis | Passed | — | 0 |
| Frontend production build | Passed | — | 0 |
| Git whitespace validation | Passed | — | 0 |

### Test Execution Summary

- Backend tests executed: 230 passed.
- Backend tests skipped: 4.
- Frontend tests executed: 29 passed.
- Total executed tests: 259.
- Total passed tests: 259.
- Recorded test failures: 0.

Pass rate among executed automated tests:

**259 / 259 × 100 = 100%**

Skipped tests are reported separately and are not counted as passed tests.

## 4. Quality-Control Activities

### 4.1 Automated test verification

Automated tests are used to verify application behavior and reduce regression risk when features are modified.

### 4.2 Static analysis

Ruff and ESLint are used to identify code-quality issues, unused imports, formatting problems and frontend code-quality violations.

### 4.3 Build verification

The frontend production build runs TypeScript compilation followed by Vite bundling. This validates the frontend's compile-time integrity and production bundle generation.

### 4.4 Defect correction

Identified quality issues are corrected through focused changes. The project recorded a dedicated quality-fix checkpoint that included lint cleanup, formatting improvements and removal of a duplicate test definition.

### 4.5 Regression verification

After changes, relevant automated tests and quality checks are rerun to confirm that the correction does not introduce regressions.

## 5. Continuous Improvement Using PDCA

| PDCA stage | Project activity |
|---|---|
| Plan | Define requirements, acceptance criteria and quality checks |
| Do | Implement modules and preventive controls |
| Check | Run automated tests, lint checks and build verification |
| Act | Correct identified defects and improve implementation quality |

This cycle is repeated as the application evolves.

## 6. SQC Measurement and Review

The recorded test results provide a baseline for subsequent quality reviews.

For future validation runs, the project can maintain a consistent check sheet containing:

- Total tests executed.
- Passed, failed and skipped tests.
- Defects identified.
- Defects corrected.
- Regression-test results.
- Static-analysis findings.
- Build verification outcome.

Repeated observations can then be compared to evaluate quality trends. Control limits should be calculated only when sufficient comparable measurements have been collected.

## 7. Conclusion

The project uses repeatable verification, static analysis and corrective action as part of its software quality-control process. The recorded validation run achieved 259 passing automated tests with zero failures, alongside successful static-analysis and frontend build checks.
