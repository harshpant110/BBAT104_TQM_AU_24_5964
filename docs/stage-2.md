# Stage 2: bills, payments, till and reports

115 requirements from the tracker. "Walkthrough" is the browser test `web/e2e/service.spec.ts`; the other names are server tests in `server/money/tests`. `GateTests` checks every API call against a list of who may use it.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| **Bills** | | |
| CSH-001 to CSH-003, CSH-008 to CSH-013 orders and bills | Billing screen (open orders, what is asked, what is unpaid) and Bills screen (every bill, by state, number, guest or date) | `test_finding_bills_again`, `test_only_an_open_order_with_dishes_can_be_billed`, walkthrough |
| CSH-014, one cashier per bill | The first cashier gets it, others can take it over, which is logged | `test_only_one_cashier_has_a_bill`, `test_at_the_same_time` |
| CSH-015 to CSH-017, CSH-030 GST invoice | Number, GSTIN, date, table, dishes, CGST and SGST or IGST, guest name, phone and GSTIN | `test_a_gst_bill_from_order_to_paid`, `test_an_unregistered_restaurant_shows_no_gst`, `test_invoice_numbers_have_no_gaps_and_restart_each_financial_year` |
| CSH-018 to CSH-020 print, PDF, print again | 80 mm invoice, any time | walkthrough; the slips were looked at by eye |
| CSH-028, CSH-029, MGR-018 rounding, service charge, tips | Service charge is voluntary and untaxed; tips are kept apart from the sale | `test_the_service_charge_needs_the_guests_yes`, `MathsTests` |
| MGR-014 GST per dish or category | Dish first, then category, then restaurant | `test_rates_come_from_dish_then_category_then_restaurant` |
| WTR-006, WTR-030 waiter's day, ask for the bill | Own orders and sales on the Tables screen; the cashier is told | `test_only_an_open_order_with_dishes_can_be_billed`, walkthrough |
| ALL-010, ALL-011, CSH-059, OWN-045, MGR-086 nothing is changed afterwards | The database itself refuses to change or delete issued bills, payments, refunds, till counts and closed days | `test_the_database_keeps_issued_bills_and_money_as_they_are` |
| **Payments** | | |
| CSH-023 to CSH-026 parts, several ways, cash and change | Cash, UPI and card, recorded by hand | `test_payments`, walkthrough |
| CSH-027 never twice | Double tap, retry and two cashiers at once record one payment | `test_payments`, `test_at_the_same_time`, walkthrough |
| **Discounts** | | |
| CSH-021, CSH-022, CSH-033, CSH-035 on a dish or the bill | Within the person's own limit, always with a reason | `test_within_the_limit_it_applies_at_once`, `test_the_rupee_limit_also_counts` |
| CSH-034, CSH-036, MGR-053 above the limit | Asks a Manager, or a Manager enters a PIN on the spot | `test_approval_in_the_queue`, `test_a_manager_approves_with_a_pin_on_the_spot`, `test_guessing_a_pin_is_stopped` |
| CSH-037 history | Bills with "Discount"; My requests | `test_finding_bills_again` |
| MGR-052, OWN-029, CSH-054, CSH-057 who sets limits | Only the Owner, per person: percent and rupees | `test_only_the_owner_sets_limits` |
| MGR-055 which roles give discounts | The Owner decides on the Roles screen | `RoleTests` |
| **Refunds and cancelled bills** | | |
| CSH-038, CSH-039 to CSH-041 | A refund is a credit note; "the payment was a mistake" makes the bill unpaid again. Money goes back the way it came | `RefundTests`, `test_cancelling_a_bill`, `test_a_manager_cancels_a_bill_directly` |
| CSH-042 history | Bills with "Refund"; Reports | `test_finding_bills_again`, walkthrough |
| MGR-024, WTR-032 cancel cooked dishes | The waiter asks with a reason, a Manager decides | `test_a_waiter_asks_and_a_manager_decides`, walkthrough |
| MGR-050 refund limit | A Manager sees it and asks the Owner to change it | `test_a_manager_asks_the_owner_to_change_the_limit` |
| **Approvals** | | |
| MGR-006, MGR-054, MGR-056 waiting, reasons, history | Approvals screen with a count on every screen | walkthrough |
| OWN-028, OWN-030, OWN-031, MGR-057, MGR-085 Owner's thresholds | Above them only the Owner can approve, also for Managers | `test_above_the_owners_threshold_only_the_owner_decides` |
| CSH-055, CSH-056, WTR-057, MGR-084 never your own | The server refuses it. A Manager's own refund goes through directly, as Harsh decided | `test_nobody_approves_their_own_request`, `test_nobody_approves_their_own_till`, `test_a_managers_own_refund_goes_through_unless_it_needs_the_owner` |
| **Till and day** | | |
| CSH-004 to CSH-007, CSH-043 to CSH-045, CSH-047 own till | Opening cash, expected cash, by payment method | `test_expected_cash`, walkthrough |
| CSH-046, CSH-048 to CSH-051 count and hand in | The difference is worked out; a count cannot be edited; a rejected one is counted again; settlement as PDF | `test_counting_reviewing_and_counting_again`, walkthrough |
| CSH-052 petty cash | In at once, out after approval | `test_expected_cash` |
| MGR-048, MGR-049, MGR-058 to MGR-063 review | Expected and counted cash, all methods, note, approve or send back | `TillTests`, walkthrough |
| MGR-064, OWN-015 close and reopen the day | Refused while a till or request is open; reopening needs the Owner | `DayTests`, walkthrough |
| OWN-016 to OWN-018 cash history | Tills screen, "With a difference" | walkthrough |
| **Reports** | | |
| OWN-001, OWN-003, OWN-004, OWN-006, OWN-007, MGR-005, MGR-043, MGR-045, MGR-075 | Sales by day, week or month for any dates, collected, unpaid, by method, GST by rate | `test_every_screen_shows_the_same_revenue`, walkthrough |
| OWN-019 to OWN-021, MGR-046, MGR-047, MGR-061 | Discounts by person and reason, refunds, cancelled bills | same |
| MGR-076, MGR-077 orders and the day | Orders report and the page of each day | same |
| OWN-041 no guests for the Owner | No names, phones or number of customers, also not in PDFs | `test_customer_details_are_hidden_from_the_owner`, `test_finding_bills_again` |
| WTR-051, WTR-052, WTR-056, CSH-058 | No call for these opens for them | `test_waiters_and_the_kitchen_reach_no_money`, `test_each_role_reaches_only_what_it_was_granted` |
| **Backup** | | |
| ALL-017 daily, tested | Each copy is restored into a spare database and compared row by row before it counts. The Owner sees the last good one | GitHub check "Make a backup and put it back"; failures were tried by hand: a failing dump, a cut-off file, different data |

Emergency access for the Owner, moved here from stage 0, is in [stage 1](stage-1.md).

## Choices that Harsh can change

- **Service charge.** The Delhi High Court ruled in March 2025 that it may not be added automatically. It is off until the Manager sets a percentage, and the cashier adds it only when the guests agree. It carries no GST.
- **Revenue** is food and drink after discounts and refunds, before GST. Tips and service charge are shown apart from it.
- **A working day** runs from 4 in the morning to 4 in the morning, so work after midnight counts for the evening before.
- **Cash taken out of a till** always needs approval.

## Before real use

- Ask your accountant to check the invoice, the credit note, the GST rate and the invoice prefix. The composition wording on a bill of supply was written from general knowledge and was not checked against an official page.
- Alcohol is not under GST. This version has no separate VAT, so do not bill alcohol with it.
- UPI and card payments are recorded by hand. Nothing is charged through this system yet.
- Copies of the database stay on the same computer. Copy the folder `backups` to another place as well.
