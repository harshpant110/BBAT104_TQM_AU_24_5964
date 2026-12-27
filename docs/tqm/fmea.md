# FMEA: Failure Mode and Effects Analysis

[Documentation](../README.md) / Quality management

54 ways in which a restaurant billing system can fail were written down, rated and answered with a control in RestroFlow. The total risk went from **8,577 to 1,896 points, a reduction of 77.9 %**.

![Risk before and after the controls](../assets/diagrams/fmea-rpn.svg)

## How a risk is rated

`RPN = Severity x Occurrence x Detection`, each from 1 to 10. A high number means a serious effect, a frequent cause, or a failure that is hard to notice.

| Factor | 1 to 3 | 4 to 6 | 7 to 10 |
| --- | --- | --- | --- |
| **Severity** | Hardly noticed | Work is slower, somebody has to correct it | Wrong money, health or legal risk |
| **Occurrence** | Rare | Now and then | Often |
| **Detection** | Noticed at once | Noticed at a check | Noticed late or never |

The ratings are engineering judgement of the project: "before" describes a system without the control, "after" the same risk with the control in place. The severity of an effect stays the same; the controls lower how often it happens and how late it is noticed.

## Result

| | Before | After |
| --- | ---: | ---: |
| **Sum of all RPN** | 8,577 | 1,896 |
| **Highest RPN** | 360 | 96 |
| **Risks of 200 points or more** | 11 | 0 |

| Module | Risks | Before | After | Reduction |
| --- | ---: | ---: | ---: | ---: |
| Staff, roles & access | 4 | 880 | 252 | 71 % |
| Customer website, QR & takeaway | 4 | 376 | 80 | 79 % |
| Menu & allergens | 4 | 695 | 122 | 82 % |
| Tables & reservations | 6 | 651 | 152 | 77 % |
| Order management | 5 | 745 | 170 | 77 % |
| Kitchen display (KDS) | 6 | 877 | 218 | 75 % |
| Billing, payments & GST | 8 | 1,544 | 235 | 85 % |
| Dashboards, reports & themes | 5 | 722 | 156 | 78 % |
| Inventory, suppliers & operations | 9 | 1,413 | 424 | 70 % |
| Audit, backup & deployment | 3 | 674 | 87 | 87 % |

## The 11 highest risks

| No. | Failure | Effect | Control in RestroFlow | Before | After |
| --- | --- | --- | --- | ---: | ---: |
| F38 | **GST charged though the restaurant is not registered** | Customer overcharged, legal risk | Registration status checked before any GST | 360 | 27 |
| F02 | **A paid bill is removed without a trace** | Cash theft goes unnoticed | Void with reason instead of delete; add-only audit log | 288 | 27 |
| F03 | **Staff open data outside their role** | Prices, bills or phone numbers exposed | Server returns only permitted data; test covers every route | 280 | 48 |
| F04 | **Till shortage is not noticed** | Money lost every day | Shift closing with expected cash, approval and locked count | 240 | 32 |
| F28 | **Shared or temporary password stays in use** | Actions done in someone else's name | Own account for everyone; reset passwords must be changed; optional code app as a second step | 240 | 96 |
| F45 | **Unknown allergen shown as safe** | Serious health risk | Unknown stays unknown until the Manager reviews it | 240 | 40 |
| F39 | **Customer's phone number shown to all staff** | Loss of privacy and trust | Phone number sent only to roles that need it | 224 | 24 |
| F31 | **Stock in the system differs from the store** | Wrong purchase | Recipe stock, stock count and difference report | 216 | 72 |
| F08 | **Large discount given without approval** | Loss of income | Personal limits, approval queue, approval works only once | 210 | 28 |
| F18 | **Customer's note does not reach the kitchen** | Dish is made again | Note saved with the item and shown on the ticket | 210 | 42 |
| F23 | **Wrong or missing allergen record** | Risk to a customer's health | Record goes back for review when a recipe changes | 210 | 40 |

## All risks by module

S, O and D are severity, occurrence and detection. The number after the failure names the [voice](voice-of-customer.md#the-voices) that it would disappoint.

<details>
<summary><b>Staff, roles &amp; access</b> (4 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F03 | Staff open data outside their role (V03) | Prices, bills or phone numbers exposed | Screen hides data but the server still sends it | 8 | 5 | 7 | **280** | Server returns only permitted data; test covers every route | 8 | 2 | 3 | **48** |
| F27 | New staff press the wrong button (V27) | Mistakes in busy hours | Too many menus and unclear words | 6 | 6 | 5 | **180** | Role screens, plain labels, question before risky actions | 6 | 3 | 3 | **54** |
| F28 | Shared or temporary password stays in use (V28) | Actions done in someone else's name | No forced change | 8 | 5 | 6 | **240** | Own account for everyone; reset passwords must be changed; optional code app as a second step | 8 | 3 | 4 | **96** |
| F34 | Hours recorded wrongly (V34) | Wrong pay | Paper register | 6 | 5 | 6 | **180** | Clock-in and clock-out with Manager correction | 6 | 3 | 3 | **54** |

</details>

<details>
<summary><b>Customer website, QR &amp; takeaway</b> (4 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F36 | QR code does not open the table menu (V36) | Customer cannot order | Wrong or old code | 6 | 4 | 4 | **96** | Code linked to its table; waiter can take the order | 6 | 2 | 2 | **24** |
| F40 | Customer comes too early or too late (V40) | Crowd at the counter, cold food | No status shown | 5 | 6 | 4 | **120** | Status page follows the kitchen | 5 | 2 | 2 | **20** |
| F41 | Order cancelled after cooking has started (V41) | Food wasted | No time limit on cancelling | 5 | 4 | 4 | **80** | Cancel allowed only before acceptance | 5 | 2 | 2 | **20** |
| F44 | Table stays blocked after a change of plan (V44) | Empty table, lost sale | Customer must phone | 4 | 5 | 4 | **80** | Cancel link given with the booking | 4 | 2 | 2 | **16** |

</details>

<details>
<summary><b>Menu &amp; allergens</b> (4 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F11 | Old price stays on the menu or POS (V11) | Wrong bills and arguments | Price copied in several places | 7 | 4 | 5 | **140** | One menu record used by POS, QR and website | 7 | 2 | 2 | **28** |
| F23 | Wrong or missing allergen record (V23) | Risk to a customer's health | Recipe changed but record not updated | 10 | 3 | 7 | **210** | Record goes back for review when a recipe changes | 10 | 1 | 4 | **40** |
| F42 | Website price is different from the bill (V42) | Argument at the counter | Two price lists | 7 | 3 | 5 | **105** | Server sets the price from the menu | 7 | 1 | 2 | **14** |
| F45 | Unknown allergen shown as safe (V45) | Serious health risk | Missing data treated as 'no' | 10 | 3 | 8 | **240** | Unknown stays unknown until the Manager reviews it | 10 | 1 | 4 | **40** |

</details>

<details>
<summary><b>Tables &amp; reservations</b> (6 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F09 | No month calendar for bookings (V09) | Staff scan a list to find a day | Reservations shown only as a list | 5 | 6 | 4 | **120** | Month view added to reservations | 5 | 2 | 2 | **20** |
| F20 | Two groups given the same table (V20) | Customers upset | Table status not updated | 6 | 4 | 4 | **96** | Table opens and closes with its order | 6 | 2 | 2 | **24** |
| F29 | Booking is missed on arrival (V29) | Customer waits or leaves | Bookings kept in a notebook | 6 | 5 | 4 | **120** | Booking list by date with customer count and phone | 6 | 2 | 2 | **24** |
| F30 | Waiting customers are called in the wrong order (V30) | Arguments at the door | Names written on paper | 4 | 5 | 4 | **80** | Waiting list in time order | 4 | 2 | 2 | **16** |
| F35 | Gate not told about a large group (V35) | Crowding outside | Staff outside do not see bookings | 3 | 5 | 5 | **75** | Manager shares the day's booking list | 3 | 3 | 4 | **36** |
| F43 | Two bookings for the same table and time (V43) | Customer turned away | No clash check | 8 | 4 | 5 | **160** | Table and time checked before confirming | 8 | 2 | 2 | **32** |

</details>

<details>
<summary><b>Order management</b> (5 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F15 | Old bill cannot be found (V15) | Refund or query delayed | Long list without search | 5 | 6 | 4 | **120** | Search by number, date and status | 5 | 2 | 2 | **20** |
| F17 | Order entry is slow (V17) | Queue and lost orders | Too many steps on the screen | 6 | 6 | 4 | **144** | Categories, search and add-ons on one screen | 6 | 3 | 3 | **54** |
| F18 | Customer's note does not reach the kitchen (V18) | Dish is made again | Note told by mouth | 7 | 5 | 6 | **210** | Note saved with the item and shown on the ticket | 7 | 2 | 3 | **42** |
| F37 | Wrong dish reaches the table (V37) | Customer unhappy, food wasted | Order copied by hand | 7 | 5 | 5 | **175** | One order record from table to kitchen | 7 | 2 | 3 | **42** |
| F53 | Wrong date in the order number after midnight (V53) | Confusion in daily records | Date taken in world time (UTC) | 4 | 3 | 8 | **96** | Restaurant time zone used for the order number | 4 | 1 | 3 | **12** |

</details>

<details>
<summary><b>Kitchen display (KDS)</b> (6 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F19 | Food waits at the counter (V19) | Cold food | Waiter must keep asking | 6 | 5 | 5 | **150** | Live ready alert with sound | 6 | 2 | 3 | **36** |
| F21 | Old ticket is missed (V21) | Long wait for one table | Paper tickets mixed up | 7 | 5 | 5 | **175** | Time order, timer and priority mark | 7 | 2 | 3 | **42** |
| F22 | Customer orders a finished dish (V22) | Order cancelled after waiting | Menu not updated by kitchen | 6 | 6 | 4 | **144** | Unavailable mark works on POS, QR and website | 6 | 2 | 2 | **24** |
| F24 | Ticket cannot be read in the kitchen (V24) | Wrong item cooked | Small text and glare | 6 | 5 | 4 | **120** | Large ticket cards, colour status, dark mode | 6 | 2 | 3 | **36** |
| F25 | Ticket moves to the wrong status (V25) | Food served late or twice | Any status can be chosen | 6 | 5 | 4 | **120** | Fixed status steps checked on the server | 6 | 2 | 2 | **24** |
| F33 | Wrong item packed (V33) | Customer finds out at home | Order type not visible | 7 | 4 | 6 | **168** | Order type and full item list on the ticket | 7 | 2 | 4 | **56** |

</details>

<details>
<summary><b>Billing, payments &amp; GST</b> (8 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F04 | Till shortage is not noticed (V04) | Money lost every day | Cash never compared with bills | 8 | 5 | 6 | **240** | Shift closing with expected cash, approval and locked count | 8 | 2 | 2 | **32** |
| F08 | Large discount given without approval (V08) | Loss of income | No limit for each cashier | 7 | 5 | 6 | **210** | Personal limits, approval queue, approval works only once | 7 | 2 | 2 | **28** |
| F12 | Bill total is wrong (V12) | Customer overcharged or loss to restaurant | Totals calculated on the screen or by hand | 9 | 4 | 5 | **180** | Server recalculates each bill; billing tests | 9 | 1 | 2 | **18** |
| F13 | Same payment recorded twice (V13) | Customer charged twice | No duplicate check | 7 | 4 | 7 | **196** | Unique request number and locked saving step | 7 | 2 | 3 | **42** |
| F14 | Part payment recorded as full payment (V14) | Money is not collected | Only one payment allowed for a bill | 7 | 4 | 4 | **112** | Balance worked out after each payment | 7 | 2 | 2 | **28** |
| F16 | Shift closed with a wrong count (V16) | False shortage recorded | Totals copied by hand | 6 | 5 | 5 | **150** | Expected amounts filled in; count is locked after sending | 6 | 2 | 3 | **36** |
| F38 | GST charged though the restaurant is not registered (V38) | Customer overcharged, legal risk | Tax added without checking registration | 9 | 5 | 8 | **360** | Registration status checked before any GST | 9 | 1 | 3 | **27** |
| F46 | Split amounts do not add up (V46) | Someone pays too much | Division and rounding by hand | 6 | 4 | 4 | **96** | Server divides the bill and checks the balance | 6 | 2 | 2 | **24** |

</details>

<details>
<summary><b>Dashboards, reports &amp; themes</b> (5 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F01 | Sales figure on the dashboard is wrong (V01) | Owner takes wrong decisions | Refunds or void bills counted as sales | 8 | 4 | 6 | **192** | Reports read from the same bills; totals reconciled with the database | 8 | 2 | 3 | **48** |
| F06 | Custom themes missing (V06) | Screens do not match the restaurant style | Only light and dark available | 5 | 6 | 6 | **180** | Five colour themes chosen under Appearance | 5 | 2 | 2 | **20** |
| F07 | Manager sees old status (V07) | Late reaction to delays | Page does not refresh | 6 | 5 | 5 | **150** | Live updates and periodic refresh | 6 | 2 | 3 | **36** |
| F52 | Exported figures differ from the reports (V52) | Wrong filing, extra work | Figures typed again by hand | 7 | 4 | 5 | **140** | Export uses the same query as the report | 7 | 2 | 2 | **28** |
| F54 | Rent entry is missed (V54) | Profit shown too high | Expense paid but not entered | 4 | 3 | 5 | **60** | Expense record by category and month | 4 | 2 | 3 | **24** |

</details>

<details>
<summary><b>Inventory, suppliers &amp; operations</b> (9 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F10 | Stock runs out during service (V10) | Dishes refused, customers unhappy | No alert level set or checked | 6 | 6 | 5 | **180** | Reorder level for each item with low-stock alert | 6 | 3 | 3 | **54** |
| F26 | Waste is not recorded (V26) | Stock and cost figures are wrong | No simple place to enter it | 5 | 6 | 6 | **180** | Waste screen lowers the stock | 5 | 3 | 3 | **45** |
| F31 | Stock in the system differs from the store (V31) | Wrong purchase | Recipe or unit is wrong | 6 | 6 | 6 | **216** | Recipe stock, stock count and difference report | 6 | 4 | 3 | **72** |
| F32 | An item is left out of the purchase (V32) | Shortage the next day | List made from memory | 5 | 5 | 5 | **125** | Shopping list from low stock | 5 | 2 | 3 | **30** |
| F47 | Wrong quantity delivered (V47) | Shortage or extra cost | Order given by phone | 6 | 5 | 5 | **150** | Purchase order and goods receipt compared | 6 | 2 | 3 | **36** |
| F48 | Supplier payment is missed (V48) | Supply stops | Bills kept in a file | 6 | 4 | 6 | **144** | Supplier dues list with payment record | 6 | 2 | 3 | **36** |
| F49 | Packaging finishes on a busy day (V49) | Takeaway stops | Packaging not counted as stock | 5 | 5 | 6 | **150** | Packaging added to stock with an alert level | 5 | 3 | 3 | **45** |
| F50 | Fridge or oven service is missed (V50) | Breakdown, spoiled food | No service record | 7 | 4 | 6 | **168** | Service log with the next due date | 7 | 2 | 3 | **42** |
| F51 | Technician comes without the right part (V51) | Longer repair time | Fault told only by phone | 4 | 5 | 5 | **100** | Notes kept with the machine and in its service log | 4 | 4 | 4 | **64** |

</details>

<details>
<summary><b>Audit, backup &amp; deployment</b> (3 risks)</summary>

| No. | Failure | Effect | Cause | S | O | D | RPN | Control | S | O | D | RPN |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- | :---: | :---: | :---: | :---: |
| F02 | A paid bill is removed without a trace (V02) | Cash theft goes unnoticed | Delete option available to staff | 9 | 4 | 8 | **288** | Void with reason instead of delete; add-only audit log | 9 | 1 | 3 | **27** |
| F05 | Database lost or corrupted (V05) | Sales history gone | No tested backup | 9 | 2 | 9 | **162** | Daily copy, restored into a spare database and compared before it counts | 9 | 2 | 2 | **36** |
| F39 | Customer's phone number shown to all staff (V39) | Loss of privacy and trust | Full record sent to every screen | 8 | 4 | 7 | **224** | Phone number sent only to roles that need it | 8 | 1 | 3 | **24** |

</details>

## Next

The causes with the highest risk are followed in the [fishbone diagrams](fishbone.md), and the defects that were found in the code are in the [defect log](defect-log.md).
