"""Ordering from a phone at the table (CUS-011 to CUS-014, CUS-026 to CUS-035)."""

from datetime import timedelta
from unittest import mock

from django.test import Client
from django.utils import timezone

from guests.models import Seat, TableVisit
from guests.orders import screen_key
from people import limits
from people.models import AuditEntry
from service.models import Order, OrderLine, Table, Ticket

from .base import GuestTestCase, key


class JoinTests(GuestTestCase):
    def visit(self, table=None):
        return self.ok(self.waiter, "get", f"tables/{(table or self.t1).id}/guests")

    def test_only_staff_open_a_table(self):
        page = f"site/tables/{self.t1.code}"
        self.assertEqual(self.ok(self.guest, "get", page)["state"], "closed")
        self.assertEqual(self.join().json()["code"], "table_closed")
        self.open()  # an order alone does not open the table for phones
        self.assertEqual((self.ok(self.guest, "get", page)["state"], self.join().json()["code"]), ("closed", "table_closed"))
        self.no("table_closed", self.waiter, "get", f"tables/{self.t1.id}/guests")
        self.no("not_allowed", self.chef, "post", f"tables/{self.t1.id}/guests/open")
        code = self.let_guests_in()
        self.assertEqual(self.ok(self.guest, "get", page)["state"], "open")
        self.assertEqual(self.join(code=code).status_code, 200)
        self.rules(table_ordering=False)
        self.assertEqual(self.ok(Client(), "get", page)["state"], "off")
        self.assertEqual(self.join(client=Client()).json()["code"], "no_table_ordering")
        self.no("no_table_ordering", self.waiter, "post", f"tables/{self.t1.id}/guests/open")

    def test_an_order_counts_as_online_when_its_first_dishes_come_from_a_phone(self):
        online = lambda: [(row["is_online"], row["guest_name"]) for row in self.ok(self.manager, "get", "orders?of=online")["orders"]]
        order = self.at_table()
        self.assertEqual(online(), [])
        self.assertEqual(self.more(order, (self.dal, 1)).status_code, 200)
        self.assertEqual(online(), [(True, "Asha")])
        self.assertEqual(self.ok(self.manager, "get", "orders?of=staff")["orders"], [])
        typed = self.open(self.manager, self.t2)
        self.send(typed, (self.dal, 1), client=self.manager)
        self.assertEqual(len(online()), 1)

    def test_the_first_phone_needs_only_the_printed_code(self):
        self.open()
        self.let_guests_in()
        self.assertFalse(self.ok(self.guest, "get", f"site/tables/{self.t1.code}")["needs_code"])
        self.assertEqual(self.join().status_code, 200)
        self.assertEqual(Seat.objects.get().way, "first")
        self.assertEqual(self.join(client=Client()).json()["code"], "needs_code")

    def test_the_second_phone_needs_the_code(self):
        order, friend = self.at_table(), Client()
        self.assertTrue(self.ok(friend, "get", f"site/tables/{self.t1.code}")["needs_code"])
        self.assertEqual(self.join(client=friend).json()["code"], "needs_code")
        self.assertEqual(self.join(client=friend, code="AAAAAA").json()["code"], "wrong_code")
        code = self.visit()["code"]
        self.assertEqual(self.join(client=friend, code=f" {code[:3]} {code[3:].lower()} ").status_code, 200)
        # Everybody at the table shares one order, and reads the same code to pass on.
        self.assertEqual(self.ok(friend, "get", f"site/orders/{order['id']}")["join_code"], code)

    def test_opening_a_free_table_seats_the_guests(self):
        self.let_guests_in()
        table = self.ok(self.waiter, "get", "tables")["tables"][0]
        self.assertEqual((table["state"], table["guests"]["locked"]), ("busy", False))
        self.ok(self.waiter, "post", f"tables/{self.t1.id}/guests/close")
        table = self.ok(self.waiter, "get", "tables")["tables"][0]
        self.assertEqual((table["state"], table["guests"]), ("free", None))
        self.no("table_closed", self.waiter, "post", f"tables/{self.t1.id}/guests/close")

    def test_a_closed_table_takes_no_more_from_phones(self):
        order = self.at_table()
        self.assertEqual(self.more(order, (self.dal, 1)).status_code, 200)
        self.ok(self.waiter, "post", f"tables/{self.t1.id}/guests/close")
        self.assertEqual(self.more(order, (self.dal, 1)).json()["code"], "table_closed")
        self.assertFalse(self.ok(self.guest, "get", f"site/orders/{order['id']}")["can"]["order"])
        self.assertEqual(self.ok(self.waiter, "get", "tables")["tables"][0]["state"], "busy")  # the dishes are still to pay

    def test_a_visit_ends_after_four_hours(self):
        order = self.at_table()
        TableVisit.objects.update(open_until=timezone.now() - timedelta(minutes=1))
        self.assertEqual(self.more(order, (self.dal, 1)).json()["code"], "table_closed")
        self.assertIsNone(self.ok(self.waiter, "get", "tables")["tables"][0]["guests"])

    def test_a_staff_screen_lets_phones_in_for_a_moment(self):
        order = Order.objects.get(pk=self.at_table()["id"])
        self.assertEqual(self.join(client=Client(), key=screen_key(order)).status_code, 200)
        self.assertEqual(self.join(client=Client(), key=screen_key(order, 1)).status_code, 200)
        self.assertEqual(self.join(client=Client(), key=screen_key(order, 3)).json()["code"], "needs_code")
        self.join(self.t3, code=self.let_guests_in(self.t3))
        other = Order.objects.get(table=self.t3)
        self.assertEqual(self.join(client=Client(), key=screen_key(other)).json()["code"], "needs_code")

    def test_guessing_the_code_ends_soon(self):
        order = self.at_table()
        guesser = Client()
        for _ in range(8):
            self.assertEqual(self.join(client=guesser, code="AAAAAA").status_code, 400)
        self.assertEqual(self.join(client=guesser, code="AAAAAA").status_code, 429)
        # Many phones guessing together lock the code for everybody new. A new code helps.
        TableVisit.objects.update(wrong_tries=60)
        self.assertTrue(self.ok(self.waiter, "get", "tables")["tables"][0]["guests"]["locked"])
        self.assertEqual(self.join(client=Client(), code=self.visit()["code"]).json()["code"], "code_locked")
        fresh = self.let_guests_in()
        self.no("not_found", self.guest, "get", f"site/orders/{order['id']}")  # the first phone is out as well
        self.assertEqual(self.join(client=Client(), code=fresh).status_code, 200)

    def test_a_new_printed_code_ends_the_old_one(self):
        old = self.t1.code
        self.no("not_allowed", self.waiter, "post", f"tables/{self.t1.id}/new-code")
        self.ok(self.manager, "post", f"tables/{self.t1.id}/new-code")
        self.no("not_found", self.guest, "get", f"site/tables/{old}")
        self.assertEqual(len(self.ok(self.manager, "get", "table-cards")["tables"]), 3)
        self.assertEqual(Table.objects.values("code").distinct().count(), 3)


class TableOrderTests(GuestTestCase):
    def test_from_phone_to_kitchen_to_bill(self):
        order = self.at_table()
        self.assertEqual(self.more(order, (self.dal, 2)).status_code, 200)
        ticket = self.ok(self.chef, "get", "kitchen")["tickets"][0]
        self.assertEqual((ticket["place"], ticket["lines"][0]["quantity"]), ("Table 1", 2))
        mine = self.ok(self.guest, "get", f"site/orders/{order['id']}")
        # ₹400 and 5% GST: every figure is worked out like the bill will be.
        self.assertEqual((mine["stage"], mine["sums"]["dishes"], mine["sums"]["total"]), ("received", 40000, 42000))
        self.assertEqual(mine["sums"]["taxes"], [{"rate": "5.00", "cgst": 1000, "sgst": 1000, "igst": 0}])
        self.kitchen("cooking")
        self.assertEqual(self.ok(self.guest, "get", f"site/orders/{order['id']}")["stage"], "cooking")
        self.kitchen("ready")
        self.assertEqual(self.ok(self.guest, "get", f"site/orders/{order['id']}")["stage"], "ready")
        self.ok(self.waiter, "post", f"orders/{order['id']}/serve")
        self.ok(self.guest, "post", f"site/orders/{order['id']}/ask-bill")
        self.assertIn("bill", [a["kind"] for a in self.ok(self.cashier, "get", "alerts")["alerts"]])
        bill = self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill"))
        self.assertEqual(bill["figures"]["total"], 42000)
        self.assertEqual(self.more(order, (self.dal, 1)).json()["code"], "already_billed")
        self.pay(bill)
        done = self.ok(self.guest, "get", f"site/orders/{order['id']}")
        self.assertEqual((done["stage"], done["paid"], done["can"]["order"], done["can"]["receipt"]), ("finished", 42000, False, True))
        self.assertEqual(self.guest.get(f"/api/site/orders/{order['id']}/invoice.pdf")["Content-Type"], "application/pdf")

    def test_the_same_basket_sent_twice_is_one_ticket(self):
        order, once = self.at_table(), key()
        for _ in range(3):
            self.assertEqual(self.more(order, (self.dal, 1), key=once).status_code, 200)
        self.assertEqual((Ticket.objects.count(), OrderLine.objects.count()), (1, 1))

    def test_someone_who_did_not_join_sees_and_does_nothing(self):
        order = self.at_table()
        self.more(order, (self.dal, 1))
        stranger = Client()
        for method, path, body in [
            ("get", "", None), ("post", "/call", {}), ("post", "/ask-bill", {}), ("post", "/cancel", {}), ("post", "/pay", {"method": "upi"}),
            ("post", "/rate", {"stars": 1}), ("get", "/invoice.pdf", None),
            ("post", "/send", {"key": key(), "items": self.items((self.dal, 1))}),
        ]:  # fmt: skip
            self.no("not_found", stranger, method, f"site/orders/{order['id']}{path}", body)
        table = self.ok(stranger, "get", f"site/tables/{self.t1.code}")
        self.assertEqual(set(table), {"table", "state", "needs_code", "opens", "order_id"})
        # A phone from the visit before does not see the next one.
        bill = self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill"))
        self.kitchen("ready")
        self.ok(self.waiter, "post", f"orders/{order['id']}/serve")
        self.pay(bill)
        after = self.open()
        self.no("not_found", self.guest, "get", f"site/orders/{after['id']}")

    def test_the_owner_can_let_the_waiter_look_first(self):
        self.rules(first_table_order_waits=True)
        order = self.at_table()
        self.more(order, (self.dal, 1))
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"], [])
        self.assertEqual(self.ok(self.guest, "get", f"site/orders/{order['id']}")["stage"], "waiting")
        self.assertEqual([a["kind"] for a in self.ok(self.waiter, "get", "alerts")["alerts"]], ["guest"])
        self.assertEqual(self.ok(self.client_for("waiter2"), "get", "alerts")["alerts"], [])
        ticket = Ticket.objects.get()
        self.no("not_your_order", self.client_for("waiter2"), "post", f"tickets/{ticket.id}/answer", {"accept": True})
        self.ok(self.waiter, "post", f"tickets/{ticket.id}/answer", {"accept": True})
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"][0]["number"], 1)
        self.no("already_decided", self.waiter, "post", f"tickets/{ticket.id}/answer", {"accept": False, "reason": "Too late"})
        self.more(order, (self.roti, 2))  # only the first one waits
        self.assertEqual(len(self.ok(self.chef, "get", "kitchen")["tickets"]), 2)

    def test_a_declined_round_leaves_the_table_open(self):
        self.rules(first_table_order_waits=True)
        order = self.at_table()
        self.more(order, (self.dal, 1))
        ticket = Ticket.objects.get()
        self.no("no_reason", self.waiter, "post", f"tickets/{ticket.id}/answer", {"accept": False})
        self.ok(self.waiter, "post", f"tickets/{ticket.id}/answer", {"accept": False, "reason": "Not your table"})
        mine = self.ok(self.guest, "get", f"site/orders/{order['id']}")
        self.assertEqual((mine["stage"], mine["can"]["order"]), ("nothing", True))
        self.assertEqual(AuditEntry.objects.filter(action="guest_order_declined").count(), 1)

    def test_the_menu_guests_get(self):
        now = timezone.localtime().replace(microsecond=0)
        self.dal.served_from = (now + timedelta(hours=2)).time()
        self.dal.served_until = (now + timedelta(hours=3)).time()
        self.dal.save()
        self.roti.season_until = now.date() - timedelta(days=1)
        self.roti.season_from = self.roti.season_until - timedelta(days=90)
        self.roti.save()
        order = self.at_table()
        names = lambda: [d["name"] for c in self.ok(self.guest, "get", "site/menu")["categories"] for d in c["dishes"]]  # noqa: E731
        self.assertEqual(names(), ["Lassi"])
        self.assertEqual(self.more(order, (self.dal, 1)).json()["code"], "sold_out")
        # The website also shows what is served at another hour, but nothing out of its season.
        found = {d["name"]: d for c in self.ok(self.guest, "get", "site/menu?later=true")["categories"] for d in c["dishes"]}
        self.assertEqual(sorted(found), ["Dal", "Lassi"])
        self.assertEqual(
            (found["Dal"]["is_available"], found["Dal"]["served"]), (False, [f"{self.dal.served_from:%H:%M:%S}", f"{self.dal.served_until:%H:%M:%S}"])
        )
        self.assertNotIn("served", found["Lassi"])
        self.send(order, (self.dal, 1))  # staff still can
        self.dal.category.for_guests = False
        self.dal.category.save()
        self.assertEqual(names(), [])
        self.assertEqual(self.more(order, (self.dal, 1)).json()["code"], "dish_gone")

    def test_limits_on_one_basket(self):
        order = self.at_table()
        self.assertEqual(self.more(order, (self.dal, 21)).json()["code"], "too_many")
        self.assertEqual(self.more(order, (self.dal, 15), (self.dal, 6)).json()["code"], "too_many")
        self.assertEqual(self.more(order, *[(self.dal, 1)] * 51).status_code, 422)

    def test_a_break_for_the_kitchen(self):
        order = self.at_table()
        self.no("not_allowed", self.waiter, "post", "guest-orders/pause", {"paused": True})
        self.ok(self.cashier, "post", "guest-orders/pause", {"paused": True})
        self.assertEqual(self.more(order, (self.dal, 1)).json()["code"], "paused")
        self.send(order, (self.dal, 1))  # staff go on
        self.ok(self.cashier, "post", "guest-orders/pause", {"paused": False})
        self.assertEqual(self.more(order, (self.dal, 1)).status_code, 200)
        self.assertEqual(AuditEntry.objects.filter(action__startswith="online_orders").count(), 2)

    def test_calling_the_waiter(self):
        order = self.at_table()
        for _ in range(2):
            self.ok(self.guest, "post", f"site/orders/{order['id']}/call")
        self.assertEqual([a["kind"] for a in self.ok(self.waiter, "get", "alerts")["alerts"]], ["call"])
        self.assertEqual([a["kind"] for a in self.ok(self.manager, "get", "alerts")["alerts"]], ["call"])
        self.ok(self.waiter, "post", f"orders/{order['id']}/called")
        self.assertEqual(self.ok(self.waiter, "get", "alerts")["alerts"], [])
        self.assertFalse(self.ok(self.guest, "get", f"site/orders/{order['id']}")["waiter_called"])

    def test_allergens_reach_the_guest_and_only_the_kitchen_declares_them(self):
        self.ok(
            self.manager,
            "put",
            "allergens/list",
            {
                "enabled": True,
                "allergens": [{"code": code, "name": code.title()} for code in ("milk", "nuts")],
                "source": "Our own list",
                "version": self.ok(self.manager, "get", "allergens")["settings"]["version"],
            },
        )
        said = lambda **says: {"after": None, "scope": "The whole dish", "sources": [{"reference": "Recipe", "evidence_date": "2026-01-01", "says": says}]}  # noqa: E731
        milk = said(milk="contains")
        self.no("not_allowed", self.waiter, "post", f"allergens/dish/{self.lassi.id}", milk)
        self.no("list_changed", self.chef, "post", f"allergens/dish/{self.lassi.id}", said(kryptonite="contains"))
        self.ok(self.chef, "post", f"allergens/dish/{self.lassi.id}", milk)
        self.ok(self.chef, "post", f"allergens/option/{self.large.id}", said(nuts="contains"))
        dishes = {d["name"]: d for c in self.ok(self.guest, "get", "site/menu")["categories"] for d in c["dishes"]}
        self.assertEqual((dishes["Lassi"]["allergens"], dishes["Dal"]["allergens"]), (["milk"], []))
        # Changing the price of an option keeps what the kitchen said about it.
        groups = [{"name": "Size", "pick_min": 1, "pick_max": 1, "options": [{"name": "Small", "price": 0}, {"name": "Large", "price": 4500}]}]
        dish = {"category_id": self.lassi.category_id, "name": "Lassi", "price": 9000, "food_type": "veg", "option_groups": groups}
        self.ok(self.manager, "put", f"menu/dishes/{self.lassi.id}", dish)
        lassi = next(d for d in self.ok(self.guest, "get", "site/menu")["categories"][0]["dishes"] if d["name"] == "Lassi")
        self.assertEqual([o["allergens"] for o in lassi["option_groups"][0]["options"]], [[], ["nuts"]])

    def test_a_dish_sold_out_for_an_hour_comes_back(self):
        from guests.management.commands.housekeeping import run_once

        self.ok(self.chef, "put", f"dishes/{self.dal.id}/availability", {"is_available": False, "minutes": 60})
        dal = lambda: next(d for d in self.ok(self.guest, "get", "site/menu")["categories"][0]["dishes"] if d["name"] == "Dal")  # noqa: E731
        self.assertTrue(dal()["returns_at"])
        run_once()
        self.assertFalse(dal()["is_available"])
        with mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(minutes=61)):
            run_once()
        self.assertEqual((dal()["is_available"], dal()["returns_at"]), (True, None))

    def test_too_much_at_once(self):
        order = self.at_table()
        for _ in range(200):
            limits.count("guest:send:127.0.0.1")
        self.assertEqual(self.more(order, (self.dal, 1)).status_code, 429)
        self.assertEqual(Seat.objects.count(), 1)
