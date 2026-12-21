# Phase 4 reconciliation (2026-12-17)

These are Harsh's corrections from 2026-12-17 05:43, section A, and decision card 06:02. Each one was checked against the code, the database and the API, not the phase 4 report.

## A1. Refund approval authority

| Rule | How the code enforces it | Evidence |
| --- | --- | --- |
| Only the Owner changes the global refund limit | `PATCH /settings/restaurant` needs `settings.manage`, which the Owner holds and the Manager does not. | e2e: a Manager or Cashier PATCH gets 403, and the stored value is unchanged. |
| The Manager can view the limit | New read-only `GET /settings/approval-limits`. It is open to anyone holding `settings.manage`, `refunds.process`, `refunds.approve`, `payments.collect`, `orders.cancel`, `orders.cancel.approve` or `discounts.apply`. It returns the refund limit, cancellation limit, discount cap and whether a discount reason is required. | e2e: Manager and Cashier get 200; Waiter and Kitchen get 403. |
| Manager and Owner approve individual requests | An approval is given on the spot with an approver id plus PIN or password. The approver must hold `refunds.approve`, which the Owner and Manager have. One approval is enough. | e2e: approved by the Manager, and approved by the Owner. |
| The requester never approves their own request | The approver id must differ from the requester. The approver list leaves out the person asking. | e2e: self-approval and peer-cashier approval are both refused. |
| A Manager's own refund above the limit | **Allowed directly.** Holding `refunds.approve` is the Manager's own authority (Harsh, decision card 06:02). Only staff without `refunds.approve` need a second person. | e2e: a Manager refund of 100 against a limit of 30 succeeds, with `approvedById = null`. |
| Approval is recorded | The refund row stores `createdById` (requester), `approvedById`, `reason`, `amount`, `method` and `createdAt`. The `order.refunded` audit entry stores the user (requester), amount, method, reason and `approvedById`. A cancellation audit now also stores the bill value. A paid-bill audit stores `discountApprovedById`, `discountAmount` and `discountReason`. | e2e checks the refund row and the audit metadata. |

## A3. A refund limit of 0

- **Database:** `refundApprovalLimit Decimal NOT NULL DEFAULT 0` (phase 4 migration). The seed does not set it.
- **Validation:** `restaurantSettingsSchema` accepts 0 to 100,000,000.
- **Settings screen:** the label reads "Refunds without approval, up to"; 0 is shown as 0.
- **Rule:** `authorizeRefund` asks for approval when `amount > limit`. With 0, every refund of any amount greater than 0 needs approval from someone holding `refunds.approve`, unless the person refunding holds it themselves. The same check covers every path that refunds: till refunds, card and UPI gateway refunds, phone (offline) refunds and the MCP tool.
- **Evidence:** e2e shows a cashier refund of 0.01 against a limit of 0 gets 403 `APPROVAL_REQUIRED`, and succeeds once approved.

## A4. Refunds on part-paid bills

This is now implemented. It was safe to build before Phase 5 because it reuses the existing locks and records.

- **How it is recorded:** a refund on an OPEN bill that has payments is marked `Refund.beforeSettlement = true` (additive migration `20261217141000_restroflow_open_bill_refunds`). The payment rows are never changed.
- **Limit:** you can refund at most the payments received, minus earlier refunds, minus any gateway refunds still in flight. A bill with nothing received cannot be refunded.
- **Balance due:** these refunds are subtracted wherever an open bill's amount paid is worked out: bill preview and checkout (inside the same row lock), the receipt, the dues list, the till summary's part-paid bills, the dashboard "pending payments" figure, and the Integration API's `paid`. The bill stays OPEN, so nothing ever shows the unpaid part as paid.
- **Later full payment:** when the bill is settled later, the cashier collects the full remaining balance. The settled bill can then be refunded up to its full total. Refunds made while the bill was open are left out of that cap, and loyalty points are not reversed for them.
- **Concurrency:** refunds and checkout lock the same order row. A test fires two simultaneous refunds of 80 against 100 received: exactly one succeeds.
- **Cancelling:** a part-paid bill whose payments were all refunded can now be cancelled. The payment and refund rows stay. Before, such a bill could never be closed.
- **Approvals and audit:** these refunds use the same approval rule as any other refund. The audit entry carries `beforeSettlement: true`.
- **Not covered, and refused with a clear message:** gift-card refunds and online gateway refunds on an open bill. Both still work on settled bills. The Spanish Verifactu credit note is also skipped for open bills, because no invoice has been issued yet.

## A5. The cancellation limit is never empty

- **What it was before:** `cancelApprovalLimit` could be empty, and `NULL` meant *no approval ever*, which was a silent bypass.
- **What it is now:** migration `20261217140000_restroflow_cancel_limit_default` turns existing empty values into 0, sets `DEFAULT 0` and `NOT NULL`. The schema no longer accepts an empty value, and an empty value sent by an old client is read as 0. The settings field works like the refund limit ("0 means every cancellation needs approval").
- **Rule:** cancelling a bill whose items are worth more than the limit needs `orders.cancel.approve`, held by the person cancelling or given by an approver. At 0, every cancellation of a bill with items needs an approver. Cancelling itself still needs `orders.cancel`, which only the Manager holds by default. Owners can grant it.
- **Evidence:** e2e checks that the column is NOT NULL with default 0. At limit 0, a cashier who has been granted `orders.cancel` is refused, then succeeds with a Manager PIN, and the audit records the approver. A Manager cancels directly. At limit 150, a 100 bill goes through and a 200 bill needs approval.

## A6. `sales.view` and report access

`sales.view` **guards no endpoint and no screen**. It is a legacy label kept so existing roles still load. Access is decided by the permissions below.

| Data | Permission(s) | Owner | Manager | Cashier |
| --- | --- | :-: | :-: | :-: |
| Dashboard revenue and trends | `dashboard.sales.view` | ✓ | ✓ | ✗ |
| Report catalogue and operational sales and tax reports | `reports.access` + `dashboard.sales.view` | ✓ | ✓ | ✗ |
| Food cost and margins | `reports.access` + `reports.financial.view` | ✓ | ✗ | ✗ |
| P&L, full GST, balance sheet, budgets, bank, branch accounts, journal export | `accounting.manage` + `reports.financial.view` | ✓ | ✗ | ✗ |
| Expenses ledger and period closing | `accounting.manage` | ✓ | ✓ | ✗ |
| Own till summary | `payments.collect` | ✗ (only through emergency access) | ✓ | ✓ |

All of this is checked through the API with negative tests for each role in `test/restroflow-reconcile.e2e-spec.ts`. Waiter and Kitchen get 403 on every report.

One more fix came out of this audit. The phone app's staff list marked anyone holding `refunds.process` as a manager, which would now include Cashiers. It now uses `refunds.approve` or `discounts.unlimited`.

## Tracker

The existing `Restaurant_Role_Wise_Tracker_phase4.xlsx` was edited in place:

- The role wording now says five staff roles and two customer-facing experiences, in the How to use, Common and Summary sheets.
- MGR-050 is reworded and set to In Progress.
- MGR-084, MGR-024 and CSH-038 are set to In Progress with evidence.
- New row CSH-060 records refunds on part-paid bills (Done, tested).
- `website.manage` was added to the permission matrix. The whole matrix was diffed against `packages/types` and now matches.
- The progress formula ranges were widened.

The workbook was recalculated in LibreOffice: no formula errors, and the totals are consistent (405 features, 222 MVP).

## Tests (2026-12-17)

- **Backend unit:** 1,083 passed, 13 skipped (unchanged upstream skips).
- **Backend e2e (full, fresh database):** 79 suites, 725 / 725 passed. First-run suite: 5 / 5.
- **Web:** `tsc` clean, 158 / 158 tests passed, ESLint clean on the changed files.
