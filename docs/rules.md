# What RestroFlow must do

The rules that all code here is built from. They come from Harsh's requirement tracker and decisions, and were approved with the build plan on 23 December 2026. When a rule changes, change it here in the same commit as the code.

## Roles

| Role | Does | Must not |
| --- | --- | --- |
| Owner | Finance, reports, critical settings, permissions, creates Managers, sensitive approvals | Take orders, use the kitchen screen, assign tables, see customer lists |
| Manager | Runs the floor, menu, stock, customers and offers, staff accounts below Manager, approvals, day closing | See profit and loss, change critical settings, create Owners or Managers |
| Cashier | Bills, payments, refunds, own till, customers | Approve own requests or till count, change policies |
| Waiter | Own tables and orders, sends to kitchen, asks for the bill | Take payments, give discounts, see other waiters' orders |
| Chef and Kitchen staff | Kitchen screen, item status, unavailable dishes, waste. The Chef also manages allergens | See prices, customer details, bills or reports |
| Guests and customers | Menu, QR ordering, takeaway, bookings, optional account | See anything but their own orders and bookings |

## Business rules

- **Emergency access.** The Owner can switch on named operational permissions for up to 4 hours, with a reason. It ends by itself, is audited, and never covers discounts, refunds, roles or security.
- **Orders.** Every waiter has their own login, and every order is traceable to one waiter. A reassigned order leaves the first waiter's view at once.
- **Tables.** One open order per table; more only by splitting it. A waiter opens their own tables and those nobody looks after. "Needs cleaning", "kept" and "blocked" are set by hand and end only by hand. Tables that need someone come first on the screen.
- **Several bills.** An open order without an issued bill can be split, joined with another one, or give dishes to it. Dishes keep their ticket and how far the kitchen is. A bill with a discount or an online payment has to be cleared first.
- **Waiting list.** Guests are seated on a free table only, and two staff can never give one table to two parties.
- **Kitchen tickets.** Each sending makes one ticket for each kitchen station, numbered from 1 every working day. Sending the same list twice makes no second ticket. Tickets never show prices.
- **Courses.** The first sending reaches the kitchen up to its earliest course. Later courses wait until the waiter sends them. An order can also be held back, or planned for a time at least 10 minutes away.
- **What the kitchen can say.** It can refuse a ticket with a reason: the dishes come off the bill. Once cooking has begun only a Manager can do that, after confirming the waste. Questions, delays and requests for changes are kept with the ticket.
- **Allergies at a table.** Noted for everybody or for one seat, shown highlighted on every ticket, and kept with each dish. The kitchen sees no names.
- **Set meals.** One price on the bill, and each dish in it on the ticket of its station. Only a whole meal is cancelled or moved. It cannot be ordered while a dish in it is sold out.
- **By weight.** Sold by staff only. The container is taken off, and the net weight times the price of a kilo is rounded once.
- **Menu prices.** When the Owner wants it, a Manager's new price waits for their approval and the old one counts until then. A file or a change of many prices is always shown before it is saved. A file never removes a dish.
- **No kitchen screen.** A counter can switch the kitchen off: dishes count as served at once, and website orders as ready to hand over.
- **Sold out.** Marked by the kitchen or a Manager, shown on every menu at once, and refused by the server.
- **Cancelling.** Free before the kitchen ticket is sent. After that it needs a reason and a Manager. The Owner can let waiters cancel a small amount per order alone; the start value is zero, so they always ask.
- **Bills.** A bill is prepared, then issued with a number, then possibly cancelled. Numbers have no gaps, have at most 16 characters and start again each financial year. A cancelled bill keeps its number. An issued bill never changes: the order can be billed again after cancelling it.
- **Discounts.** Each cashier has a personal limit set by the Owner, in percent and, if wanted, in rupees. It counts for all their discounts on one bill together. Above it, the request goes to a queue, or a Manager enters a PIN on the spot. No limit set means always asking.
- **Limits for everybody.** The Owner can set the most that may come off any bill, whoever approves, and whether a discount needs a reason.
- **Refunds.** Only the Owner sets the limit, which starts at zero and counts for everything given back on one bill. Nobody approves their own request, but a Manager's own refund goes through directly. Money goes back the way it came. A refund makes a credit note and lowers the bill; "the payment was a mistake" makes the bill unpaid again. Money received on a part-paid bill can be refunded.
- **The Owner's thresholds.** Above them, only the Owner approves a discount or refund, also one asked by a Manager. Empty means Managers decide.
- **Nothing financial is deleted.** Bills and expenses are voided with a reason, refunds are separate records, and old bills keep their original prices and taxes. The database itself refuses changes.
- **Payments.** A bill can be paid in parts and by several methods. A double tap or retry never records a payment twice. Only one cashier has a bill; another can take it over, which is logged.
- **Paying later.** Only for guests whose name and phone are on the bill. The order can end and stock goes down; the bill waits under Money owed until it is paid like any other. A reminder opens WhatsApp with the words ready, and a person presses send. The Owner sees amounts, never names.
- **Till.** Cash needs an open till shift, unless the Owner turns that off. Expected cash is opening cash plus cash payments, tips in cash and cash put in, minus cash refunds and approved cash taken out. Counts cannot be edited. Someone else approves them, or sends them back to count again. A count can name the next cashier: once it is approved, they start with that cash and get the open bills.
- **Closing the day.** Only when every till is approved and no money request is waiting. Unpaid bills or open orders need a note. After that nothing on that day changes, unless the Owner agrees to open it again. A working day starts at 4 in the morning; the Owner can change that.
- **GST.** Unregistered and composition restaurants show no GST on bills. Registered ones show CGST and SGST, or IGST. The state where guests are served decides which: the state of the GSTIN means CGST and SGST. The rate comes from the dish, then its category, then the restaurant. Exempt, nil-rated and non-GST dishes carry none. The code and the kind of each dish are copied to the bill. Before the day the registration counts, bills show no GST. Guests see prices before GST, with tax itemised.
- **Service charge.** Off at first, then a percentage or a fixed amount. When it is on, the cashier adds it only if the guests agree. No GST on it. (Delhi High Court, 28 March 2025.)
- **QR ordering.** Staff open the table first. The first phone at the table gets in by itself; the others need the 6-character code or the changing code on a staff screen. Guests at one table share a bill, and access ends when the table closes. The Owner can require a waiter to confirm the first order.
- **Takeaway.** No account needed. A guest can cancel until the kitchen accepts. An order waiting for online payment is cancelled after 30 minutes. If money may have arrived, staff decide.
- **Online payment.** UPI and card only, on the provider's page. An order is paid only when the payment provider itself confirms exactly this amount. Money that does not fit waits on a list for staff. It never counts in a till.
- **Pause.** One switch stops every order from guests. Staff carry on.
- **Bookings.** Each table stays free for one hour before and after a booking. The website and staff see the same availability. A visit counts as 90 minutes. An hour before, the table shows as booked and cannot be opened for others.
- **Opening hours.** A closure wins over a special day, and a special day over the week. Without hours nobody can book online.
- **Expenses.** Anything but goods for the kitchen. A Manager's counts at once, a cashier's waits for a Manager, and above the Owner's limit everybody's waits for the Owner. Only approved ones count. Never deleted: voided with a reason, and not once the day is closed or the till it came from is counted.
- **Petty cash.** One box apart from the tills. What is in it is the sum of its lines, which are never changed. It never gives more than it holds. A rejected expense puts the money back, and a difference at a count becomes a line of its own.
- **Profit and loss.** For the Owner only. Food counts on the day it is sold, at what its ingredients cost; GST and tips are left out. It says so when the cost of a sold dish is not known. The balance is an estimate and says so too.
- **Bank statement.** A line loaded before is skipped. A line and a cost are matched by themselves only when they fit each other and nothing else.
- **Journal.** Every entry balances to the paisa, or no file is made.
- **Stock.** What is in stock is the sum of moves that are only ever added. A move carries who, when and why. Nothing typed goes below zero. A sale may, and the next count puts it right.
- **When stock goes down.** Once, together with the payment that completes the bill, by the recipe of that day. A refund changes no stock: staff say what really came back.
- **Batches.** The one with the earliest use-by date is used first. A sale uses what is left after that.
- **Costs.** The average moves with each delivery, with GST in the price. People who neither buy nor see reports see amounts, never costs.
- **Waste and production.** The kitchen posts them. Above an amount set for the item the Manager looks at the waste, and refusing it puts the amount back. Counts and corrections are posted by the Manager. A posted entry never changes: it is undone or replaced, and both stay.
- **Buying.** A request is approved, becomes an order, and goods come in against it, also in parts. An invoice is paid in parts, never more than what is left.
- **Allergens.** Guests see only what the kitchen has declared. Unknown shows nothing, without any warning text, and nothing is verified automatically.
- **Customer accounts.** Optional and separate from staff accounts. A typed phone number proves nothing and never shows earlier orders.
- **Known guests.** Cashiers and Managers write them down and put them on an order until its bill is paid. Allergies noted there show on that page only, never on a ticket. Whoever has a website account changes their own phone number and email. Joining two records and deleting a person cannot be undone. A deleted person leaves every record except the name on issued bills.
- **Points.** Earned once, when a bill is paid, on dishes after discounts and before GST, and only for the part that was not paid with points. A refund takes its share back and returns points that were used. A balance never goes below zero, so points already spent are not claimed back. The Owner sets how they are earned and what they are worth.
- **Bring a friend.** Off until the Owner wants it. The code of a guest counts once for each phone number, and only for somebody who never paid here. Both get their points with the first order that is large enough.
- **Vouchers and happy hours.** Only the best offer counts on a bill. Discounts by hand come on top, and the Owner's limit for any bill holds for all of them together. A happy hour applies by itself when the bill is started, except to takeaway from the website, which keeps the price the guest saw. A voucher is refused with the reason, and an issued bill holds its use.
- **Gift cards and store credit.** Whoever has the code of a card can use it. Only Managers give cards away. Points, cards and credit pay a bill, but they are no money received: the card counted when it was sold. A refund goes back to where it came from, or becomes store credit for a guest we know. Two tills can never spend the same balance.
- **Deposits for bookings.** A Manager asks for one, and whoever takes payments records it. Never more than was asked. It is held until it is used on the bill of that booking or given back, never both, and it follows the guests when their order is joined with another. Giving one back has the limits of a refund. A deposit is no revenue, and no change to it can be edited or deleted.
- **UPI code.** With the restaurant's UPI address set, the exact amount shows as a code at the till, on the printed bill and for a deposit. The app never knows whether it was paid: staff look at the bank and record it. On a guest's own page it shows only while no payment provider is connected.
- **Other prices online.** The Owner can set a percentage or an amount on top of, or off, the menu prices for takeaway from the website. A percentage gives whole rupees. Guests at a table and staff always have the menu prices.
- **Customer screen.** It shows the order at the till beside it, without names. Whoever has its address can see it, so a new address stops the old one.
- **Messages to customers.** From the Manager, to at most 500 people, once an hour, and never to someone who said no. Every email has a link that stops them. For SMS and WhatsApp there is a list to download.
- **Working times.** Everyone except the Owner clocks in and out. One open time per person, at most 24 hours, breaks taken off, no overlaps, nothing in the future. A forgotten time can be added for 14 days; older ones, and every correction, need someone else and a reason. Both the old and the new times stay in the audit log.
- **Shifts and leave.** Nobody is planned twice at once or during approved leave. Someone else decides about a request for leave. Shifts on those days are taken away first.
- **Wages.** For the Owner only, also in the audit log. A day costs the month's pay divided by the days of that month, and an hour is a day's pay divided by the normal hours. Unpaid leave takes a day off; missed shifts, lateness and overtime count as agreed with each person. Hourly pay counts the hours worked. No two runs share a day. A draft is worked out fresh each time. A finished one is written down and locks the working times of its days. Once paid it never changes: a mistake is corrected in the next one. Wages count as a cost on the last day of the run; tips are handed on and are no cost.
- **Rights of one person.** The Owner can give one person a right or take one away, also until a day, but only rights that their role could have. Never for the Owner, so nobody changes their own.
- **Reports.** The first page and every report show one identical revenue figure: food and drink after discounts and refunds, before GST, by the day the bill was issued. Files need their own right, which only the Owner has at first, and each download is in the audit log.
- **Reports by email.** Each period once. An email stops when the person who set it up may no longer see that report.
- **What the Owner is told.** High discounts and refunds, many cancellations by one person, till differences, expenses that rise, and the sales target. The Owner sets the amounts. It informs and stops nobody.
- **The Owner sees no guests.** No names, phones or number of customers, on screens or in PDFs.
- **Look.** Dark by default with a light option, in a new design of its own.
- **Dine-in Ordering screen.** A separate, simple screen for Manager, Cashier and Waiter: pick a free table or Takeaway, add dishes, pay by UPI or card. No cash here. Whoever may not take payments sends the order to the cashier.
- **Menu browsing.** Every ordering screen has search on top, a category bar that stays visible, dishes grouped by category, and full square photos. The Manager sets the category order.
- **Security.** Sessions end when idle, public pages are rate-limited, and customer and staff logins are separate.
- **Code app.** Anybody can add a second step to their sign-in. A code counts once, 5 wrong ones block for 15 minutes, and switching it off needs a code. Whoever looks after a person can reset it; for the Owner that happens on the server.
- **PIN.** People sign in with it only on devices that a Manager or the Owner has shared. Never the Owner, nor anyone with a code app. After 5 wrong PINs the person waits a minute, and each further one doubles that. A stopped device ends what was opened on it.
- **Backups.** Only the Owner. A copy counts once it was restored and compared. Downloading one or putting one back needs the password again. A restore works on a spare database first, and the data it replaces is kept. The Owner hears when no good copy was made for two days longer than planned.

## Architecture

One server program with clear internal modules, one PostgreSQL database, one restaurant.

- **Permissions live on the server.** Anything not explicitly allowed is refused, whatever the screen shows.
- **A bill and its payment save together or not at all.** Bills, payments and till counts are locked against edits in the database itself.
- **Screens are live.** Every change moves one counter in the database. Screens ask for it once a second and load again when it moved.
- **The server works out every price, tax and total.** Amounts sent by a browser are never trusted.
- **The new database is designed from this plan.** It does not reuse the old tables or names.
