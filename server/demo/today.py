"""One more working day for the filled example: today, up to now.

Every order in the plan has a key made of the day and its place in the plan, so it is written once, however often this runs.
Like demo/fill.py it goes through the same functions as the screens, at the time things happened, and nothing lies in the future.
"""

from datetime import timedelta
from random import Random
from uuid import NAMESPACE_URL, uuid5

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from guests.models import Customer
from money import bills
from money.models import Bill, Payment, Refund, Shift
from money.till import count_till, is_closed, my_shift, open_till, review_count, shift_state
from people.access import Problem
from people.models import Staff
from regulars.records import give_order
from restaurant.models import Restaurant
from service import kitchen, orders
from service.api import ItemIn
from service.models import Booking, Dish, Order, OrderLine, Table
from staffing.models import Stint
from staffing.times import clock_in, clock_out

from .clock import pretending
from .fill import Filling, clock_of_the_app_waits, load

S = OrderLine.Status
OPENS, COMES, ENDS, LEAVES = "11:30", "11:00", "23:30", "23:45"

# When they came, minutes until it was over, guests (0 is takeaway), how it ended.
DONE = [
    ("12:08", 52, 2, "upi"), ("12:21", 61, 4, "cash"), ("12:37", 22, 0, "card"), ("13:02", 58, 3, "upi"), ("13:16", 64, 5, "two ways"),
    ("13:40", 6, 0, "cancelled"), ("14:05", 55, 2, "discount"), ("14:22", 57, 4, "refund"), ("19:03", 50, 2, "upi"), ("19:12", 21, 0, "cash"),
    ("19:20", 58, 4, "card"), ("19:48", 60, 6, "upi"), ("20:06", 20, 0, "upi"), ("20:25", 55, 3, "cash"), ("20:50", 57, 4, "card"), ("21:10", 62, 2, "upi"),
]  # fmt: skip
# Minutes ago, guests, how far it is. These are still running.
RUNNING = [(66, 4, "part paid"), (58, 3, "bill asked for"), (24, 2, "ready"), (14, 4, "cooking"), (9, 0, "accepted"), (3, 2, "new")]

SMALL = [
    {"Paneer Tikka": 1, "Dal Makhani": 1, "Butter Naan": 2, "Sweet Lassi": 2},
    {"Butter Chicken": 1, "Garlic Naan": 2, "Jeera Rice": 1, "Fresh Lime Soda": 2},
    {"Chicken Dum Biryani": 1, "Murgh Tikka": 1, "Masala Chaas": 2},
    {"Kadai Paneer": 1, "Lachha Paratha": 2, "Gulab Jamun": 1, "Masala Chai": 2},
]
LARGE = [
    {"Tandoori Chicken (half)": 1, "Butter Chicken": 1, "Dal Makhani": 1, "Butter Naan": 4, "Jeera Rice": 1, "Gulab Jamun": 2, "Mineral Water (1 L)": 1},
    {"Hara Bhara Kebab": 1, "Paneer Butter Masala": 1, "Malai Kofta": 1, "Garlic Naan": 3, "Veg Dum Biryani": 1, "Mango Lassi": 3},
    {"Amritsari Fish Fry": 1, "Mutton Rogan Josh": 1, "Dal Tadka": 1, "Tandoori Roti": 5, "Steamed Basmati Rice": 1, "Rasmalai": 2},
    {"Chicken Seekh Kebab": 1, "Chicken Tikka Masala": 1, "Kadai Paneer": 1, "Lachha Paratha": 4, "Fresh Lime Soda": 3, "Kesar Pista Kulfi": 2},
]


def key(day, place, what="order"):
    return uuid5(NAMESPACE_URL, f"restroflow demo {day} {place} {what}")


PLACES = [*(f"done {n}" for n in range(len(DONE))), *(f"running {n}" for n in range(len(RUNNING)))]


def is_the_demo():
    """The first orders are those of the example, and its people are there. Orders are never deleted, so this cannot be a real restaurant."""
    people = [row["username"] for row in load("staff")["staff"]]
    if Staff.objects.filter(username__in=people, is_active=True).count() < len(people):
        return False
    wanted = {row["order"]: sorted((line["dish"], line["quantity"]) for line in row["lines"]) for row in load("orders")["orders"][:10]}
    found = {
        order.id: sorted((line.name, line.quantity) for line in order.lines.all()) for order in Order.objects.filter(pk__in=wanted).prefetch_related("lines")
    }
    return found == wanted


def fill_today(say=lambda text: None):
    """Returns how many orders, bills, payments and refunds were written."""
    counted = {"orders": Order, "bills": Bill, "payments": Payment, "refunds": Refund}
    # Whoever runs it a second time at the same moment waits here, and then finds everything written.
    with clock_of_the_app_waits(), pretending() as clock, transaction.atomic():
        before = {name: model.objects.count() for name, model in counted.items()}
        Today(clock, say).run()
        return {name: model.objects.count() - before[name] for name, model in counted.items()}


class Today(Filling):
    def __init__(self, clock, say):
        super().__init__(clock, say)
        self.last_day = self.day = Restaurant.current().day_of(self.now)
        self.staff = {row["username"]: Staff.objects.get(username=row["username"]) for row in load("staff")["staff"]}

    def run(self):
        self.finish_earlier_days()
        if is_closed(self.day):
            return self.say("The cash of today is counted and the day is closed. Nothing was added to it.")
        for name in self.staff:
            self.at_work(name)
        if self.now >= self.at(0, OPENS) and not Shift.objects.filter(Q(day=self.day) | Q(status="open"), cashier=self.staff["cashier"]).exists():
            self.go(0, OPENS)
            open_till(self.as_("cashier"), 300000)
        written = set(Order.objects.filter(day=self.day).values_list("key", flat=True))
        plan = []
        for n, (time, minutes, guests, how) in enumerate(DONE):
            came = self.at(0, time)
            plan.append((came + timedelta(minutes=minutes), came, f"done {n}", guests, how))
        for n, (ago, guests, how) in enumerate(RUNNING):
            plan.append((self.now, self.now - timedelta(minutes=ago), f"running {n}", guests, how))
        # Written in the order they ended, so the bills are numbered in the order of their time.
        for end, came, place, guests, how in sorted(plan):
            if self.at(0, DONE[0][0]) <= came and end <= self.now and key(self.day, place) not in written:
                self.play(end, came, place, guests, how)
        self.clock.at = self.now
        return None

    def at_work(self, name):
        came = self.at(0, COMES)
        if came <= self.now and not Stint.objects.filter(Q(day=self.day) | Q(ended_at=None), person=self.staff[name]).exists():
            self.clock.at = came
            clock_in(self.as_(name))

    # ------------------------------------------------------------ one order

    def play(self, end, came, place, guests, how):
        luck = Random(f"{self.day} {place}")  # another day has other dishes, the same day always the same
        table = self.table_for(guests, came, end) if guests else None
        if guests and not table:
            return self.say(f"No table is free for {guests} guests at {timezone.localtime(came):%H:%M}. That order is left out.")
        items = self.dishes(luck.choice(LARGE if guests > 2 else SMALL))
        if not items:
            return self.say("None of the dishes for an order is on the menu now. It is left out.")
        self.clock.at = came
        taker = self.as_("waiter" if guests else "cashier")
        order = orders.open_order(taker, key=key(self.day, place), kind="dine_in" if guests else "takeaway", table_id=table and table.id, guests=guests or None)
        if how in ("upi", "part paid"):  # some of them are known here, and get their points
            known = Customer.objects.filter(phone__in=[row["phone"] for row in load("guests")["guests"]], is_active=True, erased_at=None).order_by("id")
            if known:
                give_order(order.id, luck.choice(known).id)
        orders.send_to_kitchen(taker, order.id, key=key(self.day, place, "ticket"), items=items)
        if how == "cancelled":
            self.clock.at = end
            orders.cancel_order(self.as_("manager"), order.id, "Guest changed their mind")
        elif how != "new":
            self.cook_and_serve(order, taker, came, how)
            self.clock.at = end
            if how == "bill asked for":
                orders.ask_for_bill(taker, order.id)
            elif how not in ("ready", "cooking", "accepted"):
                self.settle(order, place, how)
        return None

    def table_for(self, guests, came, end):
        """The smallest one that nobody sat at, and nobody booked, at that time."""
        free = Table.objects.filter(is_active=True, is_hidden=False, hold="", seats__gte=guests).filter(Q(waiter=None) | Q(waiter=self.staff["waiter"]))
        taken = Order.objects.filter(Q(status="open") | Q(opened_at__lt=end, closed_at__gt=came), table__isnull=False)
        booked = Booking.objects.filter(
            status__in=["asked", "confirmed", "seated"], table__isnull=False, starts_at__gt=came - timedelta(minutes=90), starts_at__lt=end + timedelta(hours=1)
        )
        return free.exclude(id__in=taken.values("table")).exclude(id__in=booked.values("table")).order_by("seats", "id").first()

    def dishes(self, basket):
        items = []
        for dish in Dish.objects.filter(name__in=basket, is_active=True, is_available=True, is_meal=False, per_kilo=False).order_by("id"):
            options = [option.id for group in dish.groups for option in list(group.options.all())[: group.pick_min]]
            items.append(ItemIn(dish_id=dish.id, quantity=basket[dish.name], options=options))
        return items

    def cook_and_serve(self, order, taker, came, how):
        for minutes, state in ((1, S.ACCEPTED), (2, S.COOKING), (17, S.READY)):
            self.clock.at = came + timedelta(minutes=minutes)
            kitchen.move_lines(list(order.lines.select_related("order")), state)
            if how == state:
                return
        self.clock.at = came + timedelta(minutes=19)
        orders.serve(taker, order.id)

    def settle(self, order, place, how):
        cashier = self.as_("cashier")
        bill = bills.start_bill(order.id, cashier.user)
        if how == "discount" and bills.own_percent(cashier.user) >= 10:
            bills.give_discount(cashier, bill.id, line_id=None, percent=10, amount=None, reason="Regular guest")
        bill = bills.issue(cashier, bill.id, bills.work_out_draft(bill)[1].total)
        half = bill.total // 200 * 100  # whole rupees
        till = my_shift(cashier.user)
        cash = "cash" if till and till.status == Shift.Status.OPEN else "card"  # somebody counted the till already
        for method, amount in {
            "cash": [(cash, bill.total)], "card": [("card", bill.total)], "part paid": [("upi", half)], "two ways": [(cash, half), ("upi", bill.total - half)],
        }.get(how, [("upi", bill.total)]):  # fmt: skip
            bills.pay(
                cashier,
                bill.id,
                key=key(self.day, place, method),
                method=method,
                amount=amount,
                tendered=-(-amount // 50000) * 50000 if method == "cash" else None,
            )
        if how == "refund":
            self.clock.at += timedelta(minutes=2)
            amount = order.lines.order_by("unit_price").first().unit_price
            bills.refund(
                self.as_("manager"), bill.id, key=key(self.day, place, "refund"), method="upi", amount=amount, lowers_bill=True, reason="One dish came cold"
            )

    # ------------------------------------------------------------ what was left running on an earlier day

    def finish_earlier_days(self):
        """Only what this file began: otherwise its guests would sit at their tables for ever, and soon none is free."""
        for order in Order.objects.filter(status="open", day__lt=self.day).order_by("day", "id"):
            if order.key in {key(order.day, place) for place in PLACES}:
                self.on(order.day, order, lambda order=order: self.finish(order))
        cashier = self.staff["cashier"]
        for shift in Shift.objects.filter(cashier=cashier, status="open", day__lt=self.day):
            if shift.opened_at == self.moment(shift.day, OPENS):
                self.on(shift.day, shift, self.close_till)
        for stint in Stint.objects.filter(person__in=self.staff.values(), ended_at=None, day__lt=self.day).select_related("person"):
            if stint.started_at == self.moment(stint.day, COMES):
                self.on(stint.day, stint, lambda stint=stint: clock_out(self.as_(stint.person.username)), LEAVES)

    def moment(self, day, time):
        return self.at((day - self.day).days, time)

    def on(self, day, what, work, time=ENDS):
        """In the evening of that day. What a person changed meanwhile, or a day whose cash is counted, stays as it is."""
        self.clock.at = self.moment(day, time)
        if isinstance(what, Order):  # one that began late that night
            self.clock.at = min(self.now, max(self.clock.at, what.opened_at + timedelta(minutes=70)))
        try:
            with transaction.atomic():
                if is_closed(day):
                    raise Problem(409, "day_closed", "That day is already closed.")
                work()
        except Problem as problem:
            self.say(f"{what} of {day:%d %b} stays as it is: {problem}")

    def finish(self, order):
        cashier = self.as_("cashier")
        kitchen.move_lines(list(order.lines.select_related("order")), S.READY)
        orders.serve(self.as_("manager"), order.id)
        bill = bills.start_bill(order.id, cashier.user)
        if bill.status == Bill.Status.DRAFT:
            bill = bills.issue(cashier, bill.id, bills.work_out_draft(bill)[1].total)
        bills.pay(cashier, bill.id, key=key(order.day, order.id, "the rest"), method="upi", amount=bills.money_on(bill).due)

    def close_till(self):
        cashier = self.as_("cashier")
        shift = count_till(cashier, shift_state(my_shift(cashier.user))["expected_cash"], "")
        review_count(self.as_("manager"), shift.counts.latest("id").id, True, "")
