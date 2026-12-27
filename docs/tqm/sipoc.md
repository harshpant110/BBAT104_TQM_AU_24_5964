# SIPOC

[Documentation](../README.md) / Quality management

SIPOC shows the whole process on one page: who supplies what, what happens, and who gets the result. It covers the core process of a restaurant billing system, from the order to the payment.

![SIPOC diagram](../assets/diagrams/sipoc.svg)

## In words

| Step | Supplier | Input | Process | Output | Customer |
| :---: | --- | --- | --- | --- | --- |
| **1** | Guests | Table code, booking or takeaway request | Open the table or order | Order with a number | Waiter |
| **2** | Manager and Chef | Menu, prices, allergens, sold-out dishes | Choose dishes, send them to the kitchen | Ticket at each kitchen station | Chef and kitchen staff |
| **3** | Food suppliers | Ingredients and packaging | Cook and mark ready | Served dish, stock moved by recipe | Guests |
| **4** | Waiter | Dishes, notes, allergies, request for the bill | Issue the GST bill | Bill without gaps in the numbers | Guests and Cashier |
| **5** | Payment provider | Cash, UPI or card | Take the payment, count the till | Paid bill, daily totals, audit entries | Owner and accountant |

## Quality at each step

| Step | What must be right | How RestroFlow makes sure |
| :---: | --- | --- |
| **1** | One open order for each table | The database allows one, also when two waiters tap at once |
| **2** | Every dish reaches its station, once | Each sending has a key; the same key makes no second ticket |
| **3** | Nothing is forgotten | Tickets show their waiting time and late ones stand out |
| **4** | The sum and the GST | The server works them out from the menu and the settings |
| **5** | Each payment counts once | A unique key for each payment, and a till count by two people |

The requirements that come from this process are measured in the [CTQ tree](ctq.md).
