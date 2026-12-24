# Stage 4: everything around the service

The back office from the tracker and the features the older app had (the behaviour list names them F, K, M, S, P, A and G). This page grows with each part. `GateTests` checks every API call against a list of who may use it.

## Menu, orders and the floor

"Walkthrough" is the browser test `web/e2e/floor.spec.ts`. The server tests are in `server/service/tests` and `server/money/tests/test_courses_and_splitting.py`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| F1, F2 half portions, other sizes, by weight | Half price on the dish; staff can name another size and its price; scales give gross and container | `PortionTests`, walkthrough |
| F3 set meals | Everything in it, or the guest picks. One price, each dish on its own station's ticket | `MealTests`, walkthrough |
| F4, F6, K1 (CHF-021) shared questions, courses, stations | One question for many dishes; courses that wait; a ticket and a screen for each station with its own time limit | `SharedChoiceTests`, `CourseTests`, walkthrough |
| F5 dish details, codes, hours | Halal, gluten-free, calories, minutes, cost, HSN, GST treatment, barcode and short code; hours for a category | `test_menu.py`, walkthrough |
| F7, F8 many prices, menu file | By percent with a preview; Excel or CSV with every line explained before anything is saved | `PriceTests`, `FileTests`, walkthrough |
| OWN-033, MGR-017 prices the Owner approves | A Manager's new price waits, whichever way it was entered | `test_the_owner_approves_new_prices`, `test_new_prices_in_a_file_wait_for_the_owner` |
| F10 to F12, F14 allergies, seats, hold, plan, phone and car orders, scanning | On the ordering screen and later on the order | `test_holding_and_planning`, `AllergyTests`, walkthrough |
| F15 (CSH-031), F16, F17 split, join, move dishes | From the order or the cashier's screen. Two people at once cannot move the same dish | `SplitTests`, `SplittingAtOnce`, walkthrough |
| WTR-014, WTR-015 waiters ask | To move guests or hand over an order; a Manager answers, also with a PIN on the spot | `test_waiters_ask_to_move_and_to_hand_over`, walkthrough |
| K2, K6, WTR-033, CHF-017, CHF-018, CHF-036, CHF-044, CHF-045 kitchen | Station filter, allergies, questions, delays, refusals, how long tickets took today | `test_kitchen_and_waiter_talk`, `test_the_kitchen_refuses_a_ticket`, walkthrough |
| K3 counter without a kitchen | A switch under Restaurant | `test_a_counter_without_a_kitchen` |
| F20 floor plan | Drag or arrow keys, shape, size, turn, colour; several plans, one in use; up to 100 tables at once | `test_floor_plans`, `test_many_tables_at_once`, walkthrough |
| F21 table states | Cleaning, kept and blocked by hand, each with its time; urgent tables first | `test_states_set_by_hand`, walkthrough |
| F23 waiting list | Name, guests, promised time; the smallest free table that fits comes first | `test_the_waiting_list`, `SeatingAtOnce`, walkthrough |

Choices made here that can be changed: guests cannot order a dish sold by weight, because someone has to weigh it. A bill can be paid in equal shares, and the last share takes the odd paise.

## Stock, buying, recipes, waste and production

"Walkthrough" is `web/e2e/stock.spec.ts`. The server tests are in `server/stock/tests`. After each of them the balance of every item is compared with the sum of its moves, places and batches.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| S1, MGR-065, CHF-023 to CHF-025 items and units | Units that convert exactly, packs ("1 bag = 25 kg"), three decimals, places, lowest and fill-up amounts, Excel or CSV | `test_ledger.py`, `test_buying.py`, walkthrough |
| S2, MGR-066, MGR-073, CHF-026, CHF-033 moves and corrections | One list of moves that the database itself protects from changes | `test_ledger.py`, `test_the_stock_report_fits`, walkthrough |
| S3 sales take stock | By recipe, as one item, or not tracked; options and set meals too; once, also with two payments at the same time | `test_recipes.py`, walkthrough |
| S4, MGR-010, CHF-030, CHF-031, CHF-043 low stock | One message each time it runs low, a list, and a line on Today | `test_low_stock_is_news_once_and_again_after_it_was_filled_up` |
| S5, MGR-067, CHF-028 batches and dates | Earliest date first; what to use soon and what is past its date | `test_batches_near_their_date_are_listed`, walkthrough |
| S6, S7 counting and places | One place or all, with the figure hidden if wanted | `test_entries.py`, walkthrough |
| S8, MGR-070, OWN-023 suppliers | Orders, spending, on time, days to deliver, what is owed | `test_buying.py`, walkthrough |
| S9, MGR-069, MGR-071, MGR-072, CHF-029 buying | Request, offer, order, goods in, invoice, payment. Two people who receive at once lose nothing | `test_buying.py`, walkthrough |
| S10 goods sent back | Less stock, and a smaller invoice or credit | `test_goods_that_go_back_lower_the_open_invoice` |
| S11, S12, MGR-074 price check, shopping list | Rises above a percentage; what runs out in 3 days, less what is on order | `test_buying.py`, walkthrough |
| S13, OWN-012, CHF-027, CHF-034, CHF-042 waste | Items or a cooked dish, reason, photo, a look by the Manager, report by reason and person | `WasteTests`, walkthrough |
| S14, OWN-011 recipes and food cost | Share of the price, what is left over; a recipe never contains itself | `test_recipes.py`, walkthrough |
| S15 to S18, CHF-039 to CHF-041 production | Batches with plan, real amounts, rejects, costs if wanted, quality check, yield. A new menu price can be typed next to the cost | `ProductionTests`, walkthrough |
| S19 one list of entries | Drafts, numbers per day, undone and replaced ones | `test_drafts_can_be_dropped_and_lists_filtered`, walkthrough |
| MGR-068, MGR-081, CHF-041 to CHF-043 reports | Opening to closing per item, waste, food cost, production; the kitchen sees them without costs | `test_the_kitchen_sees_amounts_and_no_costs_in_reports` |
| CHF-032, CHF-035, CHF-037, CHF-038, CHF-044 kitchen report | Dishes by how often they were wanted, hours, stations, and what to prepare going by the same weekday of the last 4 weeks | `test_what_was_cooked_and_what_to_prepare` |

Choices made here that can be changed: prices are typed with GST, because a restaurant that charges 5% cannot claim it back. Orders to suppliers are printed or phoned through, not sent by RestroFlow.

## Money

"Walkthrough" is `web/e2e/money.spec.ts`. The server tests are in `server/money/tests/test_more_money.py` and `server/books/tests`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| M1 more ways to pay | Bank transfer, wallet and other, mixed on one bill. Gift cards and store credit come with the customers | `test_every_way_to_pay_on_one_bill`, walkthrough |
| M2 credit for known guests | Paying later, a list of who owes what, WhatsApp reminders; no names for the Owner | `PayLaterTests`, walkthrough |
| M3 GST details | Codes and kinds of supply on each bill line, the state of supply, the day the registration began | `GstTests`, walkthrough |
| M4 fixed service charge | A percentage or an amount, never both | `test_a_fixed_service_charge` |
| M5, M6 limits | What a waiter cancels alone, the most off a bill, reasons for discounts | `RulesTests`, walkthrough |
| M7, CSH-053 till | Settlement as Excel or CSV, open bills named before the count, drawer and bills handed to the next cashier | `HandOverTests`, walkthrough |
| M8, MGR-009, MGR-044, MGR-051, MGR-082, OWN-022 expenses | From the till, the box or the bank; limits for cashiers and Managers; voids | `ExpenseTests`, walkthrough |
| M9 petty cash | Put in, take out, count | `PettyCashTests`, `BoxRaceTests`, walkthrough |
| M15, OWN-008, OWN-009 profit and loss | Revenue, food, waste, stock corrections, expenses by category, by day, week or month, and finished wages | `test_profit_and_loss`, walkthrough |
| M16 budgets | Per category and month | `test_budgets`, walkthrough |
| M17 bank statement | Up to 5,000 lines, matched with expenses and payments to suppliers at most 5 days apart | `BankTests`, walkthrough |
| M18 balance | Money, what guests owe, stock, what suppliers are owed, on any day | `test_balance`, walkthrough |
| M19 journal | Double entry as CSV or Excel | `test_the_journal_balances` |

Choices made here that can be changed: prices always stay before GST. A guest who pays later needs a name and a phone number, but no approval.

### Reports, first page and alerts

The server tests are in `server/reports/tests/test_reports.py`. One test opens every report and makes all three files of it, another looks for the names of guests in all of them.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| M10, MGR-078 to MGR-082, OWN-002 reports | 33 reports in 6 groups, each with a few figures on top | `CatalogTests`, walkthrough |
| M3, OWN-026 for the accountant | GST by rate, code and kind of supply; a register of all invoices and credit notes | `test_the_figures_agree_with_each_other`, `test_gst_shared_over_codes_ends_in_the_same_sum` |
| M11, OWN-026 downloads | Excel, CSV and PDF of every report, with harmless text | `test_every_report_opens_and_every_file_can_be_made`, `test_files_hold_numbers_and_harmless_text` |
| M12 by email | Daily, weekly or monthly, up to 10 addresses, once per period | `MailTests`, walkthrough |
| M13 own first page | Hide, show and order the cards, and choose the period of the chart | `test_everybody_arranges_their_own_page`, walkthrough |
| M14, OWN-010 trends | Today, this week, month and year, next to the same days and hours of the one before | `test_unfinished_days_are_compared_fairly` |
| OWN-025, OWN-034 to OWN-039 alerts | Found in the records each time, shown until the Owner has seen them; amounts under Money rules | `WatchTests`, walkthrough |

With a year of 43,800 bills every report opened in at most 5 seconds on the test computer (most in under half a second), and the largest Excel file took 12 seconds. A PDF holds at most 3,000 lines.

## Staff

"Walkthrough" is `web/e2e/staff.spec.ts`. The server tests are in `server/staffing/tests/test_staffing.py`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| P1, MGR-008, MGR-039, WTR-008, WTR-049 clocking in | In, out, breaks, forgotten times, corrections with a reason; who is here and who should be | `ClockTests`, `test_who_should_be_here`, `StaffRaceTests`, walkthrough |
| P2, MGR-038, MGR-041 shift plan | A week with a row for each person; everybody sees their own next 30 days. A cashier's till is a separate thing, as before | `test_planning`, walkthrough |
| P3, MGR-042 leave | Yearly, sick, unpaid or other, with a reason and an answer | `test_leave`, `test_nobody_decides_about_their_own_leave`, walkthrough |
| P4, OWN-013, OWN-024 wages | By month or hour, overtime, lateness, missed shifts, tips, corrections; draft, final, paid; CSV, Excel and payslips; a cost in the profit, the balance and the journal | `WagesTests`, `StaffRaceTests`, walkthrough |
| P5, MGR-040, MGR-079 how staff are doing | Tips, hours and sales in an hour beside the orders in the report Waiters; a new report Attendance | `test_attendance_and_an_hour_of_work` |
| WTR-009, WTR-043 to WTR-048, WTR-050 own figures | Orders, average, time to the table, cancellations, stars, tips and attendance for any day, week or month | `test_attendance_and_an_hour_of_work`, walkthrough |
| P6 departments | Named by the Manager | `test_departments`, walkthrough |
| P7 rights of one person | More or less than the role, also until a day | `RightsTests`, walkthrough |

Choices made here that can be changed: a payslip is made by the Owner, staff do not see their pay in the app. Wages paid in cash do not come out of a till or the petty cash box. RestroFlow does not work out PF, ESI, professional tax or TDS: enter them as a correction, and ask the accountant which ones apply.

## Customers

"Walkthrough" is `web/e2e/customers.spec.ts`. The server tests are in `server/regulars/tests/test_regulars.py`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| P8, CUS-047, F13 customer records | Contact, dates, allergies, note, addresses; bills, points, vouchers and cards of a person; joining and deleting; found while typing on a takeaway, order or bill | `CustomerTests`, walkthrough |
| G24 points | Earned with the payment, used to pay, returned with a refund, corrected with a reason, every change listed | `PointsTests`, `RaceTests`, walkthrough |
| G25 bring a friend | At the till and in the website account, once for each number | `FriendTests`, walkthrough |
| G26 vouchers | Percentage or amount, smallest bill, most off, first and last day, number of uses | `VoucherTests`, walkthrough |
| G27 happy hour | By weekday and time, also past midnight; the better offer counts | `HappyHourTests`, `HappyGuestTests`, walkthrough |
| G28 gift cards | Sold or given away, with a slip to print, looked up, switched off, used in parts | `GiftCardTests`, `RaceTests`, walkthrough |
| G29 store credit | Instead of money back, for a guest we know | `StoreCreditTests`, walkthrough |
| P9 messages | Email by itself, or a list with WhatsApp links | `LetterTests`, walkthrough |
| In the books | Cards and credit still open are owed to guests; points used and cards given away are a cost; reports Rewards and Best customers | `BooksTests` |

Choices made here that can be changed: somebody with 5 visits is a regular guest, and somebody not seen for 60 days stayed away. Points already spent are not claimed back after a refund. RestroFlow adds no GST when a gift card is sold, only on the bill it pays: ask the accountant whether that fits. SMS and WhatsApp messages are not sent by RestroFlow itself.
