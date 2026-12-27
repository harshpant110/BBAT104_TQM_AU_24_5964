# Defect log and checksheets

[Documentation](../README.md) / Quality management

Every defect that a review of the code or the screens brought up was written down, corrected, and closed with a test that stays in the project. **34 defects were found, and 34 are corrected.**

| Severity | Meaning | Found | Corrected |
| --- | --- | ---: | ---: |
| **Critical** | Money, stock or records could be wrong | 12 | 12 |
| **Major** | A function did not work or misled somebody | 16 | 16 |
| **Minor** | Slower or less clear than it should be | 6 | 6 |

## How a defect is handled

```mermaid
flowchart LR
    a([Found]) --> b[Written down with its module and effect]
    b --> c[Cause and severity]
    c --> d[Test that shows the defect]
    d --> e[Smallest safe correction]
    e --> f{Test passes, and all others too?}
    f -->|No| e
    f -->|Yes| g([Closed, the test stays])
```

## Checksheet

Each dot is one defect.

**Cause and severity**

| Cause | Critical | Major | Minor | Total |
| --- | --- | --- | --- | ---: |
| **Calculation and record rules** | ●●●●● | ●●● |  | 8 |
| **Timing and simultaneous actions** | ●●●●●● | ● | ● | 8 |
| **Job isolation** |  | ●●●●● |  | 5 |
| **Outside services** | ● | ●●● |  | 4 |
| **Performance** |  | ● | ●●● | 4 |
| **Input validation** |  | ● | ●● | 3 |
| **Display** |  | ●● |  | 2 |
| **Total** | 12 | 16 | 6 | 34 |

**Module and cause**

| Module | Records | Timing | Isolation | Services | Speed | Input | Display | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: |
| **Billing** | ●●● | ●●● |  |  |  |  |  | 6 |
| **Inventory** | ●● | ● |  |  | ● | ● |  | 5 |
| **Payments** |  |  | ● | ●● |  | ● |  | 4 |
| **Accounting** | ● | ● |  |  | ● |  |  | 3 |
| **Orders** |  | ●● |  |  |  |  |  | 2 |
| **Notifications** |  |  | ● | ● |  |  |  | 2 |
| **Reports** | ● |  |  |  | ● |  |  | 2 |
| **Integrations** |  |  | ● | ● |  |  |  | 2 |
| **Security** |  |  |  |  | ● | ● |  | 2 |
| **Background jobs** |  |  | ● |  |  |  |  | 1 |
| **Kitchen** |  |  | ● |  |  |  |  | 1 |
| **Bookings** |  | ● |  |  |  |  |  | 1 |
| **Staff** | ● |  |  |  |  |  |  | 1 |
| **Printing** |  |  |  |  |  |  | ● | 1 |
| **Offline mode** |  |  |  |  |  |  | ● | 1 |

Billing, inventory and payments lead the list, the parts with the most rules. The [Pareto analysis](pareto.md) shows which causes to work on first.

## Log

<details>
<summary><b>Billing</b> (6)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D05 | The link of a bill that is paid later offered an online payment that then failed | Calculation and record rules | Major | The page shows the UPI code instead | `test_with_a_provider_the_guest_pays_there` |
| D06 | Two waiting discounts could pass the Owner's limit together | Timing and simultaneous actions | Critical | The limit is checked again when the second request is decided | `test_two_requests_together_never_pass_the_owners_limits` |
| D07 | Dishes cancelled after a discount made it a larger share of the bill than allowed | Timing and simultaneous actions | Critical | The limit is checked again when the bill is issued | `test_the_owners_limits_count_again_when_dishes_are_cancelled` |
| D08 | Two refunds or deposit returns could pass the Owner's limit together | Timing and simultaneous actions | Critical | The limit is checked again when the second request is decided | `test_two_requests_together_can_need_the_owner` |
| D09 | Several small credit notes could leave some paise on a bill that was fully refunded | Calculation and record rules | Critical | Credit notes always add up to exactly the bill | `test_a_bill_that_went_back_completely_leaves_nothing` |
| D10 | The prepared bill of a cancelled order stood in the way of closing the till | Calculation and record rules | Major | Bills of cancelled orders no longer count as open | `test_a_bill_of_a_cancelled_order_is_not_open_any_more` |

</details>

<details>
<summary><b>Inventory</b> (5)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D20 | A stock count posted later wiped out what was sold since it was written | Timing and simultaneous actions | Critical | What moved in between comes on top of the count | `test_a_count_that_is_posted_later_knows_what_was_sold_since` |
| D21 | The stock list of one day ended at the wrong hour | Calculation and record rules | Major | The list follows the working day | `test_the_list_of_one_day_ends_with_the_working_day` |
| D22 | A supplier payment could be taken back while the bank statement showed it as matched | Calculation and record rules | Critical | The match has to be undone first | `test_a_payment_on_the_bank_statement_is_not_taken_back` |
| D23 | A supplier invoice with long gaps in its text kept the server busy for minutes | Performance | Major | Gaps are closed before the text is read | `test_pasted_text_fills_the_fields` |
| D24 | A refused photo was kept in the database all the same | Input validation | Minor | A photo is kept only when it is accepted | `test_a_photo_can_be_added_once_by_who_wrote_it` |

</details>

<details>
<summary><b>Payments</b> (4)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D01 | A guest's online payment could get lost when the provider was silent or its page had closed | Outside services | Critical | The provider is asked again for a day after the page has ended | `test_a_payment_is_never_lost_while_the_provider_cannot_say` |
| D02 | One senseless answer from the provider stopped all other payments and refunds | Job isolation | Major | Every payment and refund is worked on alone | `test_one_page_that_goes_wrong_does_not_stop_the_others` |
| D03 | A refund that the provider refused later was reported to nobody | Outside services | Major | An alert is shown for a week and the state stays visible on the bill | `test_a_refund_that_fails_later_is_told` |
| D04 | A provider message in an odd form gave a server error | Input validation | Major | Unreadable messages are refused; any correct signature counts | `test_a_message_that_makes_no_sense_is_refused` |

</details>

<details>
<summary><b>Accounting</b> (3)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D11 | Money put into the petty cash during a count could make the count wrong | Timing and simultaneous actions | Critical | The two actions now run one after the other | `test_a_count_and_money_put_in_at_the_same_moment` |
| D12 | The months of the profit report did not add up to its total | Calculation and record rules | Critical | The profit report works out every figure of the chosen dates from one set of records | `test_profit_and_loss` |
| D13 | A long bank statement asked the database twice for each line | Performance | Minor | One question covers all lines | `test_a_long_statement_asks_the_database_no_more_than_a_short_one` |

</details>

<details>
<summary><b>Orders</b> (2)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D14 | A guest could still pay for an order that staff had cancelled | Timing and simultaneous actions | Critical | The payment page is closed first and a paid order is not cancelled | `test_nobody_pays_for_an_order_that_staff_cancelled` |
| D19 | The same tap twice at the same moment could give a server error | Timing and simultaneous actions | Minor | One tap counts and the other gets a plain answer | `test_the_same_tap_twice_at_the_same_moment_counts_once` |

</details>

<details>
<summary><b>Notifications</b> (2)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D18 | A wrong email address was tried every minute without end | Outside services | Major | A wrong address is tried once; a server that is down costs no tries | `test_a_server_that_cannot_be_reached_is_asked_once_and_a_wrong_address_too` |
| D30 | One person's failed alert silenced the notes of everybody | Job isolation | Major | Each person is worked on alone | `test_one_person_whose_news_fails_does_not_silence_the_others` |

</details>

<details>
<summary><b>Reports</b> (2)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D26 | Reports over 50,000 lines were cut, so their totals were too low | Calculation and record rules | Critical | Such a report asks for fewer days and is never cut | `test_a_list_that_is_too_long_is_refused_and_never_cut` |
| D27 | The sales target was worked out with one question for every day | Performance | Minor | One question covers all days | `test_the_sales_target` |

</details>

<details>
<summary><b>Integrations</b> (2)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D28 | An unreadable delivery-app order was refused and nobody was told | Outside services | Major | Staff get the same alert as for an unknown dish | `test_staff_also_hear_of_an_order_that_nobody_can_read` |
| D29 | One message to another system that failed stopped all the others | Job isolation | Major | Each message is worked on alone | `test_one_message_that_cannot_be_sent_does_not_hold_up_the_others` |

</details>

<details>
<summary><b>Security</b> (2)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D31 | Ended sign-ins stayed in the database and in every backup | Performance | Minor | The clock removes them | `test_the_clock_throws_old_sessions_away` |
| D32 | A strange time in a signed message or a strange number in an address gave a server error | Input validation | Minor | Such values are refused | `test_a_wrong_signature_opens_nothing` |

</details>

<details>
<summary><b>Background jobs</b> (1)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D15 | A silent mail server held up planned kitchen tickets and payments | Job isolation | Major | Every kind of work has a turn of its own | `test_something_slow_holds_up_nothing_else_and_runs_only_once` |

</details>

<details>
<summary><b>Kitchen</b> (1)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D16 | One planned ticket or booking that went wrong stopped all the others | Job isolation | Major | Each one is worked on alone | `test_one_planned_ticket_that_goes_wrong_does_not_hold_up_the_others` |

</details>

<details>
<summary><b>Bookings</b> (1)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D17 | A booking could be closed as a no-show while the guests were being seated | Timing and simultaneous actions | Major | The clock looks again before it closes a booking | `test_the_clock_never_closes_a_booking_that_was_seated_just_now` |

</details>

<details>
<summary><b>Staff</b> (1)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D25 | Sick leave reported afterwards still counted as a missed shift | Calculation and record rules | Critical | Approved leave is never a missed shift | `test_sick_leave_that_is_told_afterwards_is_no_missed_shift` |

</details>

<details>
<summary><b>Printing</b> (1)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D33 | Hindi came out as empty boxes on tickets, bills and reports | Display | Major | Hindi letters are joined and drawn correctly on paper | `test_hindi_comes_out_joined` |

</details>

<details>
<summary><b>Offline mode</b> (1)</summary>

| No. | Defect | Cause | Severity | Correction | Closed by |
| --- | --- | --- | --- | --- | --- |
| D34 | The screen looked live while a weak connection was hanging | Display | Major | After about five seconds the screen says that there is no connection | `offline.spec.ts` |

</details>
