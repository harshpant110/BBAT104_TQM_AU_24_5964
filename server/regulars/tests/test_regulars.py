"""Customer records, points, friends, vouchers, happy hours, gift cards, store credit and messages."""

import uuid
from datetime import datetime, time, timedelta
from smtplib import SMTPServerDisconnected
from unittest import mock

from django.core import mail
from django.db import DatabaseError, transaction
from django.test import Client, override_settings
from django.utils import timezone

from books.journal import entries
from books.reports import balance
from guests.models import Customer
from guests.tests.base import GuestTestCase
from money.bills import runs
from money.models import Bill, CashMove, Discount, HappyHour, Voucher
from money.reports import figures
from money.tests.base import MoneyTestCase, RaceCase
from people.models import AuditEntry, RoleGrant
from people.permissions import Role
from regulars.letters import people_in, send_letters, stop_link
from regulars.models import GiftCard, Letter, Move, Recipient
from restaurant.models import Restaurant
from service.models import Order


class RegularsCase(MoneyTestCase):
    def setUp(self):
        super().setUp()
        Restaurant.objects.update(cash_needs_till=False, refund_limit=1000000)

    def add(self, name="Nila Bose", phone="98765 43210", client=None, **more):
        return self.ok(client or self.cashier, "post", "customers", {"name": name, "phone": phone, **more})

    def read(self, customer, client=None):
        return self.ok(client or self.cashier, "get", f"customers/{customer['id']}")

    def bill_for(self, customer, *wanted, table=None):
        bill = self.draft(*wanted, table=table)
        self.ok(self.cashier, "put", f"orders/{bill['order']['id']}/customer", {"customer_id": customer["id"]})
        return self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}"))

    def visit(self, customer, *wanted, table=None):
        """A whole visit: ordered, served and paid."""
        bill = self.bill_for(customer, *wanted, table=table)
        self.kitchen("ready", bill["order"]["id"])
        return self.pay(bill)

    def give(self, customer, points):
        self.ok(self.manager, "post", f"customers/{customer['id']}/points", {"change": points, "reason": "Welcome present"})

    def refund(self, bill, amount, method="upi", **more):
        return self.ok(self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(amount, method, **more))["bill"]


class CustomerTests(RegularsCase):
    def test_a_record_is_written_changed_and_found(self):
        nila = self.add(birthday="1990-12-24", allergies="Peanuts", address="12 Lake Road", pincode="560001")
        self.assertEqual((nila["phone"], nila["visits"], nila["points"]), ("+919876543210", 0, 0))
        for typed in ("98765", "098765 43210", "+91 98765 43210", "nila"):
            self.assertEqual([c["id"] for c in self.ok(self.cashier, "get", "customers/find", {"text": typed})["customers"]], [nila["id"]], typed)
        self.assertIn("phone", self.no("known_already", self.cashier, "post", "customers", {"name": "Someone", "phone": "+91 9876543210"})["fields"])
        self.no("no_contact", self.cashier, "post", "customers", {"allergies": "Nuts"})
        self.no("check_fields", self.cashier, "post", "customers", {"name": "Someone", "pincode": "5#"})
        self.no("check_fields", self.cashier, "post", "customers", {"name": "Someone", "phone": "9000000001", "birthday": "2090-01-01"})
        values = {"name": "Nila B", "phone": nila["phone"], "email": "Nila@Example.com", "note": "Window seat", "is_active": False}
        self.assertEqual(self.ok(self.manager, "put", f"customers/{nila['id']}", values)["email"], "nila@example.com")
        self.assertEqual(self.ok(self.cashier, "get", "customers/find", {"text": "nila"})["customers"], [])
        other = self.ok(self.cashier, "post", "customers", {"name": "Only a name"})
        listed = self.ok(self.cashier, "get", "customers")["customers"]
        self.assertEqual([(c["id"], c["is_active"]) for c in listed], [(other["id"], True), (nila["id"], False)])  # the newest first, also who is not active

    def test_addresses_to_bring_things_to(self):
        nila, path = self.add(), "customers/{}/addresses"
        home, work = {"name": "Home", "line": "12", "street": "Lake Road", "pincode": "560001"}, {"line": "4th floor", "city": "Pune", "note": "Ring twice"}
        one = self.ok(self.cashier, "put", path.format(nila["id"]), {"addresses": [home, work]})
        self.assertEqual([(a["name"], a["line"], a["note"]) for a in one["addresses"]], [("Home", "12", ""), ("", "4th floor", "Ring twice")])
        self.no("check_fields", self.cashier, "put", path.format(nila["id"]), {"addresses": [{"street": "Lake Road"}]})
        self.no("not_allowed", self.waiter, "put", path.format(nila["id"]), {"addresses": []})
        changed = self.ok(self.cashier, "put", f"customers/{nila['id']}", {"name": "Nila Bo", "phone": nila["phone"]})
        self.assertEqual(len(changed["addresses"]), 2)  # who they are is changed apart from where they live
        Customer.objects.filter(pk=nila["id"]).update(addresses=[{"name": "Old", "text": "MG Road"}])
        self.assertEqual(self.read(nila)["addresses"][0]["line"], "MG Road")

    def test_what_the_points_buy(self):
        nila = self.add()
        self.assertEqual(self.read(nila)["rewards"], [])
        self.give(nila, 300)
        worth = self.read(nila)["worth"] // 300
        self.assertEqual([(r["points"], r["off"]) for r in self.read(nila)["rewards"]], [(n, n * worth) for n in (100, 250, 300)])

    def test_the_owner_never_learns_who_the_guests_are(self):
        nila = self.add()
        paid = self.visit(nila)
        self.ok(self.manager, "put", f"customers/{nila['id']}", {"name": "Nila Bose", "phone": "98765 43210", "allergies": "Peanuts"})
        for path in ("customers", f"customers/{nila['id']}", "gift-cards", "campaigns", "vouchers"):
            self.no("not_allowed", self.owner, "get", path)
        for path in (f"bills/{paid['id']}", f"orders/{paid['order']['id']}", "audit", "owed", "reports"):
            said = str(self.ok(self.owner, "get", path))
            self.assertNotIn("Nila", said, path)
            self.assertNotIn("98765", said, path)
            self.assertNotIn("Peanuts", said, path)
        self.no("not_allowed", self.waiter, "get", "customers/find", {"text": "nila"})
        self.assertIsNone(self.ok(self.waiter, "get", f"orders/{self.open()['id']}")["customer"])

    def test_an_order_gets_a_customer_until_it_is_paid(self):
        nila, bill = self.add(), self.draft()
        path = f"orders/{bill['order']['id']}/customer"
        order = self.ok(self.cashier, "put", path, {"customer_id": nila["id"]})
        self.assertEqual((order["customer"]["name"], order["guest_name"]), ("Nila Bose", "Nila Bose"))
        shown = self.ok(self.cashier, "get", f"bills/{bill['id']}")
        self.assertEqual((shown["customer_name"], shown["customer"]["id"]), ("Nila Bose", nila["id"]))
        order = self.ok(self.cashier, "put", path, {"customer_id": None})
        self.assertEqual((order["customer"], order["guest_name"]), (None, ""))
        self.no("not_found", self.cashier, "put", path, {"customer_id": 999})
        self.pay(self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}")))
        self.no("order_finished", self.cashier, "put", path, {"customer_id": nila["id"]})

    def test_visits_and_money_spent(self):
        nila = self.add()
        self.visit(nila)
        paid = self.visit(nila, (self.dal, 2))
        self.refund(paid, 21000)
        seen = self.read(nila)
        self.assertEqual((seen["visits"], seen["spent"], len(seen["bills"])), (2, 21000 + 42000 - 21000, 2))

    def test_two_records_become_one(self):
        nila, twin = self.add(allergies="Peanuts"), self.add("Nila B.", "90000 00001", note="Window seat", no_adverts=True)
        self.ok(self.cashier, "put", f"customers/{twin['id']}/addresses", {"addresses": [{"name": "Work", "line": "MG Road"}]})
        self.visit(twin)
        self.give(twin, 40)
        self.give(nila, 5)
        body = {"other_id": twin["id"]}
        self.no("not_allowed", self.waiter, "post", f"customers/{nila['id']}/join", body)
        self.no("same_record", self.manager, "post", f"customers/{nila['id']}/join", {"other_id": nila["id"]})
        one = self.ok(self.manager, "post", f"customers/{nila['id']}/join", body)
        self.assertEqual((one["points"], one["visits"], one["allergies"], one["note"], one["no_adverts"]), (47, 1, "Peanuts", "Window seat", True))
        self.assertEqual((one["addresses"][0]["name"], one["phone"]), ("Work", "+919876543210"))
        self.no("not_found", self.manager, "post", f"customers/{nila['id']}/join", body)
        self.assertEqual(self.read(twin)["id"], nila["id"])  # an old link still leads to the person
        self.assertEqual(len(self.ok(self.cashier, "get", "customers")["customers"]), 1)
        self.assertEqual(Customer.objects.get(pk=twin["id"]).points, 0)

    def test_a_website_account_survives_joining(self):
        nila = self.add()
        guest = Client()
        self.ok(
            guest, "post", "site/account", {"name": "Nila", "phone": "98765 43210", "email": "nila@example.com", "password": "Tamarind-river-41", "agree": True}
        )
        account = Customer.objects.exclude(password="").get()
        self.assertEqual([t["id"] for t in self.read(nila)["twins"]], [account.id])
        self.no("own_account", self.cashier, "put", f"customers/{account.id}", {"name": "Nila", "phone": "90000 00009"})
        self.give(nila, 12)
        self.ok(self.manager, "post", f"customers/{nila['id']}/join", {"other_id": account.id})
        self.assertEqual((self.ok(guest, "get", "site/account")["points"], self.ok(guest, "get", "site/account")["email"]), (12, "nila@example.com"))

    def test_deleting_a_person(self):
        nila = self.add(allergies="Peanuts", note="Doctor", birthday="1990-01-02")
        twin = self.add("Nila B.", "90000 00001")
        self.ok(self.manager, "post", f"customers/{nila['id']}/join", {"other_id": twin["id"]})
        bill = self.bill_for(nila)
        self.no("order_open", self.manager, "post", f"customers/{nila['id']}/delete")
        self.pay(bill)
        self.kitchen("ready", bill["order"]["id"])
        Order.objects.update(status="closed", closed_at=timezone.now())
        self.no("not_allowed", self.waiter, "post", f"customers/{nila['id']}/delete")
        self.ok(self.manager, "post", f"customers/{nila['id']}/delete")
        self.no("not_found", self.cashier, "get", f"customers/{nila['id']}")
        for one in Customer.objects.all():
            self.assertEqual((one.name, one.phone, one.allergies, one.note, one.birthday, one.is_active), ("Deleted", "", "", "", None, False))
        self.assertEqual((Order.objects.get().guest_name, Bill.objects.get().customer_name), ("", "Nila Bose"))  # the tax law wants the bill kept


class PointsTests(RegularsCase):
    def test_a_paid_bill_earns_points_once_on_the_food(self):
        nila = self.add()
        bill = self.bill_for(nila, (self.dal, 2))  # ₹400 of food, ₹420 with GST
        bill = self.pay(bill, 20000)
        self.assertEqual(self.read(nila)["points"], 0)  # not before all of it is paid
        self.pay(bill, 22000)
        seen = self.read(nila)
        self.assertEqual((seen["points"], seen["worth"], len(seen["moves"])), (4, 400, 1))
        self.assertEqual(self.paid(table=self.t1)["due"], 0)  # an unknown guest earns nothing
        self.assertEqual(Move.objects.count(), 1)

    def test_a_refund_takes_its_share_back(self):
        nila = self.add()
        bill = self.visit(nila, (self.dal, 5))
        self.assertEqual(self.read(nila)["points"], 10)
        self.refund(bill, 52500)
        self.assertEqual(self.read(nila)["points"], 5)
        Restaurant.objects.update(points_per=100)  # a new rule changes nothing about this bill
        self.refund(bill, 52500)
        self.assertEqual(self.read(nila)["points"], 0)

    def test_an_undone_payment_earns_again_only_once(self):
        nila = self.add()
        bill = self.pay(self.bill_for(nila, (self.dal, 5)))
        after = self.refund(bill, 105000, lowers_bill=False)
        self.assertEqual(self.read(nila)["points"], 0)
        self.pay(after, method="card")
        self.assertEqual(self.read(nila)["points"], 10)

    def test_points_that_are_spent_already_are_not_taken_back_twice(self):
        nila = self.add()
        bill = self.pay(self.bill_for(nila, (self.dal, 5)))
        self.give(nila, -8)
        self.refund(bill, 105000)
        self.assertEqual(self.read(nila)["points"], 0)
        self.no("not_enough", self.manager, "post", f"customers/{nila['id']}/points", {"change": -1, "reason": "Too many"})

    def test_points_pay_a_part_and_that_part_earns_nothing(self):
        nila = self.add()
        self.give(nila, 100)
        bill = self.bill_for(nila, (self.dal, 1))  # ₹210
        self.no("not_enough", self.cashier, "post", f"bills/{bill['id']}/payments", {"key": str(uuid.uuid4()), "method": "points", "amount": 10100})
        self.no("whole_points", self.cashier, "post", f"bills/{bill['id']}/payments", {"key": str(uuid.uuid4()), "method": "points", "amount": 1050})
        body = {"key": str(uuid.uuid4()), "method": "points", "amount": 10000}
        for _ in range(2):  # a double tap
            bill = self.ok(self.cashier, "post", f"bills/{bill['id']}/payments", body)
        self.assertEqual((bill["due"], self.read(nila)["points"]), (11000, 0))
        self.pay(bill)
        self.assertEqual(self.read(nila)["points"], 1)  # ₹200 of food, 110 of 210 paid with money

    def test_a_refund_of_points_gives_points_back_whatever_they_are_worth_now(self):
        nila = self.add()
        self.give(nila, 60)
        bill = self.pay(self.bill_for(nila), 6000, method="points")
        bill = self.pay(bill)
        Restaurant.objects.update(point_worth=200, refund_limit=0)
        # Points are no money, so the limit of the cashier says nothing about them.
        self.refund(bill, 3000, "points")
        self.assertEqual(self.read(nila)["points"], 30 + 1)
        asked = self.ok(self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(100))["asked"]
        self.assertEqual(asked["status"], "waiting")

    def test_nobody_collects_when_the_owner_switches_it_off(self):
        rules = {"points_per": None, "point_worth": 100, "friends_on": False, "friend_points": 15, "new_friend_points": 10, "friend_smallest_bill": 20000}
        self.no("not_allowed", self.manager, "put", "points-rules", rules)
        self.ok(self.owner, "put", "points-rules", rules)
        nila = self.add()
        self.visit(nila)
        self.assertEqual(self.read(nila)["points"], 0)

    def test_the_database_keeps_every_move(self):
        nila = self.add()
        self.give(nila, 5)
        for change in (lambda: Move.objects.update(change=9), lambda: Move.objects.all().delete(), lambda: Customer.objects.update(points=-1)):
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()


class FriendTests(RegularsCase):
    def setUp(self):
        super().setUp()
        Restaurant.objects.update(friends_on=True, points_per=None)
        self.nila = self.add()
        self.code = self.read(self.nila)["friend_code"]

    def test_both_get_points_with_the_first_order_that_is_large_enough(self):
        ravi = self.add("Ravi", "90000 00001", friend_code=self.code.lower())
        self.assertEqual(ravi["brought_by"], "Nila Bose")
        self.visit(ravi, (self.roti, 1))  # too small: the reward waits
        self.assertEqual((self.read(ravi)["points"], self.read(self.nila)["points"]), (0, 0))
        for _ in range(2):
            self.visit(ravi)
        self.assertEqual((self.read(ravi)["points"], self.read(self.nila)["points"], self.read(self.nila)["brought"]), (10, 15, 1))

    def test_who_cannot_use_a_code(self):
        def refused(code, name, phone, friend_code=self.code):
            self.no(code, self.cashier, "post", "customers", {"name": name, "phone": phone, "friend_code": friend_code})
            self.assertFalse(Customer.objects.filter(name=name).exists())

        refused("wrong_code", "Asha", "90000 00002", "NOBODY")
        own = self.no("own_code", self.cashier, "post", f"customers/{self.nila['id']}/friend", {"friend_code": self.code})
        self.assertIn("friend_code", own["fields"])
        self.no("needs_phone", self.cashier, "post", "customers", {"name": "Mail", "email": "m@example.com", "friend_code": self.code})
        # Somebody who paid here before, even without a record
        bill = self.draft()
        self.ok(self.cashier, "put", f"bills/{bill['id']}", {"customer_name": "Asha", "customer_phone": "090000-00002"})
        self.pay(self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}")))
        refused("not_new", "Asha", "90000 00002")
        # A number counts once in a lifetime, also after its record was deleted
        ravi = self.add("Ravi", "90000 00001", friend_code=self.code)
        self.no("has_friend", self.cashier, "post", f"customers/{ravi['id']}/friend", {"friend_code": self.code})
        Restaurant.objects.update(friends_on=False)
        self.no("no_friends", self.cashier, "post", f"customers/{ravi['id']}/friend", {"friend_code": self.code})

    def test_a_guest_uses_a_code_on_the_website(self):
        body = {"name": "Ravi", "phone": "90000 00001", "password": "Tamarind-river-41", "agree": True}
        self.no("wrong_code", Client(), "post", "site/account", {**body, "friend_code": "NOBODY"})
        self.assertEqual(Customer.objects.count(), 1)
        mine = self.ok(Client(), "post", "site/account", {**body, "friend_code": self.code})
        self.assertEqual((len(mine["friend_code"]), mine["friend_rules"]["for_them"], mine["points"]), (8, 10, 0))
        self.assertEqual(Customer.objects.get(name="Ravi").brought_by_id, self.nila["id"])


class VoucherTests(RegularsCase):
    def voucher(self, code="DIWALI10", **more):
        body = {"code": code, **({} if "amount" in more else {"percent": 10}), **more}
        return self.ok(self.manager, "post", "vouchers", body)["vouchers"][0]

    def enter(self, bill, code="diwali10", client=None):
        return self.ok(client or self.cashier, "post", f"bills/{bill['id']}/voucher", {"code": code})

    def refused(self, bill, why, code="diwali10"):
        self.assertIn(why, self.no("voucher_refused", self.cashier, "post", f"bills/{bill['id']}/voucher", {"code": code})["message"])

    def test_a_voucher_takes_its_part_off_and_counts_when_paid(self):
        self.voucher(most_off=3000, most_uses=1)
        bill = self.enter(self.draft((self.dal, 2)))
        self.assertEqual((bill["figures"]["discount"], bill["figures"]["total"], bill["discounts"][0]["is_offer"]), (3000, 38900, True))
        self.enter(bill)  # a second tap
        other = self.enter(self.draft(table=self.t1))
        paid = self.pay(self.issue(bill))
        self.assertEqual([(v["used"], v["held"], v["given"]) for v in self.ok(self.manager, "get", "vouchers")["vouchers"]], [(1, 0, 3000)])
        # The last use is gone, so the other bill has to do without.
        self.no("voucher_refused", self.cashier, "post", f"bills/{other['id']}/issue", {"total": other["figures"]["total"]})
        gone = self.ok(self.cashier, "post", f"bills/{other['id']}/discounts/{other['discounts'][0]['id']}/remove")
        self.issue(gone)
        self.assertEqual(self.ok(self.manager, "get", f"bills/{paid['id']}")["figures"]["discount"], 3000)

    def test_a_cancelled_bill_gives_the_use_back(self):
        self.voucher(most_uses=1)
        bill = self.issue(self.enter(self.draft()))
        self.refused(self.draft(table=self.t1), "used up")
        self.ok(self.cashier, "post", f"bills/{bill['id']}/cancel", {"reason": "Guest left"})
        self.assertEqual(self.ok(self.manager, "get", "vouchers")["vouchers"][0]["used"], 0)

    def test_the_reasons_for_a_refusal(self):
        today = Restaurant.current().day_of()
        bill = self.draft()
        self.no("wrong_code", self.cashier, "post", f"bills/{bill['id']}/voucher", {"code": "NOTHING"})
        for number, (more, why) in enumerate((
            ({"first_day": str(today + timedelta(days=1))}, "starts on"), ({"last_day": str(today - timedelta(days=1))}, "ended on"),
            ({"smallest_bill": 20001}, "needs dishes"), ({"is_on": False}, "switched off"),
        )):  # fmt: skip
            self.voucher(f"TEST-{number}", **more)
            self.refused(bill, why, f"TEST-{number}")
        self.no("code_used", self.manager, "post", "vouchers", {"code": "test-1", "percent": 5})
        for wrong in (
            {"code": "AB", "percent": 5},
            {"code": "ABC", "percent": 5, "amount": 5},
            {"code": "ABC"},
            {"code": "ABC", "percent": 5, "first_day": "2026-02-02", "last_day": "2026-02-01"},
        ):
            self.no("check_fields", self.manager, "post", "vouchers", wrong)
        self.voucher("ONE", amount=1000)
        self.voucher("TWO", amount=1000)
        self.enter(bill, "one")
        self.no("one_voucher", self.cashier, "post", f"bills/{bill['id']}/voucher", {"code": "TWO"})

    def test_a_deleted_voucher_stops_and_its_code_is_free_again(self):
        old = self.voucher()
        paid = self.pay(self.issue(self.enter(self.draft())))
        self.assertEqual(self.ok(self.manager, "delete", f"vouchers/{old['id']}"), {"vouchers": []})
        self.no("wrong_code", self.cashier, "post", f"bills/{self.draft(table=self.t1)['id']}/voucher", {"code": "DIWALI10"})
        self.no("not_found", self.manager, "put", f"vouchers/{old['id']}", {"percent": 5})
        self.assertEqual(self.ok(self.manager, "get", f"bills/{paid['id']}")["figures"]["discount"], 2000)
        self.assertEqual((self.voucher(percent=5)["used"], self.voucher("NEW_ONE")["used"]), (0, 0))

    def test_a_voucher_is_no_discount_of_the_cashier(self):
        self.voucher(percent=40)
        Restaurant.objects.update(owner_approves_discount_percent=15)
        bill = self.enter(self.draft())
        given = self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts", {"percent": 10, "reason": "Regular guest"})
        self.assertIsNone(given["asked"])  # 10% is what this cashier may give; the voucher does not count towards it
        self.assertEqual(self.issue(given["bill"])["figures"]["discount"], 10000)


class HappyHourTests(RegularsCase):
    def hour(self, **more):
        body = {"name": "Happy hour", "percent": 20, "days": [0, 1, 2, 3, 4, 5, 6], "starts": "00:00", "ends": "23:59:59", **more}
        return self.ok(self.manager, "post", "happy-hours", body)["happy_hours"]

    def test_when_one_is_on(self):
        moment = lambda day, hour: timezone.make_aware(datetime(2026, 6, day, hour, 30))  # noqa: E731  1 June 2026 is a Monday
        evening = HappyHour(days=[0], starts=time(17), ends=time(19))
        self.assertEqual([runs(evening, moment(1, h)) for h in (16, 17, 18, 19)], [False, True, True, False])
        self.assertFalse(runs(evening, moment(2, 18)))
        late = HappyHour(days=[0], starts=time(22), ends=time(2))
        self.assertEqual([runs(late, moment(*at)) for at in ((1, 1), (1, 21), (1, 23), (2, 1), (2, 2), (2, 23))], [False, False, True, True, False, False])

    def test_it_applies_by_itself_and_the_better_offer_counts(self):
        self.hour()
        self.hour(name="Small", percent=None, amount=500)
        self.hour(name="Off", percent=90, is_on=False)
        Voucher.objects.create(code="FIVE", percent=5, made_by=self.staff[Role.MANAGER])
        Voucher.objects.create(code="HALF", percent=50, made_by=self.staff[Role.MANAGER])
        bill = self.draft()
        self.assertEqual((bill["figures"]["discount"], [d["amount"] for d in bill["discounts"]]), (4000, [0, 4000]))
        five = self.ok(self.cashier, "post", f"bills/{bill['id']}/voucher", {"code": "FIVE"})
        self.assertEqual(five["figures"]["discount"], 4000)
        self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts/{five['discounts'][-1]['id']}/remove")
        half = self.ok(self.cashier, "post", f"bills/{bill['id']}/voucher", {"code": "HALF"})
        self.assertEqual(half["figures"]["discount"], 10000)
        self.pay(self.issue(half))
        self.assertEqual(sorted(Discount.objects.filter(removed_at=None).values_list("taken_off", flat=True)), [0, 0, 10000])
        report = self.ok(self.owner, "get", "reports/view/discounts", {"since": self.day(), "until": self.day()})
        self.assertEqual([row[2:4] for row in report["rows"]], [[10000, "HALF"]])

    def test_a_quick_order_shows_the_same_total(self):
        self.hour()
        items = self.items((self.dal, 1))
        sums = self.ok(self.cashier, "post", "quick-orders/sum", {"items": items})
        self.assertEqual((sums["discount"], sums["gst"], sums["total"]), (4000, 800, 16800))
        body = {"key": str(uuid.uuid4()), "kind": "takeaway", "items": items, "method": "upi", "total": sums["total"]}
        self.assertEqual(self.ok(self.cashier, "post", "quick-orders", body)["bill"]["due"], 0)


class HappyGuestTests(GuestTestCase):
    def test_website_takeaway_keeps_its_price_and_a_table_gets_the_offer(self):
        HappyHour.objects.create(name="Happy hour", percent=20, days=list(range(7)), starts=time(0), ends=time(23, 59, 59), made_by=self.staff[Role.MANAGER])
        order = self.takeaway((self.dal, 1)).json()
        self.assertEqual(self.ok(self.guest, "get", f"site/orders/{order['id']}")["sums"]["total"], 21000)
        self.assertEqual(self.ok(self.cashier, "post", f"orders/{order['id']}/bill")["figures"]["total"], 21000)
        table = self.at_table()
        self.send(table, (self.dal, 1))
        seen = self.ok(self.guest, "get", f"site/orders/{table['id']}")["sums"]
        self.assertEqual((seen["discount"], seen["total"]), (4000, 16800))
        self.assertEqual(self.ok(self.cashier, "post", f"orders/{table['id']}/bill")["figures"]["total"], 16800)


class GiftCardTests(RegularsCase):
    def card(self, value=50000, paid_by="upi", client=None, **more):
        return self.ok(client or self.cashier, "post", "gift-cards", {"key": str(uuid.uuid4()), "value": value, "paid_by": paid_by, **more})

    def pay_with(self, bill, card, amount):
        return self.pay(bill, amount, method="gift", gift_code=card["code"].lower())

    def test_a_card_is_sold_looked_up_and_used_up(self):
        key = str(uuid.uuid4())
        body = {"key": key, "value": 30000, "paid_by": "cash", "note": "For Asha"}
        card, again = self.ok(self.cashier, "post", "gift-cards", body), self.ok(self.cashier, "post", "gift-cards", body)
        self.assertEqual((card["code"], card["id"], len(card["code"])), (again["code"], again["id"], 14))
        self.assertEqual(CashMove.objects.get().amount, 30000)  # once in the till
        self.assertFalse(GiftCard.objects.filter(code_hash__icontains=card["code"][:4]).exists())
        self.no("wrong_code", self.cashier, "post", "gift-cards/look", {"code": "AAAA-BBBB-CCCC"})

        bill = self.pay_with(self.issue(self.draft()), card, 21000)
        self.assertEqual((bill["due"], bill["payments"][0]["reference"]), (0, f"…{card['ending']}"))
        bill = self.issue(self.draft(table=self.t1))
        self.no(
            "not_enough",
            self.cashier,
            "post",
            f"bills/{bill['id']}/payments",
            {"key": str(uuid.uuid4()), "method": "gift", "amount": 9001, "gift_code": card["code"]},
        )
        self.pay_with(bill, card, 9000)
        seen = self.ok(self.cashier, "post", "gift-cards/look", {"code": card["code"].replace("-", " ")})
        self.assertEqual((seen["left"], [m["change"] for m in seen["moves"]]), (0, [-9000, -21000, 30000]))

    def test_a_refund_goes_back_on_the_card(self):
        one, two = self.card(10000), self.card(20000)
        bill = self.issue(self.draft())
        bill = self.pay_with(self.pay_with(bill, one, 10000), two, 11000)
        self.refund(bill, 15000, "gift")
        self.assertEqual(sorted(GiftCard.objects.values_list("left", flat=True)), [10000, 14000])
        self.no("too_much", self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(6001, "gift"))

    def test_presents_and_lost_cards_are_for_the_manager(self):
        body = {"key": str(uuid.uuid4()), "value": 5000, "paid_by": ""}
        self.no("not_allowed", self.cashier, "post", "gift-cards", body)
        card = self.ok(self.manager, "post", "gift-cards", body)
        self.no("not_allowed", self.cashier, "put", f"gift-cards/{card['id']}", {"is_on": False})
        self.ok(self.manager, "put", f"gift-cards/{card['id']}", {"is_on": False})
        bill = self.issue(self.draft())
        self.no(
            "card_off",
            self.cashier,
            "post",
            f"bills/{bill['id']}/payments",
            {"key": str(uuid.uuid4()), "method": "gift", "amount": 100, "gift_code": card["code"]},
        )
        self.no("not_allowed", self.cashier, "get", f"gift-cards/{card['id']}/slip.pdf")
        self.assertEqual(self.manager.get(f"/api/gift-cards/{card['id']}/slip.pdf").content[:4], b"%PDF")

    def test_cards_cannot_be_rewritten(self):
        self.card()
        for change in ({"value": 99999999}, {"left": 50001}, {"left": -1}, {"code_hash": "x"}):
            with self.assertRaises(DatabaseError), transaction.atomic():
                GiftCard.objects.update(**change)


class StoreCreditTests(RegularsCase):
    def test_a_refund_becomes_credit_and_pays_later(self):
        nila = self.add()
        bill = self.pay(self.bill_for(nila), method="cash")
        self.refund(bill, 10000, "cash", as_credit=True)
        self.assertEqual((self.read(nila)["credit"], self.read(nila)["points"]), (10000, 1))
        self.no("too_much", self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(11001, "cash"))
        next_bill = self.bill_for(nila, table=self.t1)
        self.no("not_enough", self.cashier, "post", f"bills/{next_bill['id']}/payments", {"key": str(uuid.uuid4()), "method": "credit", "amount": 10001})
        next_bill = self.pay(next_bill, 10000, method="credit")
        self.assertEqual((next_bill["due"], self.read(nila)["credit"]), (11000, 0))
        self.refund(next_bill, 4000, "credit", lowers_bill=False)
        self.assertEqual(self.read(nila)["credit"], 4000)

    def test_only_for_somebody_we_know(self):
        bill = self.paid()
        self.no("no_customer", self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(100, as_credit=True))
        other = self.issue(self.draft(table=self.t1))
        self.no("no_customer", self.cashier, "post", f"bills/{other['id']}/payments", {"key": str(uuid.uuid4()), "method": "credit", "amount": 100})
        nila = self.add()
        self.kitchen("ready")
        self.pay(other)
        part = self.pay(self.bill_for(nila, table=self.t1), 5000)
        self.no("no_credit", self.cashier, "post", f"bills/{part['id']}/refunds", self.refund_body(100, as_credit=True, lowers_bill=False))

    def test_above_the_limit_someone_else_agrees_first(self):
        Restaurant.objects.update(refund_limit=0)
        nila = self.add()
        bill = self.pay(self.bill_for(nila))
        asked = self.ok(self.cashier, "post", f"bills/{bill['id']}/refunds", self.refund_body(5000, as_credit=True))["asked"]
        self.assertIn("as store credit", asked["summary"])
        self.assertEqual(self.read(nila)["credit"], 0)
        self.ok(self.manager, "post", f"approvals/{asked['id']}/decide", {"approve": True})
        self.assertEqual(self.read(nila)["credit"], 5000)

    def test_the_customer_stays_on_an_order_that_used_a_balance(self):
        nila = self.add()
        self.give(nila, 10)
        bill = self.pay(self.bill_for(nila), 1000, method="points")
        self.no("balance_used", self.cashier, "put", f"orders/{bill['order']['id']}/customer", {"customer_id": None})


class BooksTests(RegularsCase):
    def test_points_cards_and_credit_are_no_money_but_the_books_know_them(self):
        nila = self.add()
        self.give(nila, 50)
        sold = self.ok(self.cashier, "post", "gift-cards", {"key": str(uuid.uuid4()), "value": 50000, "paid_by": "upi"})
        self.ok(self.manager, "post", "gift-cards", {"key": str(uuid.uuid4()), "value": 7000, "paid_by": ""})
        bill = self.pay(self.bill_for(nila, (self.dal, 2)), 5000, method="points")  # ₹420
        bill = self.pay(bill, 20000, method="gift", gift_code=sold["code"])
        bill = self.pay(bill, 17000)
        self.refund(bill, 6000, as_credit=True)

        today = Restaurant.current().day_of()
        money = figures(today, today)
        self.assertEqual((money["collected"], money["sold"]["total"]), (17000, 42000))
        self.assertEqual({m["method"]: m["net"] for m in money["methods"] if m["net"]}, {"upi": 17000, "points": 5000, "gift": 20000, "credit": -6000})
        sheet = balance(today)
        self.assertEqual((sheet["has"]["money"], sheet["owes"]["gifts"]), (17000 + 50000, 30000 + 7000 + 6000))
        booked = {}
        for _, _, amounts in entries(today, today):
            for account, amount in amounts.items():
                booked[account] = booked.get(account, 0) + amount
        self.assertEqual((booked["Gift cards to honour"], booked["Store credit to honour"], booked["Points used by guests"]), (-37000, -6000, 5000))
        self.assertEqual(sum(booked.values()), 0)

    def test_the_reports(self):
        nila, days = self.add(), {"since": self.day(), "until": self.day()}
        self.visit(nila)
        self.visit(nila)
        self.visit(self.add("Ravi", "90000 00001"))
        best = self.ok(self.manager, "get", "reports/view/customers", days)
        self.assertEqual([row[0] for row in best["rows"]], ["Nila Bose", "Ravi"])
        self.no("not_found", self.owner, "get", "reports/view/customers", days)


@override_settings(EMAIL_HOST="mail.example", PUBLIC_URL="https://restroflow.example")
class LetterTests(RegularsCase):
    def setUp(self):
        super().setUp()
        self.nila = self.add(email="nila@example.com", birthday=f"1990-{timezone.localdate().month:02d}-01")
        self.ravi = self.add("Ravi", "90000 00001", email="ravi@example.com")
        self.add("Said no", "90000 00002", email="no@example.com", no_adverts=True)
        self.add("Only a phone", "90000 00003")

    def write(self, **more):
        """A new campaign, sent."""
        body = {"name": "Diwali", "group": "all", "way": "email", "text": "Come and try our new menu.", **more}
        self.campaign = self.ok(self.manager, "post", "campaigns", body)["campaigns"][0]
        return self.ok(self.manager, "post", f"campaigns/{self.campaign['id']}/send")["people"]

    def last(self):
        return self.ok(self.manager, "get", "campaigns")["campaigns"][0]["last"]

    def test_an_email_goes_to_everybody_who_wants_it_once(self):
        self.no("not_allowed", self.cashier, "post", "campaigns", {"name": "Diwali", "way": "email", "text": "Hello"})
        self.assertEqual(self.write(), 2)
        self.no("too_soon", self.manager, "post", f"campaigns/{self.campaign['id']}/send")
        self.no("not_allowed", self.cashier, "post", f"campaigns/{self.campaign['id']}/send")
        Customer.objects.filter(pk=self.ravi["id"]).update(no_adverts=True)  # said no in the meantime
        self.assertEqual((send_letters(), send_letters()), (1, 0))
        self.assertEqual([(m.to, m.subject) for m in mail.outbox], [(["nila@example.com"], "Diwali")])
        self.assertIn("Come and try our new menu.", mail.outbox[0].body)
        self.assertEqual((self.last()["sent"], AuditEntry.objects.filter(action="letter_written").count()), (1, 1))
        Letter.objects.update(at=timezone.now() - timedelta(hours=2))
        self.assertEqual(self.ok(self.manager, "post", f"campaigns/{self.campaign['id']}/send"), {"people": 1})  # the same again, to whom still wants it

    def test_the_link_in_the_email_stops_them(self):
        link = stop_link(Customer.objects.get(pk=self.nila["id"]))
        token = link.rsplit("/", 1)[1]
        self.no("bad_link", Client(), "post", "site/no-more/nonsense")
        self.ok(Client(), "post", f"site/no-more/{token}")
        self.assertTrue(self.read(self.nila)["no_adverts"])

    def test_a_mail_that_fails_is_tried_three_times(self):
        self.write(group="birthday")
        with mock.patch("regulars.letters.EmailMessage.send", side_effect=OSError), self.assertLogs("regulars.letters", "ERROR"):
            for _ in range(5):
                send_letters()
        self.assertEqual((Recipient.objects.get().tries, self.last()["failed"]), (3, 1))

    def test_a_mail_server_that_is_gone_costs_nobody_a_try(self):
        self.write()
        with mock.patch("django.core.mail.backends.locmem.EmailBackend.open", side_effect=TimeoutError):
            for _ in range(4):
                self.assertRaises(TimeoutError, send_letters)
        self.assertEqual(set(Recipient.objects.values_list("tries", flat=True)), {0})
        with mock.patch("regulars.letters.EmailMessage.send", side_effect=SMTPServerDisconnected) as asked, self.assertLogs("regulars.letters", "ERROR"):
            send_letters()
        self.assertEqual(asked.call_count, 1)  # in the middle of a round: the others wait
        self.assertEqual(send_letters(), 2)

    def test_the_groups(self):
        for _ in range(5):
            self.visit(self.nila)
        self.visit(self.ravi)
        Order.objects.filter(customer=self.ravi["id"]).update(opened_at=timezone.now() - timedelta(days=61))
        reach = lambda way: {group: people_in(group, way).count() for group in Letter.Group}  # noqa: E731
        self.assertEqual(reach("email"), {"all": 2, "regular": 1, "away": 1, "birthday": 1})
        self.assertEqual(reach("sms"), {"all": 3, "regular": 1, "away": 1, "birthday": 1})

    def test_the_list_of_an_audience_needs_the_right_to_download(self):
        campaign = self.ok(self.manager, "post", "campaigns", {"name": "Diwali", "way": "sms", "text": "Hello"})["campaigns"][0]
        self.assertEqual((campaign["people"], campaign["last"]), (3, None))
        path = f"campaigns/{campaign['id']}/audience.csv"
        self.no("not_allowed", self.manager, "get", path)
        RoleGrant.objects.create(role=Role.MANAGER, permission="export_reports")
        sheet = self.manager.get(f"/api/{path}").content.decode("utf-8-sig")
        self.assertEqual((sheet.count("\n"), "9876543210" in sheet, "Said no" in sheet), (4, True, False))

    def test_too_many_or_nobody(self):
        campaign = self.ok(self.manager, "post", "campaigns", {"name": "Diwali", "way": "email", "text": "Hello"})["campaigns"][0]
        with mock.patch("regulars.letters.MOST_PEOPLE", 1):
            self.no("too_many", self.manager, "post", f"campaigns/{campaign['id']}/send")
        Customer.objects.update(no_adverts=True)
        self.no("nobody", self.manager, "post", f"campaigns/{campaign['id']}/send")
        self.assertEqual(self.ok(self.manager, "delete", f"campaigns/{campaign['id']}"), {"campaigns": []})

    @override_settings(EMAIL_HOST="")
    def test_without_a_mail_server(self):
        campaign = self.ok(self.manager, "post", "campaigns", {"name": "Diwali", "way": "email", "text": "Hello"})["campaigns"][0]
        self.no("no_email", self.manager, "post", f"campaigns/{campaign['id']}/send")


class RaceTests(RaceCase):
    def test_two_tills_cannot_spend_the_same_card_or_points_twice(self):
        Restaurant.objects.update(cash_needs_till=False)
        h = self.helper
        h.cashier2 = h.client_for(Role.MANAGER)
        RoleGrant.objects.get_or_create(role=Role.MANAGER, permission="take_payments")
        nila = h.ok(h.cashier, "post", "customers", {"name": "Nila", "phone": "98765 43210"})
        h.ok(h.manager, "post", f"customers/{nila['id']}/points", {"change": 100, "reason": "Present"})
        card = h.ok(h.cashier, "post", "gift-cards", {"key": str(uuid.uuid4()), "value": 10000, "paid_by": "upi"})
        bills = []
        for client, table in ((h.cashier, h.t3), (h.cashier2, h.t1)):
            order = h.send(h.open(table=table), (h.dal, 1))
            h.ok(h.cashier, "put", f"orders/{order['id']}/customer", {"customer_id": nila["id"]})
            bill = h.ok(client, "post", f"orders/{order['id']}/bill")
            bills.append((client, h.issue(bill, client)))
        for more in ({"method": "gift", "gift_code": card["code"]}, {"method": "points"}):
            codes = self.together(*[
                lambda c=c, b=b, more=more: h.call(c, "post", f"bills/{b['id']}/payments", {"key": str(uuid.uuid4()), "amount": 10000, **more}) for c, b in bills
            ])  # fmt: skip
            self.assertEqual(sorted(codes), [200, 409], more)
        self.assertEqual(GiftCard.objects.get().left, 0)
        self.assertEqual(sorted(Move.objects.filter(what="points").values_list("change", flat=True))[0], -100)
        self.assertEqual(Move.objects.filter(why="used").count(), 2)
