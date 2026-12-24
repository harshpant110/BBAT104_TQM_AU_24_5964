"""Fills an empty system with The Saffron Table: its menu, stock, staff, guests, and three weeks of work.

Everything goes through the same rules as on the screens, at the time it happened, so bills, tills, stock, points and the audit log agree.
The data is in the folder `data`; what it means and where it is not like the original stands in docs/demo.md.
"""

import json
from contextlib import contextmanager
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from django.db import connection, transaction
from django.test import RequestFactory
from django.utils import timezone

from books.models import Category as ExpenseCategory
from books.spending import write_expense
from guests.kiosk import new_code
from guests.management.commands.housekeeping import ROWS
from money import bills
from money.approvals import decide
from money.till import count_till, open_till, review_count
from people.audit import record
from people.models import Staff
from people.permissions import Role
from regulars.records import give_order, save_customer
from restaurant.models import Restaurant
from service import bookings, kitchen, orders
from service.api import ItemIn
from service.models import ALLERGENS, Booking, Category, Dish, FoodType, Layout, Option, OptionGroup, Order, OrderLine, Station, Table
from staffing.models import Stint
from staffing.times import clock_in, clock_out
from stock import allergens, buying, entries
from stock.ledger import Book
from stock.ledger import Kind as MoveKind
from stock.models import Confirmation, Entry, Item, Statement, Supplier
from stock.recipes import save_recipe

from .clock import pretending

S = OrderLine.Status
DATA = Path(__file__).parent / "data"
SPICE = {"none": 0, "mild": 1, "medium": 2, "hot": 3}
UNITS = {"kg": "kg", "litre": "l", "gram": "g", "piece": "piece"}
METHODS = {"cash": "cash", "UPI": "upi", "card": "card"}
WHY = {"trimmings": Entry.Why.TRIMMINGS, "stored too warm": Entry.Why.TEMPERATURE}
CAME, NO_SHOW, CANCELLED, WAITING = "came", "did not come", "cancelled", "waiting for an answer"
LAST_EVENT = "22:30"  # of the last day in the data
STOCK_UNTIL = -5  # the original took nothing from stock for the orders after this day
# Two orders were open at table 4 in the original. Here a table has one, so the older one sits on the terrace.
OTHER_TABLE = {371: "12"}
RUNNING = {388: 11, 389: 2, 390: 19}  # minutes ago


def load(name):
    return json.loads((DATA / f"{name}.json").read_text())


def dec(value):
    return Decimal(str(value))


@contextmanager
def clock_of_the_app_waits():
    """The housekeeping goes by the real time. It must not find a booking of three weeks ago while that evening is still being written."""
    with connection.cursor() as cursor:
        for number in range(len(ROWS)):
            cursor.execute("SELECT pg_advisory_lock(8420174, %s)", [number])
        try:
            yield
        finally:
            for number in range(len(ROWS)):
                cursor.execute("SELECT pg_advisory_unlock(8420174, %s)", [number])


def fill(password, owner_name="owner", say=lambda text: None):
    with clock_of_the_app_waits(), pretending() as clock, transaction.atomic():
        Filling(clock, say).run(password, owner_name)


class Filling:
    def __init__(self, clock, say):
        self.clock, self.say, self.now = clock, say, clock.at
        local = timezone.localtime(self.now)
        # The last day of the data is today once that day would be over, and yesterday before that: nothing lies in the future.
        self.last_day = local.date() - timedelta(days=0 if f"{local:%H:%M}" > LAST_EVENT else 1)
        self.more = load("more")

    def run(self, password, owner_name):
        self.go(-40, "10:00")
        self.restaurant()
        self.people(password, owner_name)
        self.tables()
        self.menu()
        events = [*self.stock(), *self.guests(), *self.attendance(), *self.money(), *self.orders()]
        day = None
        for at, _, event, row in sorted(events, key=lambda e: e[:2]):
            if day != at.date():
                day = at.date()
                self.say(f"{day:%d %b %Y}")
            self.clock.at = at
            event(row)
        # Nobody writes to these invented guests, neither now nor when a mail server is set later.
        for booking in Booking.objects.all():
            booking.mailed_for = booking.reminded_for = booking.starts_at
            booking.mailed_status = booking.status
            booking.save(update_fields=["mailed_for", "mailed_status", "reminded_for"])
        with connection.cursor() as cursor:
            cursor.execute("SELECT setval(pg_get_serial_sequence('service_order', 'id'), max(id)) FROM service_order")

    # ------------------------------------------------------------ time and people

    def at(self, day, time):
        """A moment of the data. `time` is what the clock on the wall said."""
        hour, minute = map(int, time.split(":"))
        return timezone.make_aware(datetime.combine(self.last_day + timedelta(days=day), datetime.min.time().replace(hour=hour, minute=minute)))

    def go(self, day, time):
        self.clock.at = self.at(day, time)

    def as_(self, username):
        """What the rules get to see when this person taps a button."""
        request = RequestFactory().get("/")
        request.user = self.staff[username]
        return request

    def event(self, day, time, rank, function, row):
        """`rank` decides what comes first in the same minute."""
        return self.at(day, time), rank, function, row

    # ------------------------------------------------------------ the restaurant

    def restaurant(self):
        data = load("restaurant")
        settings, words = data["settings"], data["website_texts"]
        restaurant = Restaurant.current() or Restaurant()
        fields = {
            "name": data["name"], "legal_name": data["gst"]["legal_name"], "tagline": words["short_line"], "story": words["about"],
            "booking_note": words["booking_note"], "takeaway_note": words["takeaway_note"],
            "opening_hours": [[[period["from"], period["to"]] for period in periods] for periods in data["opening_hours"].values()],
            "gst_status": "none", "gst_rate": data["gst"]["rate_noted_on_every_dish_percent"], "hsn": data["gst"]["default_service_code"],
            "round_to_rupee": False, "points_per": settings["guest_points"]["rupees_spent_per_point"] * 100,
            "point_worth": settings["guest_points"]["value_of_one_point"], "most_discount_percent": settings["largest_discount_staff_may_give_percent"],
            "discount_needs_reason": settings["discount_needs_a_reason"], "cash_needs_till": settings["cash_needs_an_open_till"],
            "online_takeaway": settings["website_takeaway_on"], "takeaway_waits": settings["website_orders_need_staff_to_accept"],
            "smallest_takeaway": settings["smallest_takeaway_order"], "online_bookings": settings["website_booking_on"],
            "bookings_wait": settings["bookings_need_staff_to_accept"], "booking_emails": settings["booking_emails_on"],
            "booking_reminders": settings["booking_reminder_on"], "reminder_hours": settings["booking_reminder_hours_before"],
            "table_ordering": settings["staff_open_a_table_before_guests_order_from_their_phone"], "friends_on": settings["recommend_a_friend_on"],
            "kiosk_ways": "both", "kiosk_code": restaurant.kiosk_code or new_code(),
            "allergens": list(ALLERGENS), "allergen_source": "The 14 allergens of the demo restaurant",
        }  # fmt: skip
        for field, value in fields.items():
            setattr(restaurant, field, value)
        restaurant.save()
        named = load("menu")["allergens_known_to_the_restaurant"]
        codes = ["gluten", "milk", "eggs", "peanuts", "nuts", "soy", "fish", "shellfish", "sesame", "mustard", "celery", "sulphites", "lupin", "molluscs"]
        self.code_of = dict(zip(named, codes, strict=True))

    def people(self, password, owner_name):
        self.staff = {}
        owner = Staff.objects.filter(role=Role.OWNER).first()
        if not owner:
            owner = Staff(username=owner_name, full_name="Owner", role=Role.OWNER, must_change_password=True)
            owner.set_password(password)
            owner.save()
        self.staff["owner"] = owner
        limit = load("restaurant")["settings"]["largest_discount_staff_may_give_percent"]
        for row in load("staff")["staff"]:
            role = {"Kitchen staff": Role.KITCHEN}.get(row["role"]) or Role[row["role"].upper()]
            person = Staff(
                username=row["username"], full_name=row["name"], role=role, email=row["email"],
                must_change_password=row["must_choose_own_password_at_first_sign_in"],
                discount_percent_limit=limit if role in (Role.MANAGER, Role.CASHIER) else 0,
            )  # fmt: skip
            person.set_password(password)
            person.save()
            self.staff[person.username] = person

    def tables(self):
        data = load("tables")
        self.table = {}
        places = {room["name"]: {} for room in data["rooms"]}
        for row in data["tables"]:
            waiter = self.staff.get(row["usual_waiter"])
            table = Table.objects.create(name=row["number"], section=row["room"], seats=row["seats"], waiter=waiter)
            self.table[row["number"]] = table
            places[row["room"]][str(table.id)] = place_on_plan(row)
        for room, its_places in places.items():
            Layout.objects.create(section=room, name="As it is", is_current=True, places=its_places)

    # ------------------------------------------------------------ the menu

    def menu(self):
        data = load("menu")
        category = {
            row["name"]: Category.objects.create(name=row["name"], position=row["position"], for_guests=row["on_website"]) for row in data["categories"]
        }
        station = {name: Station.objects.create(name=name, position=n) for n, name in enumerate(data["stations"], 1)}
        group, self.option = {}, {}
        for n, row in enumerate(data["choices"], 1):
            group[row["name"]] = OptionGroup.objects.create(name=row["name"], pick_min=row["at_least"], pick_max=row["at_most"], position=n)
            for m, option in enumerate(row["options"], 1):
                made = Option.objects.create(group=group[row["name"]], name=option["name"], price=option["extra_price"], position=m)
                self.option[made.name] = made
        self.dish, self.said = {}, []
        for n, row in enumerate([*data["dishes"], *self.more["dishes"]], 1):
            diet = row.get("diet") or (FoodType.VEG if row["vegetarian"] else FoodType.NON_VEG)
            dish = Dish.objects.create(
                category=category[row["category"]], name=row["name"], description=row["description"], price=row["price"], food_type=diet,
                spice=SPICE[row["spice"]], prep_minutes=row["minutes_to_prepare"], station=station[row["station"]], is_available=row["available"], position=n,
            )  # fmt: skip
            dish.shared_groups.set(group[name] for name in row["choices"])
            self.dish[dish.name] = dish
            self.said.append(("dish", dish, row["contains"]))
        self.said += [("option", self.option[option["name"]], option["contains"]) for row in data["choices"] for option in row["options"]]

    # ------------------------------------------------------------ stock

    def stock(self):
        data, manager = load("stock"), self.staff["manager"]
        self.go(data["opening_stock_day"], data["opening_stock_time"])
        self.supplier = {
            row["name"]: Supplier.objects.create(name=row["name"], contact=row["contact"], notes=f"Sells {row['sells']}") for row in data["suppliers"]
        }
        self.item, rows = {}, [*data["items"], *self.more["items"]]
        for row in rows:
            self.item[row["name"]] = Item.objects.create(
                name=row["name"], group=row["group"], unit=UNITS[row["unit"]], supplier=self.supplier[row["supplier"]],
                lowest=dec(row["order_again_at"]), fill_to=dec(row["fill_up_to"]),
            )  # fmt: skip
            self.said.append(("item", self.item[row["name"]], row["contains"]))
        book = Book([item.id for item in self.item.values()], manager)
        for row in rows:
            if row["opening_stock"]:
                book.put(self.item[row["name"]].id, MoveKind.OPENING, dec(row["opening_stock"]), cost=Decimal(row["cost_per_unit"]), why="Opening stock")
        book.save()
        for row in [*data["recipes"], *self.more["recipes"]]:
            uses = [(self.item[use["item"]].id, dec(use["quantity"]), UNITS[use["unit"]]) for use in row["uses"]]
            save_recipe("dish", self.dish[row["dish"]].id, "recipe", uses)
        self.allergens()
        return [
            *(self.event(row["day"], row["time"], 3, self.delivery, row) for row in [*data["deliveries"], *self.more["deliveries"]]),
            *(self.event(row["day"], row["time"], 7, self.waste, row) for row in data["waste"]),
        ]

    def allergens(self):
        """What the original confirmed. Where it says nothing, nothing is said here either: that is not "free of"."""
        allergens.lock()
        known, manager = allergens.Known(), self.staff["manager"]
        for kind, thing, contains in self.said:
            if contains:
                basis = known.basis(kind, thing.id)
                statement = Statement.objects.create(
                    **{kind: thing}, name=thing.name, says={self.code_of[name]: "contains" for name in contains}, source="check", basis=basis, by=manager
                )
                Confirmation.objects.create(statement=statement, basis=basis, by=manager)
        allergens.refresh()

    def delivery(self, row):
        lines = [buying.Line(self.item[line["item"]].id, dec(line["quantity"]), UNITS[line["unit"]], line["cost_per_unit"]) for line in row["lines"]]
        supplier, day = self.supplier[row["supplier"]], self.last_day + timedelta(days=row["day"])
        buying.receive(self.as_(row["received_by"]), uuid4(), purchase_id=None, supplier_id=supplier.id, day=day, note="", lines=lines)

    def waste(self, row):
        request, entry = self.as_(row["recorded_by"]), Entry(key=uuid4(), kind=Entry.Kind.WASTE)
        line = entries.Line(self.item[row["item"]].id, dec(row["quantity"]), UNITS[row["unit"]])
        entry = entries.write(request, entry, {"why": WHY[row["reason"]], "note": row["note"]}, [line])
        if row["taken_from_stock"]:  # the others stay drafts, which take nothing
            entries.post(request, entry.id)

    # ------------------------------------------------------------ guests and bookings

    def guests(self):
        data, self.guest = load("guests"), {}
        for row in data["guests"]:
            self.go(row["first_seen_day"], "12:00")
            about = {"name": row["name"], "phone": row["phone"], "email": row["email"], "no_adverts": row["no_advertising"]}
            self.guest[row["name"]] = save_customer(self.as_("manager"), None, about)
        return [self.event(row["made"]["day"], row["made"]["time"], 1, self.book, row) for row in data["bookings"]] + [
            self.event(row["day"], row["time"], 2, self.visit, row) for row in data["bookings"] if row["state"] in (CAME, NO_SHOW, CANCELLED)
        ]

    def book(self, row):
        # Straight into the table: some of these are nearer to each other than the rules allow today.
        by_staff = row["made_through"] == "staff"
        booking = Booking.objects.create(
            key=uuid4(), status="asked" if row["state"] == WAITING else "confirmed", table=self.table[row["table"]], starts_at=self.at(row["day"], row["time"]),
            guests=row["people"], name=row["name"], phone=row["phone"], email=row["email"], note=row["wish"], customer=self.guest[row["name"]],
            made_by=self.staff["manager"] if by_staff else None,
        )  # fmt: skip
        if by_staff:
            record(self.as_("manager"), "booking_made", subject=booking, at=bookings.moment(booking.starts_at), guests=booking.guests)
        row["id"] = booking.id

    def visit(self, row):
        if row["state"] == CAME:  # the original does not say which order was theirs
            Booking.objects.filter(pk=row["id"]).update(status=Booking.Status.SEATED)
        else:
            bookings.close_booking(self.as_("manager"), row["id"], Booking.Status.NO_SHOW if row["state"] == NO_SHOW else Booking.Status.CANCELLED)

    # ------------------------------------------------------------ working times

    def attendance(self):
        found = []
        for row in load("attendance")["times"]:
            found.append(self.event(row["day"], row["in"], 0, self.come, row))
            if row["out"]:
                found.append(self.event(row["day"], row["out"], 9, self.leave, row))
        return found

    def come(self, row):
        request, open_since = self.as_(row["username"]), Stint.objects.filter(person__username=row["username"], ended_at=None).first()
        if open_since:  # they forgot it the day before, and the clock asks them when they left: nine hours after they came, as on the other days
            clock_out(request, ended_at=open_since.started_at + timedelta(hours=9))
        clock_in(request)

    def leave(self, row):
        Stint.objects.filter(person__username=row["username"], ended_at=None).update(paused=row["break_minutes"] * 60)
        clock_out(self.as_(row["username"]))

    # ------------------------------------------------------------ tills and expenses

    def money(self):
        data, found = load("money"), []
        self.till_days = {row["day"] for row in data["till_shifts"]}
        for row in data["till_shifts"]:
            found.append(self.event(row["day"], row["opened"], 1, self.open_till, row))
            found.append(self.event(row["day"], row["closed"], 8, self.count_till, row))
            found.append(self.event(row["day"], row["approved_at"] or row["closed"], 9, self.approve_till, row))
        found += [self.event(row["recorded"]["day"], row["recorded"]["time"], 4, self.expense, row) for row in data["expenses"]]
        return found

    def open_till(self, row):
        row["shift"] = open_till(self.as_(row["cashier"]), row["opening_cash"])

    def count_till(self, row):
        counted = row["expected_cash"] if row["counted_cash"] is None else row["counted_cash"]  # here every till is counted
        count_till(self.as_(row["cashier"]), counted, row["note"] or "")

    def approve_till(self, row):
        review_count(self.as_(row["approved_by"]), row["shift"].counts.get().id, True, row["approval_note"] or "")

    def expense(self, row):
        category, _ = ExpenseCategory.objects.get_or_create(name=row["category"])
        with settings(owner_approves_expense=0 if row["approved_by"] == "owner" else None):
            expense = write_expense(
                self.as_(row["recorded_by"]), key=uuid4(), day=self.last_day + timedelta(days=row["day"]), category_id=category.id, amount=row["amount"],
                paid_from="bank", payee="", receipt="", note=row["what_for"],
            )  # fmt: skip
        if expense.approval_id:
            decide(self.as_("owner"), expense.approval_id, True, "")

    # ------------------------------------------------------------ orders

    def orders(self):
        found = []
        for row in load("orders")["orders"]:
            if row["time"] == "now":
                found.append((self.now - timedelta(minutes=RUNNING[row["order"]]), 6, self.order, row))
                continue
            # The whole order is written when it ends, so bills are numbered in the order of their time. The clock goes back for what came before.
            end = row["cancelled"]["time"] if row["state"] == "cancelled" else row["payments"][0]["time"] if "payments" in row else row["time"]
            found.append(self.event(row["day"], end, 6, self.order, row))
            found += [self.event(refund["day"], refund["time"], 7, self.refund, {**refund, "order": row["order"]}) for refund in row.get("refunds", ())]
            if row["state"] == "part paid" or "bill_asked_for_at" in row:
                late = row.get("bill_asked_for_at") or row["payments"][0]["time"]
                found.append(self.event(row["day"], late, 7, self.unfinished, row))
        return found

    def order(self, row):
        end, taker = self.clock.at, self.as_(row["taken_by"])
        running = row["time"] == "now"
        if not running:
            self.go(row["day"], row["time"])
        with connection.cursor() as cursor:  # the same numbers as in the original
            cursor.execute("SELECT setval(pg_get_serial_sequence('service_order', 'id'), %s, false)", [row["order"]])
        table = self.table[OTHER_TABLE.get(row["order"], row["table"])] if row["kind"] == "table" else None
        order = orders.open_order(taker, key=uuid4(), kind="dine_in" if table else "takeaway", table_id=table and table.id, guests=row.get("guests"))
        if "guest" in row:
            give_order(order.id, self.guest[row["guest"]].id)
        items = [
            ItemIn(
                dish_id=self.dish[line["dish"]].id, quantity=line["quantity"], options=[self.option[choice["name"]].id for choice in line.get("choices", ())]
            )
            for line in row["lines"]
        ]
        orders.send_to_kitchen(taker, order.id, key=uuid4(), items=items)
        self.cook(order, row, taker, running)
        self.clock.at = end
        if row["state"] == "cancelled":
            orders.cancel_order(self.as_(row["cancelled"]["by"]), order.id, row["cancelled"]["reason"])
        elif "payments" in row:
            self.pay(order, row)

    def cook(self, order, row, taker, running):
        """The kitchen's screen, ticket by ticket."""
        times = {one["station"]: one for one in row["kitchen"]}
        for ticket in order.tickets.select_related("station"):
            one = times.get(ticket.station.name) or row["kitchen"][0]
            if one["state"] in ("cancelled", "waiting"):
                continue
            lines = list(ticket.lines.select_related("order"))
            for state, key in ((S.COOKING, "started"), (S.READY, "ready")):
                if one["state"] == "cooking" and state == S.READY:
                    break
                if not running:
                    self.go(row["day"], one[key])
                kitchen.move_lines(lines, state)
            if one["state"] == "served":
                self.go(row["day"], one["served"])
                orders.serve(taker, order.id, [line.id for line in lines])

    def pay(self, order, row):
        cashier = self.as_(row["payments"][0]["taken_by"])
        bill = bills.start_bill(order.id, cashier.user)
        if discount := row["bill"].get("discount"):
            bills.give_discount(cashier, bill.id, line_id=None, percent=dec(discount["percent"]), amount=None, reason=discount["reason"])
        bills.issue(cashier, bill.id, row["bill"]["total"])
        # On one day of the original cash was taken without a till, and the orders of the last days gave no points.
        changed = {"cash_needs_till": row["day"] in self.till_days, "points_per": Restaurant.current().points_per if "points" in row else None}
        with settings(**changed), stock_stays(row["day"] > STOCK_UNTIL):
            for payment in row["payments"]:
                bills.pay(cashier, bill.id, key=uuid4(), method=METHODS[payment["method"]], amount=payment["amount"], tendered=payment.get("given"))

    def unfinished(self, row):
        """Part paid, or still at the table with the bill asked for."""
        if "bill_asked_for_at" in row:
            orders.ask_for_bill(self.as_(row["taken_by"]), row["order"])
        elif row["kind"] == "table":  # their table is free again, so they left and owe the rest
            bill = Order.objects.get(pk=row["order"]).bills.get()
            bills.pay_later(self.as_("cashier"), bill.id)

    def refund(self, row):
        bill = Order.objects.get(pk=row["order"]).bills.get()
        bills.refund(
            self.as_(row["by"]), bill.id, key=uuid4(), method=METHODS[row["method"]], amount=row["amount"], lowers_bill=True, reason=row["reason"]
        )


@contextmanager
def settings(**changed):
    """Other rules for a moment, where the original did something that ours would refuse or do differently."""
    before = {field: getattr(Restaurant.current(), field) for field in changed}
    Restaurant.objects.update(**changed)
    yield
    Restaurant.objects.update(**before)


@contextmanager
def stock_stays(yes):
    """For the last days of the original, whose orders took nothing from stock."""
    sell = bills.sell
    if yes:
        bills.sell = lambda order, by=None: None
    try:
        yield
    finally:
        bills.sell = sell


def place_on_plan(row):
    """The original plan is 760 steps wide, ours 100."""
    return {
        "x": round(row["left"] / 7.6, 2), "y": round(row["top"] / 7.6, 2), "width": round(row["width"] / 7.6, 2), "height": round(row["height"] / 7.6, 2),
        "turn": 0, "shape": "long" if row["shape"] == "rectangle" else "square", "colour": "",
    }  # fmt: skip
