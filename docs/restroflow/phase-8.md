# Phase 8: cashier shift closing with Manager approval

Approved by Harsh on 2026-12-17. Branch: `feature/restroflow-development`.
Commits: `25d83fc` (backend, migration, e2e) and `e29c56a` (web, translations). This report is in the commit after them.

## 1. What it does

1. A cashier opens a **till shift** with the opening float (Cashier workspace, "My till shift").
2. While it is open, the panel shows the **expected cash**, worked out by the server.
3. The cashier counts the drawer and submits. The server stores the figures, the counted cash and the difference.
4. A Manager or the Owner reviews the count in "Till counts to approve". Approving a count that does not match needs a reason. Rejecting always needs a reason. An investigation note is optional.
5. After a rejection the cashier recounts. The recount needs a correction reason and covers the same shift window.
6. The Owner sees "Till shift history" for the month: each shift's outcome and reason, plus total short and total over.

The branch **day closing** (`/accounting/closing`, `cash_closings`) is unchanged.

## 2. How expected cash is calculated (backend only)

`expected = opening float + cash taken − cash refunds − approved till payouts`

This uses the existing `expectedCash()` helper, the same one the day closing uses. Each part counts only the cashier's own records in the shift window `[openedAt, closedAt)`, in the shift's branch:

| Part | Source | Why it is not double-counted |
|---|---|---|
| Cash taken | `Payment` rows, method CASH, `createdById` = the cashier | Each part payment is its own row. The amount is net of change. Card, UPI and other methods are excluded. |
| Cash refunds | `Refund` rows, method CASH, `createdById` = the cashier who paid the money back | A refund or reversal is a separate row. The original payment is never changed, so nothing is netted twice. |
| Till payouts | `Expense` with `paidFromCash`, status APPROVED, `createdById` = the cashier | This is the same rule the day closing uses. PENDING payouts are shown separately and stored with the count, but not deducted. REJECTED payouts stay a shortage. |
| Petty cash | not included | It is a separate cash box. |

- **Window:** `closedAt` is fixed at the first count, so a recount covers exactly the same transactions. Cash taken after a count belongs to the next shift.
- **Server-side only:** the client sends only `openingFloat`, `countedCash`, the note and the reasons. Any other field is ignored. The e2e test sends a fake `expectedCash` to check this.

## 3. Rules enforced

| Requirement | How |
|---|---|
| No duplicate active shift | Partial unique index `cashier_shifts_one_open_per_cashier` (status OPEN) gives 409 `SHIFT_ALREADY_OPEN`. Two simultaneous opens give one 201 and one 409 (tested). |
| No approval race | Status moves with a conditional `updateMany ... WHERE status='SUBMITTED'` inside a transaction. Manager and Owner approving at the same moment gives one 200 and one 409 (tested). |
| Separation of duties | Nobody decides their own shift: 403 `OWN_SHIFT`, also for Managers (tested). Only the shift's own cashier can count it. |
| Immutable counts | Each count is a row in `cashier_shift_submissions`. A database trigger blocks any change to its figures or submitter, blocks a second decision, and blocks deletes. A trigger also blocks deleting shifts. FKs are `ON DELETE RESTRICT`. Tested directly through Prisma, bypassing the API. |
| Controlled correction | A rejected shift accepts only a new count (attempt n+1) with a correction reason. Earlier counts and decisions stay as they were. |
| Audit history | `cashier_shift.opened`, `submitted`, `rejected`, `resubmitted` and `approved`, each with the float, the figures, counted cash, difference, reasons, investigation note, window and attempt. Decisions are also stored on the count row. |
| Historical financial records | No existing table changed. A till payout inside a counted shift can no longer be deleted (400), the same way the day closing already protects payouts in a closed day. |

## 4. Permissions (no new permission)

| Action | Permission | Who has it by default |
|---|---|---|
| Open, view and count my own shift | `payments.collect` | Cashier, Manager (the Owner only through emergency access) |
| List shifts, approve, reject | `accounting.manage` | Manager, Owner (not Cashier) |
| Read shift history | `accounting.manage` or `reports.financial.view` | Manager, Owner |
| Any of the above | none | Waiter, Kitchen: 403 (tested) |

A cashier sees only their own shift (another cashier gets 404). These boundaries match the existing ones: settlement is `payments.collect`, cash accounting is `accounting.manage`.

## 5. Migration

`apps/backend/prisma/migrations/20261218000000_restroflow_cashier_shifts` is additive only:

- enum `CashierShiftStatus` (OPEN, SUBMITTED, REJECTED, APPROVED)
- table `cashier_shifts`: branch, cashier, status, float, openedAt, closedAt
- table `cashier_shift_submissions`: one row per count, with the frozen figures and the decision fields
- the partial unique index, the two triggers, and RESTRICT foreign keys

It does not alter or delete any existing table or row. It was applied to the test and walkthrough DBs and to a fresh DB in the full e2e run. `prisma migrate diff` against the schema shows only the known pre-existing `branch_courses.updatedAt` drift.

## 6. Files changed

**Backend**
- `prisma/schema.prisma`: 2 models, 1 enum, back-relations
- `prisma/migrations/20261218000000_restroflow_cashier_shifts/migration.sql` (new)
- `src/modules/accounting/cashier-shifts.service.ts` and `cashier-shifts.controller.ts` (new)
- `src/modules/accounting/accounting.module.ts` (wiring)
- `src/modules/accounting/accounting.service.ts` (guard on deleting a counted payout)
- `test/restroflow-shift.e2e-spec.ts` (new, 13 tests)

**Types**
- `packages/types/src/accounting.ts`: `openShiftSchema`, `submitShiftSchema`, `shiftDecisionSchema`

**Web**
- `hooks/use-cashier-shifts.ts` (new)
- `components/workspace/till-shift-panels.tsx` (new)
- cashier, manager and owner workspaces (one panel each)
- `lib/i18n/staff/{es,fr,it,pt}.json`: 48 new strings each

## 7. Tests

| Check | Result |
|---|---|
| New e2e `restroflow-shift` | 13/13 |
| Existing accounting and finance e2e (`finance-approvals`, `restroflow-reconcile`, `restroflow-billing`, `sales-daily-sql`, `reports-production-variance`; picked with Graphify `graphify_tests_for`) | all pass |
| Accounting and reports unit tests | 68/68 |
| Full backend e2e on a fresh DB | 83 suites, 796/796 (one check fixed and re-run, see below), plus first-run 5/5 |
| Web unit tests, including the staff translation parity and coverage test | 166/166 |
| Lint (backend and web), `tsc` (backend and web) | clean (2 old warnings in unrelated files) |
| Production builds (`nest build`, `next build`) | pass |
| Browser walkthrough (production build) | Cashier opens with ₹1,000 and takes 2 cash sales and 1 card sale. Live expected cash is ₹1,560 (card excluded). Cashier counts ₹1,000. Manager tries to approve without a reason (blocked, message shown), then rejects with a reason and a note. Cashier sees the rejection and recounts ₹1,555 with a correction reason. Owner reviews both counts and approves the ₹5 shortage with a reason. History shows total short −₹5. Waiter sees no shift panels and the API answers 403. |

Fixes found while testing:

- The full run first failed the day-closing check after 00:00 IST, because the test used the UTC date. It now uses the branch's calendar day.
- The walkthrough showed stale till figures right after a reload, because the offline cache restores data younger than 10 s without refetching. Shift queries now always refetch on mount.

## 8. Security checks

- Every route requires login and the permission in section 4, plus branch access.
- Figures come only from the server. The zod schemas limit amounts (0 to 10,000,000, two decimals) and text lengths (300, investigation note 1,000).
- Separation of duties, immutability and race safety are enforced in the database or in transactions, not only in the UI (section 3).
- Error messages shown to staff are translated, mapped by status and code; raw server text is not shown.
- No secrets were added or printed.

## 9. Docker

RestroFlow images cannot be built in this cloud environment, because the Alpine package mirror is blocked. The migration runs automatically when the backend container starts. **Operator step:** on the Ubuntu machine, run `git pull`, then `docker compose up -d --build`, then confirm that all three services (db, backend, web) show `healthy` with `docker compose ps`.

## 10. Known limitations

- Taking cash without an open shift is still allowed, so that existing POS workflows keep working. That cash is in no shift, but the day closing still counts it. Requiring an open shift before cash checkout would be a small follow-up if wanted.
- Shift settlement covers cash only. UPI and card per cashier are not reconciled here (MGR-048 and MGR-060 remain open).
- There is no "reopen an approved shift". It is final by design; a correction would be a new adjusting record.
- No alert on large discrepancies yet (OWN-035), and no downloadable settlement report (CSH-051).
- The tracker was updated for 15 rows. CSH-049, MGR-048 and OWN-017 are marked In Progress, with a note on what is done.
