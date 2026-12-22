# Phase 4: financial integrity and billing controls

Branch `feature/restroflow-development`. Nothing is merged into `main`.
Instructions: Harsh, 2026-12-17 04:05 (section D), building on the phase 2
decisions (no hard delete, void with reason, discounts and refunds separately
authorised, Cashier owns settlement, GST visibility split).

## What changed

| # | Requirement | What RestroFlow does now |
| --- | --- | --- |
| 1 | Void instead of delete | `POST /orders/delete-bulk` answers **410 Gone** for everyone (403 without the old permission). New `POST /orders/:id/void` (`orders.void`) with a mandatory reason (3–300 characters). Only PAID or CANCELLED bills can be voided. A paid bill must first be fully refunded (payments minus refunds = 0), and no gateway payment or refund may still be in flight. The row is locked (`FOR UPDATE`), stamped with `voidedAt`, `voidReason` and `voidedById`, and audited as `order.voided`. Nothing is deleted. Voiding twice is refused (409). The orders screen shows a **Voided** badge, and the bill detail shows the reason. |
| 2 | Refunds with audit | Every refund needs a reason (API, phone sales, MCP and gateway refunds). Each refund row stores who approved it (`approvedById`), and the `order.refunded` audit entry records it. Voided bills cannot be refunded. There are new **Refunds** and **Voids** reports, and the day book has a **Void** column. |
| 3 | Partial and split payments | These were already in upstream. They are now covered by tests: two methods settle the bill exactly, and part payments leave the bill open with its balance until it is settled. |
| 4 | `payments.collect` | New permission that guards checkout, card payment links (create and refresh), and phone sales and collections. Cashier and Manager hold it. Waiter does **not**: a waiter can still open, print and send bills, and the till shows "A cashier takes payment for this bill" with the discount, tip and coupon adjustments hidden. Owner can get it only through emergency access. |
| 5 | Approval limits | Three limits, set by the Owner in Settings: the discount cap (existing `maxManualDiscountPercent`), the new `refundApprovalLimit` (default 0, so every cashier refund needs approval until the Owner sets a limit) and the new `cancelApprovalLimit` (default empty, meaning no limit). Above a limit, the till asks for an approver who holds the matching permission (`discounts.unlimited`, `refunds.approve` or `orders.cancel.approve`). The approver confirms on the spot with their PIN or password. |
| 6 | Duplicate payments | Checkout is idempotent per `requestId` and runs in a locked transaction. Tests send the same request twice and also pay from two tills at once: only one payment is ever recorded. |
| 7 | Historical prices and taxes | Order lines keep their price, tax rate and totals. A test changes the menu price and tax after payment and checks that the bill and receipt are unchanged. |
| 8 | GST split | **Owner**: full GST (`/accounting/gst` now needs `reports.financial.view` as well as `accounting.manage`), plus profit and loss. **Manager**: the operational tax summary (`/reports/tax`) and sales reports, but no GST filing view and no P&L. **Cashier**: a new "Today at the till" card on Orders, showing money collected (by them and in total), money by method, bills settled and voided, tax collected on bills, refunds, net collected, and part-paid bills with the balance due. |
| 9 | Financial reports are Owner-only | This was already the case for ledger, P&L and balance sheet. Now GST and the MCP tools `profit_and_loss` and `gst_report` also require `reports.financial.view`. |
| 10 | Screens limited by role | The Cashier loses `dashboard.sales.view` (business dashboard) and lands on POS. The Owner's accounting page treats GST as a financial tab. Waiters see no payment controls. Managers cannot change the limits. |

### Approvals: how they work

- `GET /orders/approvers?permission=…` lists active staff in the same restaurant who hold the permission. It returns names only. It excludes the person asking and refuses permissions that are not approval permissions.
- The approval is sent with the request as `{approverId, pin}` or `{approverId, password}`. The server checks it on every request: the approver must be active, in the same restaurant, hold the permission, and give the right PIN or password. A PIN is refused when the approver uses 2-factor sign-in, so they must use their password.
- Self-approval is refused.
- Wrong PINs or passwords are limited to 5 per approver per 15 minutes.
- The approver's id is stored on the refund row and in the audit entry (`approvedById` or `discountApprovedById`). The approver's PIN or password is never stored or logged.

## Permission matrix changes (defaults)

✓ = held, E = only through Owner emergency access.

| Permission | Owner | Manager | Cashier | Waiter | Kitchen |
| --- | :-: | :-: | :-: | :-: | :-: |
| `payments.collect` (new) | E | ✓ | ✓ |  |  |
| `orders.void` (new) | ✓ | ✓ |  |  |  |
| `refunds.approve` (new) | ✓ | ✓ |  |  |  |
| `orders.cancel.approve` (new) | ✓ | ✓ |  |  |  |
| `refunds.process` | | ✓ | ✓ (now) |  |  |
| `dashboard.sales.view` | ✓ | ✓ | removed |  |  |
| `bills.print` | E | ✓ | ✓ | ✓ |  |

Emergency access gains `payments.collect` (taking payment is part of normal billing). It never includes voids, approvals, discounts or refunds.

## Migration

`20261217120000_restroflow_financial_integrity` only adds things:
- `restaurants.refundApprovalLimit` (default 0) and `cancelApprovalLimit` (nullable).
- `orders.voidedAt`, `voidReason` and `voidedById`, with an index on `(branchId, voidedAt)`.
- `refunds.approvedById`.

This was checked with `prisma migrate diff` against a scratch database. The only remaining difference is the upstream `branch_courses` default that already existed.

On startup, `permissions-sync` grants the new keys once:
- `payments.collect` to every role holding `bills.print` except WAITER.
- `orders.void`, `refunds.approve` and `orders.cancel.approve` to OWNER and RESTAURANT_MANAGER.

Role preset v3 then gives CASHIER `refunds.process` and removes `dashboard.sales.view`. This happens once per restaurant and is audited as `roles.preset_applied`.

This was checked on the phase 3 walkthrough database. `prisma migrate deploy` applied the migration, and the backend applied preset v3 with the expected grants. Note that the Docker image runs `migrate deploy` before starting, so the backend started on its own (without the image) needs the deploy step first.

## Tests and results (2026-12-17)

| Check | Result |
| --- | --- |
| Backend unit (jest) | 129 suites, 1,083 passed (13 skipped, unchanged from upstream) |
| Backend e2e, full run on a fresh database | 78 suites, **715 / 715 passed**, plus first-run 5 / 5 |
| New `restroflow-billing.e2e-spec.ts` | 22 / 22. Covers: preset v3; waiter, kitchen and owner can't pay; split, part and duplicate payments; concurrent tills; historical prices; refunds (reason, limit, PIN approval, peer and self refused); void flow; approval limits; GST split; till summary. |
| Rewritten `order-deletion.e2e-spec.ts` ("bills are voided, never deleted") | 10 / 10 |
| Older suites updated for the new rules | order-flow, security-audit, dashboard-attention, restroflow-roles, permissions, inventory-stock and discount-guard. In each case the expected status was changed only where the rule changed on purpose (a waiter can't take payment; a discount above the cap answers 403 `APPROVAL_REQUIRED` instead of 400; a refund needs a reason). |
| Backend `tsc`, ESLint (src and test) | clean |
| Web `tsc`, ESLint on changed files, unit tests | clean, 158 / 158 |
| Production builds | `nest build` OK, `next build` OK |
| Browser (Playwright, local build) | Waiter: POS bill shows "A cashier takes payment", with no adjustments and no Complete payment button. Cashier: a 20% discount over a 10% cap asks for an approver, then the Manager's password approves it and payment is recorded. Cashier refund: approval needed (limit 0); the wrong approver's password is refused ("The approval was not accepted"); the Manager's approval works. Manager: the void dialog first refuses while money is still held, then voids after the refund. Orders shows **Voided**. Database and audit checked: refund reason, `approvedById`, `discountApprovedById` and the void reason are all stored. |

## Known limitations

- **Voided bills stay in sales totals.** Money is reversed by refund records, so the books balance; the void marks the bill and shows in the Voids report and day book. Excluding voids from item-level sales reports is a reporting change for phase 5 if you want it.
- **Part-paid open bills cannot be refunded.** Refunds work on PAID bills only, as in upstream. To correct a part payment, settle or cancel the bill first.
- **Phone (offline) refunds above the limit are refused.** The phone has no approval screen, so the refund must be done again at a till.
- **The bill detail dialog shows no discount line.** This is upstream behaviour: the total is correct but the discount is not itemised there. The receipt and reports itemise it.
- **The refund limit counts every refund on the bill** (since 2026-12-22), not each refund on its own.
- **The default refund limit is 0.** Every cashier refund needs a Manager or Owner until the Owner sets a limit in Settings.
- **Few people have a PIN.** Staff without a PIN approve with their password. Setting PINs for managers makes approvals faster.
- **Reservation deposits are unchanged.** They are handled by `reservations.manage`, not `payments.collect`.

## Next

Phase 5 (role workspaces): dedicated Owner, Manager, Cashier, Waiter and Kitchen home screens. Waiter bill requests to the cashier fit there.
