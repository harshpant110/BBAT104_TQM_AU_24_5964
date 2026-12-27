# Voice of the Customer and House of Quality

[Documentation](../README.md) / Quality management

Quality starts with the people who live with the result. 18 groups of people touch the work of a restaurant; 54 statements say in their words what they need. Each statement leads to one of 16 needs, to a function of RestroFlow, and to a measure that shows whether the need is met.

The statements were written from an analysis of each role and of the requirement tracker. Importance runs from 1 (nice to have) to 5 (essential).

## Stakeholders

| No. | Stakeholder | Contact with RestroFlow | What matters most | Influence | Interest | Approach |
| --- | --- | --- | --- | :---: | :---: | --- |
| S01 | **Restaurant owner** | Signs in: Owner | Profit, control over money and staff | 5 | 5 | Manage closely |
| S02 | **Manager** | Signs in: Manager | Smooth daily running of the floor, staff and stock | 5 | 5 | Manage closely |
| S03 | **Cashier** | Signs in: Cashier | Fast, correct bills and a till that matches | 4 | 5 | Manage closely |
| S04 | **Waiter** | Signs in: Waiter | Quick orders and clear table status | 4 | 5 | Manage closely |
| S05 | **Chef** | Signs in: Chef | Clear tickets, stock and allergen information | 4 | 5 | Manage closely |
| S06 | **Kitchen staff** | Signs in: Kitchen staff | Knowing what to cook next | 3 | 5 | Keep informed |
| S07 | **New or trainee staff** | Signs in with their job role | Learning the screens quickly | 2 | 4 | Keep informed |
| S08 | **Host at the front desk** | Uses the bookings and tables screens | Seating customers without clashes | 3 | 4 | Keep informed |
| S09 | **Storekeeper** | Manager records the stock work | Right stock at the right time | 3 | 4 | Keep informed |
| S10 | **Takeaway packing staff** | Reads the kitchen display | Packing the right order | 2 | 4 | Keep informed |
| S11 | **Cleaning and dishwashing staff** | Told by floor staff; attendance recorded | Knowing which tables are free, fair hours | 2 | 2 | Monitor |
| S12 | **Security and parking staff** | Told by floor staff | Knowing about expected customers | 1 | 2 | Monitor |
| S13 | **Customer** | QR menu, website, takeaway, booking and bill; no account | Easy ordering and booking, safe food, right bill | 5 | 5 | Manage closely |
| S14 | **Food and ingredient supplier** | Purchase orders, receipts, payments | Clear orders and payment on time | 3 | 4 | Keep informed |
| S15 | **Packaging and beverage supplier** | Purchase orders | Early notice before stock ends | 2 | 3 | Monitor |
| S16 | **Equipment maintenance technician** | Equipment and service log | Knowing what was serviced and when | 2 | 3 | Monitor |
| S17 | **Chartered accountant** | Receives exported reports | Clean numbers for filing | 3 | 4 | Keep informed |
| S18 | **Landlord** | Rent recorded as an expense | Rent on time | 2 | 2 | Monitor |

### Influence and interest

| | Lower interest | Higher interest |
| --- | --- | --- |
| **Higher influence** | | **Manage closely:** Restaurant owner, Manager, Cashier, Waiter, Chef, Customer |
| **Lower influence** | **Monitor:** Cleaning and dishwashing staff, Security and parking staff, Packaging and beverage supplier, Equipment maintenance technician, Landlord | **Keep informed:** Kitchen staff, New or trainee staff, Host at the front desk, Storekeeper, Takeaway packing staff, Food and ingredient supplier, Chartered accountant |

## The voices

<details>
<summary><b>Restaurant owner</b> (6)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V01 | “I want to see today's sales, bills and payments on one screen.” | W08 Business overview and reports | 5 | Owner dashboard with revenue by day, 7 days, month or chosen dates | Dashboard total equals bill total |
| V02 | “No one should be able to delete a bill and hide cash.” | W07 Approvals and a record of sensitive actions | 5 | Paid bills can only be voided with a reason; audit log keeps every action | Deleted paid bills: 0 |
| V03 | “I want to decide what each staff member can open.” | W06 Each person sees only their own work | 5 | Owner sets the permissions of each role; checked on the server | Unauthorised requests refused: 100% |
| V04 | “Tell me when the till is short or over.” | W07 Approvals and a record of sensitive actions | 5 | Till count compared with expected cash; Manager approves, Owner reviews | Till counts reviewed: 100% |
| V05 | “My sales history must never be lost.” | W14 Always available, no lost data | 5 | Automatic copies of the database, each one restored and compared | Restored data identical to original |
| V06 | “I want to change the look and colours to match my restaurant.” | W12 Comfortable, readable screens and themes | 4 | Five colour themes with light and dark looks, kept with the account | Theme kept after sign-in again |

</details>

<details>
<summary><b>Manager</b> (5)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V07 | “I want to see orders, tables and kitchen status together.” | W08 Business overview and reports | 5 | Manager workspace with live orders, tables, stock alerts and approvals | Key status visible on one page |
| V08 | “Big discounts and cancellations must come to me first.” | W07 Approvals and a record of sensitive actions | 5 | Approval queue, or Manager PIN at the counter | Over-limit discounts without approval: 0 |
| V09 | “I want to see all bookings of the month in one calendar.” | W13 Find things quickly: search, filter, calendar | 4 | Month calendar of reservations with day details | Find any day's bookings within 10 seconds |
| V10 | “Warn me before an ingredient finishes.” | W09 Stock, suppliers and equipment under control | 4 | Low-stock alert on the Manager workspace and shopping list | Items below limit shown: 100% |
| V11 | “Changing the menu, price or availability should take a minute.” | W01 Easy to learn and use | 4 | Menu screen with items, categories, sizes, add-ons and availability | Price change visible on the next order |

</details>

<details>
<summary><b>Cashier</b> (5)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V12 | “The bill must add up by itself, with tax and discount.” | W04 Correct bill and tax | 5 | Server calculates items, discount, service charge, GST and rounding | Difference in recalculated bills: 0 |
| V13 | “If I press Pay twice, the guest must not pay twice.” | W05 Safe and clear payments | 5 | Each payment request has its own number and is saved once | Duplicate payments in tests: 0 |
| V14 | “Let me split one bill between cash, UPI and card.” | W05 Safe and clear payments | 4 | Several payments on one bill with the balance shown | Paid + balance = bill total |
| V15 | “I want to find an old bill quickly.” | W13 Find things quickly: search, filter, calendar | 4 | Search and filters on orders and bills | Bill found within 10 seconds |
| V16 | “Closing my shift should not take half an hour.” | W02 Fast service with few steps | 4 | Till count on one screen with the expected cash; settlement as Excel or CSV | Shift closed in one screen |

</details>

<details>
<summary><b>Waiter</b> (4)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V17 | “I need to take an order in very few taps.” | W02 Fast service with few steps | 5 | POS with categories, search and saved add-ons | Taps to send a simple order |
| V18 | “The kitchen must get my notes, like less spicy.” | W03 Right order reaches the kitchen | 5 | Item notes and add-ons printed on the ticket and KDS | Notes shown on the KDS: 100% |
| V19 | “Tell me when my food is ready.” | W02 Fast service with few steps | 4 | Ready alert to the waiter who took the order | Alert after Ready |
| V20 | “I want to know which table is mine and which is free.” | W02 Fast service with few steps | 4 | Table map with status and assigned waiter | Table status matches the open order |

</details>

<details>
<summary><b>Chef</b> (3)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V21 | “Show me the oldest order first.” | W03 Right order reaches the kitchen | 5 | Kitchen display sorted by time with priority and hold | Late tickets highlighted |
| V22 | “I want to mark a dish as finished so nobody orders it.” | W03 Right order reaches the kitchen | 4 | Kitchen can mark a dish unavailable | Orders for unavailable dishes: 0 |
| V23 | “Allergen details must be kept with each recipe.” | W11 Clear food and allergen information | 5 | Allergen record for each dish and ingredient, reviewed by the Manager | Dishes with a reviewed allergen record |

</details>

<details>
<summary><b>Kitchen staff</b> (3)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V24 | “Big text please, I read from far away.” | W12 Comfortable, readable screens and themes | 4 | Kitchen display with large ticket cards and a dark look | Readable at arm's length on a tablet |
| V25 | “I should not press a wrong status by mistake.” | W01 Easy to learn and use | 4 | Only allowed status steps are offered | Wrong status changes refused |
| V26 | “If food is wasted, let me note it quickly.” | W09 Stock, suppliers and equipment under control | 3 | Waste entry with item, quantity and reason | Waste entries with a reason: 100% |

</details>

<details>
<summary><b>New or trainee staff</b> (2)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V27 | “I joined today. I should be able to work without a long class.” | W01 Easy to learn and use | 5 | Each role sees only its own simple screens; user handbook | Tasks completed without help |
| V28 | “My password should be mine only.” | W06 Each person sees only their own work | 4 | Own account for everyone; a password given after a reset must be changed at the next sign-in | Temporary passwords left in use: 0 |

</details>

<details>
<summary><b>Host at the front desk</b> (2)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V29 | “I want to see who is coming today and at what time.” | W13 Find things quickly: search, filter, calendar | 4 | Reservation list with date filter and calendar | Today's bookings on one screen |
| V30 | “If we are full, I need a waiting list.” | W10 Easy ordering and booking for customers | 3 | Waiting list with party size and expected wait | Waiting customers recorded: 100% |

</details>

<details>
<summary><b>Storekeeper</b> (2)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V31 | “Stock should go down by itself when a dish is sold.” | W09 Stock, suppliers and equipment under control | 4 | Recipe-based stock movement for each order | Stock movement for each sale with a recipe |
| V32 | “I need a list of what to buy.” | W09 Stock, suppliers and equipment under control | 3 | Shopping list and purchase orders | Low items on the list: 100% |

</details>

<details>
<summary><b>Takeaway packing staff</b> (1)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V33 | “Show clearly that an order is takeaway and what goes in it.” | W03 Right order reaches the kitchen | 4 | Order type and items on the ticket | Takeaway mark on the ticket: 100% |

</details>

<details>
<summary><b>Cleaning and dishwashing staff</b> (1)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V34 | “Record my hours correctly, I am paid by them.” | W15 Fair and clear work for staff | 4 | Attendance and leave records | Worked hours match attendance |

</details>

<details>
<summary><b>Security and parking staff</b> (1)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V35 | “Tell me when a big group is expected.” | W16 Good relations with suppliers and partners | 2 | Booking calendar shows the number of guests for every booking | Large bookings told before opening |

</details>

<details>
<summary><b>Customer</b> (11)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V36 | “I want to scan and order without installing an app.” | W10 Easy ordering and booking for customers | 5 | QR menu opens in the phone browser, no account | Order placed from QR without sign-in |
| V37 | “Bring exactly what I ordered.” | W03 Right order reaches the kitchen | 5 | Order with items, notes and size goes straight to the kitchen | Wrong items served |
| V38 | “Do not charge me anything I cannot understand.” | W04 Correct bill and tax | 5 | Bill shows items, discount, service charge and tax on separate lines | Bill lines add up to the total |
| V39 | “Keep my phone number private.” | W06 Each person sees only their own work | 4 | Phone number hidden from kitchen and other customers | Kitchen responses without phone numbers: 100% |
| V40 | “Tell me when my parcel is ready.” | W10 Easy ordering and booking for customers | 5 | Order status page with a private link | Status page matches the kitchen status |
| V41 | “Let me cancel if I made a mistake.” | W10 Easy ordering and booking for customers | 3 | Cancel before the kitchen accepts | Late cancellations refused |
| V42 | “The price on the website and at the counter must be the same.” | W04 Correct bill and tax | 4 | Same menu and price for website and POS | Price differences: 0 |
| V43 | “If I booked a table, keep it for me.” | W10 Easy ordering and booking for customers | 5 | Booking checked for table and time | Two bookings on one table and time: 0 |
| V44 | “I should be able to cancel my booking online.” | W10 Easy ordering and booking for customers | 3 | Private link to see and cancel the booking | Cancelled bookings free the table |
| V45 | “I have a nut allergy. Tell me honestly what is in the dish.” | W11 Clear food and allergen information | 5 | Allergens on the menu; unknown is shown as unknown | Unknown shown as safe: 0 |
| V46 | “We are ten people. Seat us together and split the bill.” | W05 Safe and clear payments | 4 | Customer count, table capacity and split bill | Split parts add up to the bill |

</details>

<details>
<summary><b>Food and ingredient supplier</b> (2)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V47 | “Send a clear order: item, quantity and date.” | W09 Stock, suppliers and equipment under control | 4 | Purchase order with items, quantity, price and status | Received quantity compared with ordered |
| V48 | “Pay me on time and keep the record.” | W16 Good relations with suppliers and partners | 4 | Supplier invoices, payments and dues | Overdue supplier bills visible |

</details>

<details>
<summary><b>Packaging and beverage supplier</b> (1)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V49 | “Give me notice before you run out of boxes.” | W09 Stock, suppliers and equipment under control | 3 | Packaging kept as a stock item with a reorder level | Packaging items with a reorder level |

</details>

<details>
<summary><b>Equipment maintenance technician</b> (2)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V50 | “I want to know when this machine was last serviced.” | W09 Stock, suppliers and equipment under control | 3 | Equipment list with service dates, cost and next due date | Overdue services shown: 100% |
| V51 | “Tell me the fault clearly before I come.” | W16 Good relations with suppliers and partners | 2 | Notes and remarks kept with each machine and each service | Service entries with a note |

</details>

<details>
<summary><b>Chartered accountant</b> (2)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V52 | “Give me clean monthly figures in Excel.” | W08 Business overview and reports | 4 | Seven report groups with Excel, CSV and PDF export | Export total equals report total |
| V53 | “An order made after midnight should carry the right date.” | W04 Correct bill and tax | 3 | Order number uses the working day of the restaurant in its own time zone | Order date equals local date |

</details>

<details>
<summary><b>Landlord</b> (1)</summary>

| No. | What they say | Need | Importance | Answer in RestroFlow | Measure |
| --- | --- | --- | :---: | --- | --- |
| V54 | “Pay the rent on the agreed date.” | W16 Good relations with suppliers and partners | 2 | Rent recorded as an expense | Rent entry each month |

</details>

## The 16 needs

A need becomes heavier when its voices rate it as important, when a paper bill book or a basic billing program serves it badly, and when it matters in daily work.

| Need | Kind | Voices | Importance | Paper book | Basic software | RestroFlow goal | Weight |
| --- | --- | :---: | :---: | :---: | :---: | :---: | ---: |
| W11 **Clear food and allergen information** | Safety | 2 | 5.0 | 2 | 2 | 5 | 10.6 % |
| W01 **Easy to learn and use** | Usability | 3 | 4.3 | 3 | 3 | 5 | 7.7 % |
| W02 **Fast service with few steps** | Usability | 4 | 4.2 | 2 | 3 | 5 | 7.5 % |
| W07 **Approvals and a record of sensitive actions** | Security | 3 | 5.0 | 2 | 3 | 5 | 7.1 % |
| W10 **Easy ordering and booking for customers** | Usability | 6 | 4.0 | 2 | 3 | 5 | 7.1 % |
| W12 **Comfortable, readable screens and themes** | Usability | 2 | 4.0 | 3 | 3 | 5 | 7.1 % |
| W13 **Find things quickly: search, filter, calendar** | Usability | 3 | 4.0 | 2 | 3 | 5 | 7.1 % |
| W14 **Always available, no lost data** | Reliability | 1 | 5.0 | 3 | 3 | 5 | 7.1 % |
| W06 **Each person sees only their own work** | Security | 3 | 4.3 | 2 | 3 | 5 | 6.1 % |
| W03 **Right order reaches the kitchen** | Accuracy | 5 | 4.6 | 2 | 4 | 5 | 6.1 % |
| W15 **Fair and clear work for staff** | People | 1 | 4.0 | 3 | 2 | 4 | 5.7 % |
| W04 **Correct bill and tax** | Accuracy | 4 | 4.2 | 3 | 4 | 5 | 5.6 % |
| W08 **Business overview and reports** | Visibility | 3 | 4.7 | 2 | 4 | 5 | 4.9 % |
| W05 **Safe and clear payments** | Accuracy | 3 | 4.3 | 3 | 4 | 5 | 4.6 % |
| W09 **Stock, suppliers and equipment under control** | Visibility | 7 | 3.4 | 2 | 3 | 4 | 3.2 % |
| W16 **Good relations with suppliers and partners** | People | 4 | 2.5 | 3 | 2 | 3 | 2.6 % |

Ratings for the paper book, basic software and the goal are the project's own judgement on a scale from 1 to 5.

## House of Quality

The House of Quality (Quality Function Deployment) connects each need with the technical answers. A filled circle is a strong link.

![House of Quality](../assets/diagrams/house-of-quality.svg)

### The six most important answers, measured

| Rank | Technical answer | Points | Target | Result |
| :---: | --- | ---: | --- | --- |
| 1 | **Steps to finish a common task** | 304 | 5 taps or fewer | 4 taps to send a simple order |
| 2 | **Input checks on the server** | 297 | Every call | 567 of 567 calls check their input; prices and totals come from the server only |
| 3 | **Approvals and audit log** | 225 | Every sensitive action | Recorded, and locked in the database |
| 4 | **Role-based screens and permission checks** | 221 | Every call | 567 of 567 calls on the permission list |
| 5 | **Dashboards and month calendar** | 209 | One page for each role | 6 start pages, 1 dashboard, 1 calendar |
| 6 | **Live order and kitchen updates** | 201 | 2 seconds or less | 0.6 seconds to the kitchen screen |

The figures behind the results are in the [test report](../testing/test-report.md#measured-quality). The data of this page is in [docs/assets/source/data](../assets/source/data).
