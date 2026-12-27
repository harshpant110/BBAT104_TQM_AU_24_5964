# Roles and permissions

[Documentation](../README.md) / Design

RestroFlow has six staff roles and 39 permissions. A person sees only the menus of their role, and the server checks the permission again on every call.

![Roles and permissions in Settings](../assets/screenshots/roles.webp)

## The menu of each role

| Role | Menu |
| --- | --- |
| Owner | Home, Dashboard, Tables, Reservation calendar, Allergen management, Menu, Recipes, Team, Accounting, Reports, Attendance, Restaurant website, Settings |
| Manager | Home, Dashboard, Point of Sale, Dine-in Ordering, Orders, Tables, Reservations, Reservation calendar, Allergen management, Menu, Kitchen Display, Customers, Inventory, Recipes, Team, Accounting, Reports, Marketing, Operations, Attendance, Restaurant website |
| Cashier | Home, Point of Sale, Dine-in Ordering, Orders, Tables, Reservation calendar, Menu, Customers, Accounting, Attendance |
| Waiter | Home, Point of Sale, Dine-in Ordering, Orders, Tables, Reservation calendar, Menu, Attendance |
| Chef | Home, Reservation calendar, Allergen management, Kitchen Display, Recipes, Attendance |
| Kitchen staff | Home, Reservation calendar, Kitchen Display, Recipes, Attendance |

## Permissions at the start

● has the permission. The Owner can change most of them for a role under **Settings, People, Roles & permissions**, or for one person, also until a certain day.

| Permission | Owner | Manager | Cashier | Waiter | Chef | Kitchen staff |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Take orders**<br>Open a table or a takeaway and send dishes to the kitchen. |  | ● | ● | ● |  |  |
| **Change anyone's order**<br>Cancel, move to another table, or give to another waiter. |  | ● |  |  |  |  |
| **Handle guest orders**<br>Accept or decline what comes from the website and the kiosk, hand it over, and pause such orders. |  | ● | ● |  |  |  |
| **Bill and take payments**<br>Make bills, take payments and run their own till. |  | ● | ● |  |  |  |
| **Give discounts**<br>Up to their own limit. Above it, someone else must approve. |  | ● | ● |  |  |  |
| **Give refunds**<br>Cashiers up to the refund limit. Above it, someone else must approve. |  | ● | ● |  |  |  |
| **Cancel unpaid bills**<br>Without it, cancelling a bill needs approval. |  | ● |  |  |  |  |
| **Approve requests and till counts**<br>Never their own. | ● | ● |  |  |  |  |
| **See sales and reports**<br>Revenue, GST, payments, discounts and refunds. | ● | ● |  |  |  |  |
| **See all tables and orders**<br>Look only. Without it, people see just their own orders. | ● | ● | ● |  |  |  |
| **Manage tables**<br>Add, edit and block tables, and assign waiters. |  | ● |  |  |  |  |
| **Edit the menu**<br>Categories, dishes, prices, options, photos and GST rates. |  | ● |  |  |  |  |
| **Mark dishes sold out**<br>Sold-out dishes cannot be ordered until someone marks them available. |  | ● |  |  | ● | ● |
| **Declare allergens**<br>What each ingredient, dish and option contains. Guests read it on the menu. |  | ● |  |  | ● |  |
| **Confirm allergens**<br>Look at where each statement comes from, and choose which allergens the restaurant looks at. |  | ● |  |  |  |  |
| **See the stock**<br>What is there, what runs low, and recipes. Costs only with buying or reports. | ● | ● |  |  | ● | ● |
| **Write down waste and production**<br>Also moves between places, and asking for goods. |  | ● |  |  | ● | ● |
| **Manage stock and buying**<br>Items, recipes, counts, corrections, suppliers, orders and supplier invoices. |  | ● |  |  |  |  |
| **Use the kitchen screen**<br>Accept tickets and mark dishes ready. |  | ● |  |  | ● | ● |
| **Take and change bookings**<br>With the guests' names and phone numbers. Without it, waiters see the bookings of their own tables. |  | ● |  |  |  |  |
| **Look after customers**<br>Names, phone numbers, visits, points and credit of regular guests. The Owner never sees them. |  | ● | ● |  |  |  |
| **Read ratings and solve complaints**<br>The Owner sees them without names or phone numbers. | ● | ● |  |  |  |  |
| **Download reports**<br>Every report they can see, as a spreadsheet or PDF, and by email. | ● |  |  |  |  |  |
| **Write down expenses**<br>Also the petty cash box. What a cashier writes down waits for a Manager or the Owner. | ● | ● | ● |  |  |  |
| **Count the cash of a day**<br>What the tills should hold at the end of a day, and what is really there. | ● | ● |  |  |  |  |
| **See profit and loss**<br>Also budgets, the balance sheet, the bank statement check and the accountant's journal. | ● |  |  |  |  |  |
| **Set limits and money rules**<br>Discount and refund limits, and when the Owner must approve. | ● |  |  |  |  |  |
| **Manage offers**<br>Coupons, happy hours, gift cards as presents, points by hand, messages to customers, joining and deleting records. |  | ● |  |  |  |  |
| **Look after equipment and documents**<br>Machines and their services, contracts, instructions and other papers. |  | ● |  |  |  |  |
| **Set up printers and screens**<br>Receipt printers, customer screens and table buzzers. | ● | ● |  |  |  |  |
| **Edit service settings**<br>Service charge, rounding and the kitchen time target. | ● | ● |  |  |  |  |
| **Clock in and see their own work**<br>Also their shifts, their figures, and asking for leave. |  | ● | ● | ● | ● | ● |
| **Plan shifts and look after working times**<br>Who is in, corrections of times, and leave. | ● | ● |  |  |  |  |
| **Work out and pay wages**<br>Everyone's pay. Always the Owner, and only the Owner. | ● |  |  |  |  |  |
| **Manage staff accounts**<br>The Owner looks after everyone. Managers look after everyone but Managers. | ● | ● |  |  |  |  |
| **Change what each role can do**<br>Always the Owner, and only the Owner. | ● |  |  |  |  |  |
| **Edit restaurant details**<br>Name, address, logo, GST registration, invoice text, and what guests can do online. | ● |  |  |  |  |  |
| **Edit the website**<br>Words, photos, opening hours, special days and closures. | ● | ● |  |  |  |  |
| **Read the audit log**<br>See who did what, and when. | ● |  |  |  |  |  |

## Rules around the rights

- **Only what is allowed.** Each of the 567 calls of the server is on one list with its permission. A test fails when a call is missing there.
- **Nobody approves for themselves.** Requests, till counts, leave and expenses are decided by somebody else.
- **Nobody changes their own rights.** The Owner looks after everybody; the Manager looks after the people below.
- **Emergency access.** The Owner can switch on named operational permissions for up to four hours, with a reason. It ends by itself and is in the audit log.
- **Guests are apart.** Guest accounts and staff accounts are separate systems with separate sessions.

## How a right is checked

```mermaid
flowchart LR
    a([Call]) --> b{Signed in on this tab?}
    b -->|No| x[Refused]
    b -->|Yes| c{Taken away from this person?}
    c -->|Yes| x
    c -->|No| d{Role, person or emergency access has it?}
    d -->|No| x
    d -->|Yes| e{Own order, own till, own request?}
    e -->|Rule broken| x
    e -->|Fine| f([Done, and logged when sensitive])
```
