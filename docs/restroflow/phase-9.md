# RestroFlow phase 9: remaining MVP features

Branch `feature/restroflow-development`, 2026-12-18. Phase 10 (full verification) comes next.

## What changed

| Area | What it does now | Commit |
|---|---|---|
| Item discounts | A cashier discounts one line of a bill. The discount is previewed, charged, taxed per line and stored on the line. | bc17de4, de9bac1 |
| Personal discount limits | A Manager sets a % and an amount limit per person from Staff. Above it, a Manager approves by PIN or through the request queue, and a reason is required. Nobody can change their own limit. | bc17de4, de9bac1 |
| Cash needs an open till shift | Taking cash without an open till shift answers 409 `TILL_SHIFT_REQUIRED`. The Owner can turn this off in Settings (audited). It is on by default. | bc17de4 |
| Till settlement | Each till count stores payments and refunds by method, discounts and cancellations. There is a CSV download, and the screen warns about open bills before a count. | 7cbc65d, de9bac1 |
| Approval request queue | A cashier sends an over-limit discount to a manager. A waiter or cashier asks for a cancel after KOT. Managers see "Requests to approve" (the Owner sees cancel requests). An approved discount is used once and only for exactly that discount. An approved cancel cancels the order as the approver. Nobody decides their own request, and if two people decide at once, one wins. | a1a5b38, e5f8b69, 503f5ee |
| Change an order's waiter | A Manager moves an open order to another waiter, with a reason (audited). The old waiter loses it at once. Who took the order is kept. | a1a5b38, e5f8b69 |
| Owner revenue | Shows revenue today, for the last 7 days and for this month. One period picker controls P&L, GST and till history. | 4da8d04 |
| Kitchen availability | Kitchen staff mark a dish unavailable and back from their home screen. This uses the same audited pause, with no prices shown. | 4da8d04 |
| My profile | Everyone edits their own name and phone (audited). Email, role and limits stay with managers. | 4da8d04 |
| Guest takeaway | A guest cancels their own order while it is unpaid and the kitchen has not started. Once paid, the status page shows the time paid and a Print receipt button. | 728b57e |
| Booking manage page | Now in all 20 public languages, and shows times in the restaurant's time zone. | 728b57e |
| Expenses | Expenses are voided with a reason and never deleted. `DELETE` answers 410. The same closed-day and counted-shift guards apply (audited). | e72050b |
| Reports | The discounts report shows the reason and who gave each discount. There is a new "Cancelled bills" report. Customer reports need `customers.manage`, so the Owner does not see them. | f1c2d81, 503f5ee |

## Migrations (all additive, applied automatically on backend start)

1. `20261218100000_restroflow_discount_limits_till_rule`: `restaurants.requireTillShiftForCash` (default true), `users.discountLimitPercent` / `discountLimitAmount`, `order_items.discountAmount`, `cashier_shift_submissions.summary` (also covered by the immutability trigger).
2. `20261218200000_restroflow_approval_requests_order_waiter`: `approval_requests` table, two enums, `orders.waiterId`.
3. `20261218300000_restroflow_expense_void`: `ExpenseStatus` gains `VOIDED`; `expenses.voidedAt`, `voidedById` and `voidReason`.

## Tests

- Backend unit: 1,101 passed (13 skipped, as before).
- Backend e2e: 86 suites / 814 tests passed, plus first-run 5/5. The phase 8 baseline was 83 / 796.
- New suites: `restroflow-finance`, `restroflow-approvals`, `restroflow-self-kitchen`. `restroflow-guest` and `restroflow-shift` were extended.
- Web unit: 166 passed. tsc and eslint are clean for backend and web. The backend `nest build` and the web `next build` both succeed.
- Browser smoke check (Playwright, desktop and phone): 13/13 passed. It covered the manager approving a cancel request, kitchen pause and resume, Owner revenue and period, My profile, voiding an expense, a Spanish guest cancelling a takeaway, and the Spanish booking page. Screenshots are in `/mnt/project-files/restroflow/phase9/`.
- e2e note: `test/e2e-global-setup.ts` turns the till-shift rule off for test databases. Specs that test the rule turn it on themselves.

## Tracker

24 rows are now Done, each with evidence: OWN-001/007/019/020/041, MGR-006/024/025/046/052, CSH-007/021/035/036/051/054, WTR-032/041/042/061, KIT-016, ALL-006/010, CUS-031.

The other open MVP rows are implemented but not yet verified one by one. Phase 10 verifies them.

## Known limitations

- Retired role ACCOUNTANT (no new assignments) no longer sees the two customer reports.
- Guest receipts cover website takeaway only. Dine-in guests still get their bill through the staff bill-share link (upstream), which prints.
- Discount approver names are in the audit log, not as a report column.
- Approval requests do not send push notifications. The queue refreshes every 15 seconds.
- Still open from phase 8: UPI and card per-cashier settlement; the cash discrepancy alert (OWN-035, phase 2).

## Deployment

On the Ubuntu machine:

```
git pull
docker compose up -d --build
docker compose ps
```

All 3 services should be healthy, and the 3 migrations run on backend start. After that:

1. Open Settings → Restaurant and decide whether "Cash can only be taken inside an open till shift" stays on. It is on by default, so cashiers must open a till shift before taking cash.
2. Optional: set personal discount limits in Settings → Staff.
