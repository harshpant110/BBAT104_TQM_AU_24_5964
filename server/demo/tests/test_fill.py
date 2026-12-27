"""The demo restaurant must be the one of the original: every order, bill, clock-in, till and gram of stock."""

from collections import Counter
from datetime import timedelta
from decimal import Decimal
from io import StringIO

from django.core.management import CommandError, call_command
from django.db.models import F, Sum
from django.test import TestCase
from django.utils import timezone

from books.models import Expense
from demo.fill import dec, fill, load
from guests.models import Customer
from money.models import Bill, Discount, Payment, Refund, Shift, TillCount
from people.audit import AuditEntry
from people.models import Staff
from restaurant.models import Restaurant
from service.models import Booking, Category, Dish, Option, OptionGroup, Order, OrderLine, Station, Table
from staffing.models import Stint
from stock.models import Delivery, DeliveryLine, Entry, Item, Move, Recipe, RecipeLine, Supplier

STATES = {"paid": "closed", "cancelled": "cancelled"}


def total(rows, field):
    return rows.aggregate(sum=Sum(field))["sum"] or 0


def clock(moment):
    return f"{timezone.localtime(moment):%H:%M}"


class FillTest(TestCase):
    maxDiff = None

    @classmethod
    def setUpTestData(cls):
        fill("Saffron-Demo-2026")
        cls.totals, cls.more = load("totals"), load("more")
        cls.last_day = Order.objects.get(pk=387).day

    def day(self, number):
        return self.last_day + timedelta(days=number)

    def test_menu_tables_and_staff(self):
        menu, new = self.totals["menu"], [row["name"] for row in self.more["dishes"]]
        old = Dish.objects.exclude(name__in=new)
        self.assertIn("Tiramisu", new)
        self.assertEqual((Category.objects.count(), old.count(), Dish.objects.count()), (menu["categories"], menu["dishes"], menu["dishes"] + len(new)))
        self.assertEqual((old.filter(food_type="veg").count(), total(old, "price")), (menu["vegetarian_dishes"], menu["sum_of_dish_prices"]))
        self.assertEqual((OptionGroup.objects.count(), Option.objects.count(), Station.objects.count()), (menu["choices"], menu["options"], 3))
        tables = self.totals["tables"]
        self.assertEqual((Table.objects.count(), total(Table.objects.all(), "seats")), (tables["tables"], tables["seats"]))
        self.assertEqual(Staff.objects.exclude(role="owner").count(), self.totals["staff"])
        for person in Staff.objects.all():
            self.assertTrue(person.check_password("Saffron-Demo-2026") and person.must_change_password)

    def test_every_order_is_the_same(self):
        found = {order.id: order for order in Order.objects.select_related("table", "customer").prefetch_related("lines")}
        self.assertEqual(sorted(found), list(range(1, self.totals["orders"]["orders"] + 1)))
        for row in load("orders")["orders"]:
            with self.subTest(order=row["order"]):
                order = found[row["order"]]
                self.assertEqual(
                    Counter((l.name, l.quantity, l.amount) for l in order.lines.all()), Counter((l["dish"], l["quantity"], l["total"]) for l in row["lines"])
                )
                self.assertEqual(order.customer.name if order.customer else None, row.get("guest"))
                self.assertEqual(order.status, STATES.get(row["state"]) or ("open" if row["state"] == "open" or row["kind"] == "takeaway" else "closed"))
                if row["order"] != 371:  # its table was taken twice
                    self.assertEqual(order.table.name if order.table else None, row.get("table"))
                if row["time"] != "now":
                    self.assertEqual((order.day, clock(order.opened_at)), (self.day(row["day"]), row["time"]))
                    states = {one["state"] for one in row["kitchen"]}
                    self.assertTrue({l.status for l in order.lines.all()} <= states | {"new"}, states)
                bill = order.bills.first()
                self.assertEqual(bill is not None, "payments" in row)
                if bill:
                    self.assertEqual((bill.items_total, bill.total), (row["bill"]["dishes"], row["bill"]["total"]))
                    self.assertEqual(bill.discount, row["bill"].get("discount", {}).get("amount", 0))
                    self.assertEqual(
                        [(p.get_method_display().lower(), p.amount, clock(p.at), p.by.username) for p in bill.payments.order_by("id")],
                        [(p["method"].lower(), p["amount"], p["time"], p["taken_by"]) for p in row["payments"]],
                    )

    def test_money(self):
        orders = self.totals["orders"]
        paid = Bill.objects.filter(order__is_paid=True)
        self.assertEqual((paid.count(), total(paid, "total")), (orders["paid"], orders["paid_bills_total"]))
        self.assertEqual((Discount.objects.count(), total(paid, "discount")), (orders["discounted_orders"], orders["discounts_on_paid_bills"]))
        self.assertEqual((total(Payment.objects.all(), "amount"), total(Refund.objects.all(), "amount")), (orders["money_taken"], orders["refunds"]))
        for name, row in orders["payments"].items():
            mine = Payment.objects.filter(method=name.lower())
            self.assertEqual((mine.count(), total(mine, "amount")), (row["payments"], row["amount"]))
        for row in self.totals["per_day"]:
            day = Order.objects.filter(day=self.day(row["day"]))
            if row["day"] < 0:  # the last day also has the three orders that run right now
                self.assertEqual((day.count(), day.filter(kind="takeaway").count()), (row["orders"], row["takeaway"]))
            self.assertEqual(total(Payment.objects.filter(day=self.day(row["day"])), "amount"), row["money_taken"])
        lines = OrderLine.objects.filter(order__is_paid=True).values("name").annotate(n=Sum("quantity")).order_by("-n")
        best = {row["dish"]: row["portions"] for row in self.totals["best_selling_dishes_on_paid_bills"]}
        self.assertEqual({row["name"]: row["n"] for row in lines[: len(best)]}, best)
        # Bills are numbered in the order of their time.
        numbers = [bill.issued_at for bill in Bill.objects.order_by("id")]
        self.assertEqual(numbers, sorted(numbers))

    def test_tills_and_expenses(self):
        rows = {self.day(row["day"]): row for row in load("money")["till_shifts"]}
        self.assertEqual(Shift.objects.count(), self.totals["till"]["shifts"])
        for count in TillCount.objects.select_related("shift"):
            row = rows[count.shift.day]
            self.assertEqual((count.expected, count.is_approved, count.difference), (row["expected_cash"], True, row["difference"] or 0))
        self.assertFalse(Shift.objects.exclude(status="closed").exists())
        self.assertTrue(Restaurant.current().cash_needs_till)
        self.assertIsNone(Restaurant.current().owner_approves_expense)
        expenses = Expense.objects.filter(status="approved")
        self.assertEqual((expenses.count(), total(expenses, "amount")), (self.totals["expenses"]["entries"], self.totals["expenses"]["amount"]))

    def test_stock(self):
        data, stock = load("stock"), self.totals["stock"]
        for row in [*data["items"], *self.more["items"]]:
            item = Item.objects.get(name=row["name"])
            self.assertEqual((item.name, item.on_hand, item.cost), (item.name, dec(row["on_hand"]), dec(row["cost_per_unit"])))
            self.assertEqual(total(item.moves.all(), "amount"), item.on_hand)
        for row in data["items"]:
            sold = -total(Move.objects.filter(item__name=row["name"], kind="sale"), "amount")
            self.assertEqual((row["name"], sold), (row["name"], dec(row["used_by_orders"])))
        old = Item.objects.exclude(name__in=[row["name"] for row in self.more["items"]])
        self.assertEqual(old.aggregate(sum=Sum(F("on_hand") * F("cost")))["sum"], Decimal(stock["stock_value"]))
        self.assertFalse(Item.objects.exclude(low_since=None).exists())
        self.assertEqual(Supplier.objects.count(), stock["suppliers"])
        self.assertEqual(Delivery.objects.count(), stock["deliveries"] + len(self.more["deliveries"]))
        self.assertEqual(DeliveryLine.objects.count(), stock["delivery_lines"] + len(self.more["items"]))
        self.assertEqual(Recipe.objects.count(), stock["recipes"] + len(self.more["recipes"]))
        self.assertEqual(RecipeLine.objects.exclude(recipe__dish__name__in=[row["name"] for row in self.more["dishes"]]).count(), stock["recipe_lines"])
        self.assertEqual((Entry.objects.count(), Entry.objects.filter(status="posted").count()), (stock["waste_entries"], 7))

    def test_allergens(self):
        names = dict(
            zip(
                load("menu")["allergens_known_to_the_restaurant"],
                "gluten milk eggs peanuts nuts soy fish shellfish sesame mustard celery sulphites lupin molluscs".split(),
                strict=True,
            )
        )
        for row in [*load("menu")["dishes"], *self.more["dishes"]]:
            dish = Dish.objects.get(name=row["name"])
            # What is in a recipe counts too, so there can be more than the original said, never less.
            self.assertLessEqual({names[name] for name in row["contains"]}, set(dish.allergens), dish.name)
            self.assertEqual(dish.may_contain, [])

    def test_attendance(self):
        rows, wanted = load("attendance")["times"], self.totals["attendance"]
        self.assertEqual(Stint.objects.count(), wanted["entries"])
        for row in rows:
            stint = Stint.objects.get(person__username=row["username"], day=self.day(row["day"]))
            self.assertEqual(clock(stint.started_at), row["in"])
            if row["out"]:
                self.assertEqual((clock(stint.ended_at), stint.seconds // 60), (row["out"], row["minutes_worked"]))
        self.assertFalse(Stint.objects.filter(ended_at=None).exists())

    def test_guests_and_bookings(self):
        wanted = self.totals["guests"]
        points = {row["name"]: row["points"] for row in load("guests")["guests"]}
        for name in ("Rahul Malhotra", "Diya Mehta"):  # a refund took one point less in the original, which rounded its share by itself
            points[name] -= 1
        self.assertEqual({c.name: c.points for c in Customer.objects.all()}, points)
        states = Counter(Booking.objects.values_list("status", flat=True))
        by_state = wanted["bookings_by_state"]
        self.assertEqual(
            states,
            {
                "completed": by_state["came"],
                "no_show": by_state["did not come"],
                "cancelled": 1,
                "confirmed": by_state["confirmed"],
                "asked": by_state["waiting for an answer"],
            },
        )

    def test_nothing_lies_in_the_future_and_nobody_is_written_to(self):
        now = timezone.now()
        for model, field in ((Order, "opened_at"), (Payment, "at"), (Move, "at"), (Stint, "ended_at"), (AuditEntry, "at"), (Booking, "made_at")):
            self.assertFalse(model.objects.filter(**{f"{field}__gt": now}).exists(), model)
        self.assertFalse(Booking.objects.exclude(mailed_for=F("starts_at"), reminded_for=F("starts_at"), mailed_status=F("status")).exists())
        order = Order.objects.create(
            key="00000000-0000-0000-0000-000000000001", kind="takeaway", waiter=Staff.objects.get(username="waiter"), day=self.last_day
        )
        self.assertEqual(order.id, self.totals["orders"]["orders"] + 1)

    def test_a_system_in_use_is_left_alone(self):
        with self.assertRaisesMessage(CommandError, "The demo goes only into an empty system"):
            call_command("fill_demo", yes=True, password="Saffron-Demo-2026", stdout=StringIO())


class RefusedTest(TestCase):
    def test_a_name_that_is_taken_and_a_weak_password(self):
        with self.assertRaises(CommandError):
            call_command("fill_demo", yes=True, password="1234", stdout=StringIO())
        Staff.objects.create(username="chef", full_name="Someone", role="chef")
        with self.assertRaisesMessage(CommandError, "The username chef is taken"):
            call_command("fill_demo", yes=True, password="Saffron-Demo-2026", stdout=StringIO())
        self.assertFalse(Dish.objects.exists())
