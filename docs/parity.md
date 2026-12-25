# The same as the feature branch

On 24 December 2026 Harsh asked for an app that cannot be told from `feature/restroflow-development`: first the screens, then what they do, for every module and every role. This page is the checklist of that work, and names every difference that is known.

**How it was checked.** Both apps ran beside each other with similar data. For each screen the older one was opened in the role that uses it, its layout, wording, colours and measures were read, and the new one was put next to it in pictures. At the end a script opened 87 pages and tabs of the staff app in both, in light colours, on a phone and on a computer, for all six roles, and compared the size, weight, colour, height and place of every text and field with the same words. What a screen does was read in the older code and then built and tested here. A line counts as done only when its server tests and its walkthrough in a real browser pass. The walkthroughs (`web/e2e`) press the buttons of the finished screens with a real server and database behind them.

## Modules

| Module | Screens | Roles that use it | Server tests | Walkthrough |
| --- | --- | --- | --- | --- |
| Signing in, first setup, first password | Sign-in, PIN door, forgotten password, setup | everybody | `people` | `foundations`, `staff`, `safety` |
| Workspaces | One for each of the six roles, with approvals, bills for the till and the clock | everybody | `service`, `money`, `staffing` | `service`, `money`, `staff` |
| Dashboard | Figures, open orders, tables, late tickets | Owner, Manager | `reports` | `service` |
| Point of Sale and Dine-in Ordering | Order type, table, menu, dish window, cart, after sending | Manager, Cashier, Waiter | `service`, `money` | `service`, `floor` |
| Orders and bills | Billing, unpaid bills, history, order window, checkout, refunds, splitting, moving | Manager, Cashier, Waiter | `money`, `service` | `service`, `money`, `floor` |
| Tables | Floors, guest codes, live board, floor editor, cards, tags | Owner looks, Manager, Cashier, Waiter | `service`, `guests` | `floor`, `devices`, `guests` |
| Reservations | List, dialog, deposits, waiting list, calendar in three depths | Manager; calendar for everybody | `guests` | `guests`, `floor`, `paying` |
| Kitchen Display | Incoming, new, accepted, preparing, ready; hold, refuse, sold out, buzzers | Manager, Chef, Kitchen staff | `service`, `devices` | `service`, `floor`, `devices` |
| Menu | Categories, dishes, options, set meals, import, photos | Manager; others look | `service` | `service`, `floor` |
| Allergens | List, sources, declarations, reviews, versions | Chef, Manager, Owner | `stock` | `guests` |
| Recipes | Dish and batch recipes, versions, costs | Manager, Chef, Kitchen staff, Owner looks | `stock` | `stock` |
| Customers | Register, dues, ratings, points, gift cards | Manager, Cashier | `regulars`, `money` | `customers`, `money` |
| Inventory | Items, journal, production, counts, waste, areas, suppliers, buying, returns, transfers, reports | Manager; production by the kitchen | `stock` | `stock` |
| Team | Plan, attendance, leave, wages, directory | Owner, Manager; attendance for everybody | `staffing`, `people` | `staff` |
| Accounting | Expenses, petty cash, cash close, tills, bank, budgets, profit and loss, tax, invoices | Owner, Manager, Cashier | `books`, `money` | `money` |
| Reports | Seven groups, GST, exports, emails | Owner, Manager | `reports` | `money`, `customers` |
| Marketing | Coupons, happy hours, campaigns | Manager | `regulars` | `customers` |
| Operations | Equipment, documents | Manager | `office` | `office` |
| Settings | Sixteen pages from the profile to webhooks | Owner | `restaurant`, `people`, `devices`, `connections` | `foundations`, `safety`, `devices`, `connections`, `phones` |
| Customer display, kiosk, buzzers, printers | The screens and papers themselves | guests, staff | `devices`, `guests` | `paying`, `kiosk`, `devices` |
| Restaurant website | Editor with a view of a phone and a computer | Owner, Manager | `restaurant`, `guests` | `guests` |
| Guest website | Home, menu, booking, takeaway, ordering at the table, bill, account, 20 languages | guests | `guests` | `guests`, `paying`, `languages` |
| Without a connection | Selling, collecting, counting, kitchen | Manager, Cashier, Waiter, kitchen | `offline` | `offline` |

## Roles

The menu at the side is checked line by line for all six roles in the walkthrough `languages`; every page behind it, and for the Manager and the Owner also the pages that only a button leads to, is opened there in Hindi. Who may ask the server for what is one list in `server/people/tests/test_gates.py`: each call is tried by a person without the right and refused.

| Role | Menu |
| --- | --- |
| Owner | Home, Dashboard, Tables, Reservation calendar, Allergen management, Menu, Recipes, Team, Accounting, Reports, Attendance, Restaurant website, Settings |
| Manager | Home, Dashboard, Point of Sale, Dine-in Ordering, Orders, Tables, Reservations, Reservation calendar, Allergen management, Menu, Kitchen Display, Customers, Inventory, Recipes, Team, Accounting, Reports, Marketing, Operations, Attendance, Restaurant website |
| Cashier | Home, Point of Sale, Dine-in Ordering, Orders, Tables, Reservation calendar, Menu, Customers, Accounting, Attendance |
| Waiter | Home, Point of Sale, Dine-in Ordering, Orders, Tables, Reservation calendar, Menu, Attendance |
| Chef | Home, Reservation calendar, Allergen management, Kitchen Display, Recipes, Attendance |
| Kitchen staff | Home, Reservation calendar, Kitchen Display, Recipes, Attendance |

## Left out, because Harsh said so

Spanish invoicing, taxes and payment codes of other countries, the AI assistant, copying from server to server, and the practice mode. Several branches, a public sign-up, updating itself, own delivery and roles beyond the six had been given up in the older system already.

## Differences

What is more here stands behind "More details" or on a page of its own, so the screens look the same without it.

**Everywhere**
- The own credit line. No example photos of dishes: they came with the older system, and own ones can be uploaded.
- Money always with two decimals. Long times as "72 h 10 min".
- What was typed into a window survives loading the page again.
- "My account" with the PIN, the code app, messages on the phone and the printer of this device.

**Orders and bills**
- A service charge stands on its own line in the cart, the order and the lists, and whoever takes the payment can take it off.
- "Items served" counts what was served, not what was ordered. "Bill no." is the legal number of the bill.
- When guests ask for the bill on their phone, the cashier sees it at once.
- A discount on one dish, and an approver's PIN on the spot, are more. A price of a half or full portion cannot be typed over at the till.
- Voiding an unpaid bill opens its order again.
- Without a connection there is no service charge and no discount.

**Tables and reservations**
- Marking a table as occupied opens an empty order. A booked table is not made free by hand. A name of a table exists once in the restaurant.
- A guest visit keeps its code until it is started again. The keys of an NFC tag can be looked at again, and that is in the audit log.
- The clock closes a booking that nobody touched 90 minutes after its time as a no-show. The list holds the newest 500.
- One order for each visit of a table holds what the staff and the guests ordered. After paying on the phone, more dishes come through the waiter.

**Kitchen, menu and recipes**
- Late tickets follow the target set for the kitchen, 15 minutes at first. Set meals show as "for" their meal.
- A dish sold by weight has one price for a kilo. New prices can wait for the Owner, if the Owner wants that.
- The import also reads Excel files, and a dish without a food type is a mistake in it.
- An amount changed in a recipe alone asks for no new allergen review.

**Customers and marketing**
- One phone number belongs to one record. A guest with an account on the website changes their own number and email.
- Of a gift card only the last characters show. A deleted coupon stays readable on old bills. Happy hours may run past midnight.
- Campaign emails carry a link that stops them, and leave at 60 a minute at most.
- Complaints from the website have a page of their own, with an answer the guest reads.

**Inventory**
- Stock moves on the day of posting, and the entry carries the day that was typed.
- Counts and waste stand in the journal too. A supplier's open credit can pay an invoice, and a payment can be undone.
- Accepting a quotation makes the draft of a purchase order at once.
- "Menu price changes made from the Stock Journal" is not there: prices are changed in the menu.

**Team**
- Usernames are made by themselves. A payslip is a PDF. Opening finished wages again, breaks and the wages file have no button.

**Accounting and reports**
- The tax collected is less the tax of refunds. Supplier payments can be matched with the bank statement too. Voiding a petty-cash voucher puts the money back.
- The counted cash of a day includes tips, gift cards and deposits in cash.
- "Refunded" counts credit notes. A working day begins at 4 in the morning. A PDF holds at most 3,000 lines; Excel and CSV hold all.
- A report about own deliveries is not there, because there are none.

**Settings**
- Currency, time zone and country are fixed to India. Email stands where the old GST number was.
- One payment gateway at a time. Test payments complete an order only on a practice server.
- Several printers. A Windows printer needs a small program from that page. All devices of the staff are on the list of phones.
- The code app asks for the password first. A buzzer station is only called inside the own network, always signed.
- Copies: also made without cloud storage, each one restored and compared, and a password is asked before a download or a restore.
- Keys for other software end on a day. Messages to other systems are signed as in Standard Webhooks. MCP has its own address and tools.

**Guest website**
- "Call us" shows only when there is a phone number. The bill as a PDF, points, bringing a friend and deleting the account are more.
- Terms and privacy, and a page to say that something went wrong, are more.
- Guests type one weight; staff take off the container.
- A dish that cannot be had any more leaves the basket with a notice. One that is paused stays until the guest takes it out, as in the older system.

## Not tried

Real payment providers, printers, drawers, buzzers, tags, cloud storage and delivery apps. No native speaker has read the translations.

These buttons have server tests, but no walkthrough presses them on the finished screens: resetting somebody's code app, saving, changing and deleting a draft in the stock journal, reversing a voucher, undoing a supplier's payment, renaming a floor, voiding a bill from the order window, and scanning a ticket at the till.
