# The filled example: The Saffron Table

`fill_demo` fills an **empty** system with a restaurant that has been working for three weeks, up to today: menu (without photos), tables, staff, stock, recipes, allergens, 390 orders with their bills and payments, tills, expenses, clock-ins, guests and bookings.

```sh
docker compose exec app python manage.py fill_demo
```

It asks for a password, and everybody in the example gets it: `owner`, and the usernames under **Settings, Staff**. They choose their own at the first sign-in. An Owner who was set up before stays as they are. It refuses when there is a menu, a table, an order or a stock item already, and it cannot be taken out again: start real work with a new database.

### Today's sales

The three weeks end with yesterday, unless it is past 22:30. `fill_demo` therefore adds today up to now, and you can do the same on any later day before you show the system:

```sh
docker compose exec app python manage.py fill_demo_today
```

It plays the orders of one working day whose time has come, from noon to the evening: tables and takeaway, paid by UPI, card and cash, one with a discount, one refunded, one cancelled, and some that are still in the kitchen or wait for their bill. Each order has a key made of the day and its place in the plan, so running it again adds nothing twice, only what has happened since. Nothing lies in the future, nothing old is changed, and a day whose cash is counted stays as it is. Orders that this command left running on an earlier day are served and paid first. In a restaurant that is not the example it refuses.

### Allergens

Every ingredient, dish and option in the example has a declaration by the Chef and a review by the Manager. An example that was filled before that gets them with this command, which also adds nothing the second time:

```sh
docker compose exec app python manage.py review_demo_allergens
```

No version is deleted and no warning is taken back. These reviews are as invented as the restaurant, and their source says so. **Nobody has looked at real food**: for a dish you sell, record your own declaration and review it.

## Where it comes from

The older system in this repository has an example restaurant. Somebody else read its data and handed it over as plain lists, without code (see [how it was made](how-it-was-made.md)). The lists are in `server/demo/data`. The days in them count back from today, so the example is never old.

Nothing is written into the tables of the database directly. `server/demo/fill.py` plays the three weeks again, in order and at the time things happened, through the same functions that the screens use. So the bills are numbered, the tills add up, the stock moves and the audit log tells it. `demo/tests/test_fill.py` compares every order, bill, payment, till, expense, clock-in, stock item and booking with the lists.

## What is new in it

Six dishes that the older example does not have, with recipes, stock, allergens and prices, in `server/demo/data/more.json`: Tiramisu, Gajar Ka Halwa, Chocolate Brownie with Ice Cream, Palak Paneer, Prawn Malai Curry and Cold Coffee with Ice Cream, and nine stock items for them. They were never sold in the three weeks.

## Where it is not like the original

The rules here are stricter in places, so a few things cannot be the same:

- Two orders were open at table 4. A new party gets a table of its own here, so the older order (371) sits at table 12.
- On one day nobody had clocked out. Those times end nine hours after they began, written down the next morning.
- Two tills had no count. Theirs is the amount that was expected.
- The orders of the last five days took nothing from stock and gave no points in the original. They do not here either.
- Five entries about waste were not posted in the original, and are drafts here.
- Two guests have one point less, because the share of a refund is rounded over the whole bill.
- Three old orders that were paid in part are bills that are paid later.
- Bookings that came have no order. Old ones that nobody answered end by themselves, as always here.
- The guests are invented, and so are their phone numbers. Nobody in the example ever gets an email. Do not call or write to the numbers: they may belong to somebody.
- `fill_demo` itself loads no photos; none of the older example's photos are reused. Curated, commercially-licensed Wikimedia Commons menu photos can be assigned afterwards with `python manage.py assign_menu_photos` (see [menu-images.md](menu-images.md)), and your own can be uploaded under Menu, Many photos: any number at once, named after the dishes.
- What the older example does not have is empty here too: the shift plan, leave, wages, invoices of suppliers, petty cash, ratings and vouchers.
