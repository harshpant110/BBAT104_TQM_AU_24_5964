# What RestroFlow must do

The rules that all code here is built from. They come from Harsh's requirement tracker and decisions, and were approved with the build plan on 23 December 2026. When a rule changes, change it here in the same commit as the code.

## Roles

| Role | Does | Must not |
| --- | --- | --- |
| Owner | Finance, reports, critical settings, permissions, creates Managers, sensitive approvals | Take orders, use the kitchen screen, assign tables, see customer lists |
| Manager | Runs the floor, menu, stock, staff accounts below Manager, approvals, day closing | See profit and loss, change critical settings, create Owners or Managers |
| Cashier | Bills, payments, refunds, own till | Approve own requests or till count, change policies |
| Waiter | Own tables and orders, sends to kitchen, asks for the bill | Take payments, give discounts, see other waiters' orders |
| Chef and Kitchen staff | Kitchen screen, item status, unavailable dishes, waste. The Chef also manages allergens | See prices, customer details, bills or reports |
| Guests and customers | Menu, QR ordering, takeaway, bookings, optional account | See anything but their own orders and bookings |

## Business rules

- **Emergency access.** The Owner can switch on named operational permissions for up to 4 hours, with a reason. It ends by itself, is audited, and never covers discounts, refunds, roles or security.
- **Orders.** Every waiter has their own login, and every order is traceable to one waiter. A reassigned order leaves the first waiter's view at once.
- **Tables.** One open order per table. A waiter opens their own tables and those nobody looks after.
- **Kitchen tickets.** Each sending is one ticket, numbered from 1 every working day. Sending the same list twice makes one ticket. Tickets never show prices.
- **Sold out.** Marked by the kitchen or a Manager, shown on every menu at once, and refused by the server.
- **Cancelling.** Free before the kitchen ticket is sent. After that it needs a reason and a Manager. An empty limit never skips approval.
- **Bills.** A bill is prepared, then issued with a number, then possibly cancelled. Numbers have no gaps, have at most 16 characters and start again each financial year. A cancelled bill keeps its number. An issued bill never changes: the order can be billed again after cancelling it.
- **Discounts.** Each cashier has a personal limit set by the Owner, in percent and, if wanted, in rupees. It counts for all their discounts on one bill together. Above it, the request goes to a queue, or a Manager enters a PIN on the spot. No limit set means always asking.
- **Refunds.** Only the Owner sets the limit, which starts at zero and counts for everything given back on one bill. Nobody approves their own request, but a Manager's own refund goes through directly. Money goes back the way it came. A refund makes a credit note and lowers the bill; "the payment was a mistake" makes the bill unpaid again. Money received on a part-paid bill can be refunded.
- **The Owner's thresholds.** Above them, only the Owner approves a discount or refund, also one asked by a Manager. Empty means Managers decide.
- **Nothing financial is deleted.** Bills and expenses are voided with a reason, refunds are separate records, and old bills keep their original prices and taxes. The database itself refuses changes.
- **Payments.** A bill can be paid in parts and by several methods. A double tap or retry never records a payment twice. Only one cashier has a bill; another can take it over, which is logged.
- **Till.** Cash needs an open till shift, unless the Owner turns that off. Expected cash is opening cash plus cash payments, tips in cash and cash put in, minus cash refunds and approved cash taken out. Counts cannot be edited. Someone else approves them, or sends them back to count again.
- **Closing the day.** Only when every till is approved and no money request is waiting. Unpaid bills or open orders need a note. After that nothing on that day changes, unless the Owner agrees to open it again. A working day starts at 4 in the morning; the Owner can change that.
- **GST.** Unregistered and composition restaurants show no GST on bills. Registered ones show CGST and SGST, or IGST. The rate comes from the dish, then its category, then the restaurant. Guests see prices before GST, with tax itemised.
- **Service charge.** Off at first. When it is on, the cashier adds it only if the guests agree. No GST on it. (Delhi High Court, 28 March 2025.)
- **QR ordering.** Staff open the table first. Guests at one table share a bill, and the link stops working when the table closes. The Owner can require a waiter to confirm the first order.
- **Takeaway.** No account needed. A guest can cancel until the kitchen accepts. An order waiting for online payment is cancelled after 30 minutes.
- **Online payment.** UPI and card only for signed-in customers. An order is paid only when the payment provider confirms it.
- **Bookings.** Each table stays free for one hour before and after a booking. The website and staff see the same availability.
- **Allergens.** Guests see only what the kitchen has declared. Unknown shows nothing, and nothing is verified automatically.
- **Reports.** The dashboard and Reports show one identical revenue figure: food and drink after discounts and refunds, before GST, by the day the bill was issued.
- **The Owner sees no guests.** No names, phones or number of customers, on screens or in PDFs.
- **Look.** Dark by default with a light option, in a new design of its own.
- **Dine-in Ordering screen.** A separate, simple screen for Manager, Cashier and Waiter: pick a free table or Takeaway, add dishes, pay by UPI or card. No cash here.
- **Menu browsing.** Every ordering screen has search on top, a category bar that stays visible, dishes grouped by category, and full square photos. The Manager sets the category order.
- **Security.** Sessions end when idle, public pages are rate-limited, and customer and staff logins are separate. Backups are restored as a test before they count.

## Architecture

One server program with clear internal modules, one PostgreSQL database, one restaurant.

- **Permissions live on the server.** Anything not explicitly allowed is refused, whatever the screen shows.
- **A bill and its payment save together or not at all.** Bills, payments and till counts are locked against edits in the database itself.
- **Screens are live.** Every change moves one counter in the database. Screens ask for it once a second and load again when it moved.
- **The server works out every price, tax and total.** Amounts sent by a browser are never trusted.
- **The new database is designed from this plan.** It does not reuse the old tables or names.
