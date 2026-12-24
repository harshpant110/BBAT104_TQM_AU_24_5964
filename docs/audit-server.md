# Audit of the server, 24 December 2026

The whole server was read once more, file by file, for flaws in how it works: money, two people doing the same at the same moment, calls that arrive twice or half, services outside that are silent or say something odd, limits, days, rights, long lists and slow searches. What was found is below. Each fix has a test, and every one of these tests was also run on the server as it was before (commit `11559cf`): none passes there. Reading the invoice with long gaps did not end there at all, and the tests about slow work and lists that are too long name parts that did not exist yet.

## Money

| What was wrong | Now | Checked by |
| --- | --- | --- |
| A guest's online payment could get lost when the provider was silent or its page was already closed on our side | We go on asking for a day after the page ended, and late money is seen | `test_a_payment_is_never_lost_while_the_provider_cannot_say`, `test_money_for_a_page_that_was_closed_is_seen`, `test_after_the_page_has_ended_the_cashier_goes_on_without_the_provider` |
| One answer of the provider that made no sense stopped all other payments and refunds, every minute again | Each is worked on alone | `test_one_page_that_goes_wrong_does_not_stop_the_others` |
| A refund the provider accepted and refused later was told to nobody | An alert for a week, and it stays visible on the bill | `test_a_refund_that_fails_later_is_told` |
| A message of the provider in an odd form gave a server error, and one signed twice, as Stripe does while a secret is replaced, was refused | Refused as not readable; any right signature counts | `test_a_message_that_makes_no_sense_is_refused`, `test_stripe_signature_also_while_its_secret_is_replaced` |
| The link to a bill that is paid later offered an online payment that then failed | It shows the UPI code | `test_with_a_provider_the_guest_pays_there` |
| Two discounts that waited at the same time could pass the Owner's limits together | Looked at again when the second is decided | `test_two_requests_together_never_pass_the_owners_limits` |
| Dishes cancelled after a discount made it a larger part of the bill than the Owner allows | Looked at again when the bill is issued | `test_the_owners_limits_count_again_when_dishes_are_cancelled` |
| Two refunds, or two returns of a deposit, could pass the Owner's limit together | Looked at again when the second is decided | `test_two_requests_together_can_need_the_owner`, `test_two_requests_that_are_too_much_together_need_the_owner` |
| Several small credit notes could leave some paise of sale or GST on a bill that went back completely | They add up to exactly the bill | `test_a_bill_that_went_back_completely_leaves_nothing` |
| A prepared bill of a cancelled order counted as open and stood in the way of closing the till | It does not count | `test_a_bill_of_a_cancelled_order_is_not_open_any_more` |
| Money put into the petty cash while somebody counted it could make the count wrong | One after the other | `test_a_count_and_money_put_in_at_the_same_moment` |
| The months of the profit report did not add up to its total | Service charge, rounding, points and gifts have their own columns | `test_the_months_and_the_report_add_up_to_the_same_profit` |
| A long bank statement asked the database twice for each line | One look for all | `test_a_long_statement_asks_the_database_no_more_than_a_short_one` |

## Orders, kitchen, bookings and the clock

| What was wrong | Now | Checked by |
| --- | --- | --- |
| A guest could still pay for an order that staff had cancelled | The payment page is closed first, and a paid order is not cancelled | `test_nobody_pays_for_an_order_that_staff_cancelled` |
| A mail server or another system that did not answer held up planned kitchen tickets and payments | Every kind of work has a turn of its own | `test_something_slow_holds_up_nothing_else_and_runs_only_once` |
| One planned ticket or one booking that went wrong stopped all others | Each is worked on alone | `test_one_planned_ticket_that_goes_wrong_does_not_hold_up_the_others`, `test_one_booking_that_goes_wrong_does_not_keep_the_others_open` |
| The clock could close a booking as "did not come" while the guests were being seated | It looks again before it closes one | `test_the_clock_never_closes_a_booking_that_was_seated_just_now` |
| An email address that does not exist was tried every minute for ever, and while the mail server was down customers lost their tries | Once is enough, and a server that is down costs nobody a try | `test_a_server_that_cannot_be_reached_is_asked_once_and_a_wrong_address_too`, `test_a_mail_server_that_is_gone_costs_nobody_a_try` |
| The same tap twice at exactly the same moment could give a server error without words | One counts, the other gets a plain "try again" | `test_the_same_tap_twice_at_the_same_moment_counts_once` |

## Stock and buying

| What was wrong | Now | Checked by |
| --- | --- | --- |
| A stock count that was posted later wiped out what was sold or delivered since it was written | What moved in between comes on top | `test_a_count_that_is_posted_later_knows_what_was_sold_since`, `test_a_count_of_one_place_that_is_posted_later` |
| The list of one day ended at the wrong hour | It follows the working day | `test_the_list_of_one_day_ends_with_the_working_day` |
| A payment to a supplier could be taken back while the bank statement still showed it as matched | The match has to be undone first | `test_a_payment_on_the_bank_statement_is_not_taken_back` |
| Reading a supplier invoice with long gaps in its text could keep the server busy for minutes | Gaps are closed up first | `test_pasted_text_fills_the_fields` |
| A photo that was refused was kept in the database all the same | Kept only when it is accepted | `test_a_photo_can_be_added_once_by_who_wrote_it` |

## Staff, reports, connections and phones

| What was wrong | Now | Checked by |
| --- | --- | --- |
| Sick leave that was told afterwards still counted as a missed shift, and could cost a day's pay | It does not | `test_sick_leave_that_is_told_afterwards_is_no_missed_shift` |
| Reports and files over 50,000 lines were cut without a word, so the totals under them were too low | Refused with "Choose fewer days" | `test_a_list_that_is_too_long_is_refused_and_never_cut` |
| The report of unusual activity worked out every day of the sales target alone, thousands of questions for a year | One question for all days | `test_the_sales_target` |
| An order from a delivery app that we could not read was refused, and nobody here heard of it while the guest waited | Staff get the same alert as for a dish that is not on the menu | `test_staff_also_hear_of_an_order_that_nobody_can_read` |
| One message to another system that could not be made or sent stopped all the others | Each is worked on alone | `test_one_message_that_cannot_be_sent_does_not_hold_up_the_others` |
| One person whose alerts went wrong silenced the notes and phones of everybody | Each is worked on alone | `test_one_person_whose_news_fails_does_not_silence_the_others` (notes and phones) |
| Sign-ins that had ended stayed in the database, and in every backup, for ever | The clock throws them away | `test_the_clock_throws_old_sessions_away` |
| A strange time in a signed message, or a strange number in the address of a printer or a buzzer, gave a server error | Refused | `test_a_wrong_signature_opens_nothing`, `test_only_printers_inside_the_building`, `test_only_base_stations_inside_the_building` |

## Looked at and left as it is

- Stock goes down when a dish is paid. While tables are still eating, a count finds less on the shelf than the books say. Count before opening or after the last bill.
- A guest who types the wrong password is stopped after some tries for each address and account. Somebody with very many addresses gets more tries. A limit for the account alone would let strangers lock the Owner out; the code app under My account closes this door.
- Two people who change the same stock items at the same moment can, very rarely, both be told to try again. Nothing is half done then.
- Real payment companies, printers, phones, delivery apps and mail servers were not part of this: the tests use stand-ins.
