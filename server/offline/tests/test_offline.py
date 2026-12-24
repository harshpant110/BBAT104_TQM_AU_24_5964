"""Working without a connection: what a device takes along, and that all it kept arrives once, at the prices and with the money of then."""

import json
import uuid
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

from django.test import SimpleTestCase
from django.utils import timezone

from books.models import BoxEntry, Category, Expense
from money import upi
from money.maths import Item, work_out
from money.models import Bill, HappyHour, Payment, Refund, TillCount
from money.pdf import invoice
from money.tests.base import MoneyTestCase, RaceCase
from office.models import Note
from offline.models import PriceList, Sent
from offline.once import forget_sent, time_of
from people.models import AuditEntry, Staff
from people.permissions import Role
from people.tests.helpers import make_staff
from restaurant.models import Restaurant
from service.models import Dish, Order, Ticket


class Kept(MoneyTestCase):
    def kept(self, path, body=None, *, key=None, client=None, ago=timedelta(minutes=20)):
        """Sends something a device kept, like its program does."""
        made_at = (timezone.now() - ago).isoformat()
        return self.call(client or self.cashier, "post", path, body or {}, HTTP_X_ONCE=key or str(uuid.uuid4()), HTTP_X_MADE_AT=made_at)

    def came(self, *args, **more):
        response = self.kept(*args, **more)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def refused(self, code, *args, **more):
        response = self.kept(*args, **more)
        self.assertGreaterEqual(response.status_code, 400, response.content)
        self.assertEqual(response.json()["code"], code, response.content)
        return response.json()["message"]

    def pack(self, client=None):
        return self.ok(client or self.cashier, "get", "offline/pack")

    def second_cashier(self):
        return self.client_for(make_staff(Role.CASHIER, "cashier2").username)

    def sale(self, *wanted, total, **more):
        return {"prices": self.pack()["sell"]["prices"], "items": self.items(*wanted), "total": total, "method": "upi", **more}


class PackTests(Kept):
    def test_each_role_takes_along_what_it_may_do(self):
        def parts(client):
            return set(self.pack(client)) - {"now", "person_id", "person", "restaurant"}

        self.assertEqual(parts(self.cashier), {"till", "collect", "upi", "sell", "refund", "expense"})
        self.assertEqual(parts(self.chef), {"kitchen"})
        self.no("not_allowed", self.waiter, "get", "offline/pack")

    def test_prices_are_kept_once(self):
        first = self.pack()["sell"]
        self.assertEqual((self.pack()["sell"]["prices"], PriceList.objects.count()), (first["prices"], 1))
        self.assertEqual(first["rates"][str(self.dal.id)], "5.00")
        Dish.objects.filter(pk=self.dal.pk).update(price=25000)
        self.assertNotEqual(self.pack()["sell"]["prices"], first["prices"])
        PriceList.objects.update(used_at=timezone.now() - timedelta(days=2))
        self.pack()
        self.assertEqual(PriceList.objects.filter(used_at__gt=timezone.now() - timedelta(minutes=1)).count(), 1)
        PriceList.objects.update(used_at=timezone.now() - timedelta(days=91))
        forget_sent()
        self.assertFalse(PriceList.objects.exists())

    def test_what_can_be_collected(self):
        at_three = self.send(self.open(table=self.t3), (self.dal, 1))
        self.assertEqual(self.pack()["collect"], [{"order_id": at_three["id"], "place": "Table 3", "bill": "", "due": 21000}])
        bill = self.issue(self.ok(self.cashier, "post", f"orders/{at_three['id']}/bill"))
        self.pay(bill, 1000)
        self.assertEqual(self.pack()["collect"], [{"order_id": at_three["id"], "place": "Table 3", "bill": bill["number"], "due": 20000}])
        self.assertEqual(self.pack(self.second_cashier())["collect"], [])  # it is the bill of the first
        self.pay(bill, 20000)
        self.assertEqual(self.pack()["collect"], [])

    def test_no_names_of_guests(self):
        order = self.ok(self.cashier, "post", "orders", {"key": str(uuid.uuid4()), "kind": "takeaway", "guest_name": "Zubin", "guest_phone": "9876501234"})
        self.send(order, (self.dal, 1), client=self.cashier)
        for client in (self.cashier, self.chef, self.manager):
            self.assertNotRegex(json.dumps(self.pack(client)), "Zubin|9876501234")

    def test_what_can_go_back(self):
        Restaurant.objects.update(refund_limit=15000)
        bill = self.paid((self.dal, 1))
        self.assertEqual(self.pack()["refund"], {"limit": 15000, "bills": [{"bill_id": bill["id"], "bill": bill["number"], "place": "Table 3", "refunded": 0, "left": {"upi": 21000}}]})
        self.came(f"bills/{bill['id']}/refunds", self.refund_body(5000))
        [row] = self.pack()["refund"]["bills"]
        self.assertEqual((row["refunded"], row["left"]), (5000, {"upi": 16000}))
        self.assertIsNone(self.pack(self.manager)["refund"]["limit"])

    def test_a_upi_code_without_an_amount(self):
        self.assertIsNone(self.pack()["upi"])
        Restaurant.objects.update(upi_address="kitchen@bank", upi_name="Kitchen")
        self.assertEqual(self.pack()["upi"]["link"], "upi://pay?pa=kitchen@bank&pn=Kitchen&cu=INR&tn=Test%20Kitchen")
        self.assertEqual(upi.link(0, "x"), "")


class SaleTests(Kept):
    def test_it_arrives_once(self):
        key, body = str(uuid.uuid4()), self.sale((self.dal, 1), total=21000)
        first = self.came("offline/sales", body, key=key)
        self.assertEqual(self.came("offline/sales", body, key=key), {"already": True})
        bill, payment = Bill.objects.get(), Payment.objects.get()
        self.assertEqual((first["bill"], bill.total, payment.amount, payment.method, payment.by.username), (bill.number, 21000, 21000, "upi", "cashier"))
        self.assertAlmostEqual(bill.paid_offline_at, timezone.now() - timedelta(minutes=20), delta=timedelta(seconds=30))
        order = Order.objects.get()
        self.assertEqual((order.status, order.is_paid, order.lines.get().status), ("closed", True, "served"))
        self.assertEqual(Sent.objects.count(), 1)

    def test_the_kitchen_gets_nothing(self):
        self.came("offline/sales", self.sale((self.dal, 1), total=21000))
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"], [])
        self.assertIsNone(Ticket.objects.get().number)

    def test_the_prices_of_then_count(self):
        items = [{"dish_id": self.lassi.id, "quantity": 2, "options": [self.large.id]}, *self.items((self.roti, 1))]
        body = {**self.sale(total=30500), "items": items}  # 2 × (90 + 40) + 30 = 290, with 5% GST 304.50, rounded
        self.large.price = 9900
        self.large.save()
        Dish.objects.update(price=50000, is_available=False)
        Dish.objects.filter(pk=self.roti.pk).update(is_active=False)
        self.came("offline/sales", body)
        self.assertEqual((Bill.objects.get().items_total, Bill.objects.get().total), (29000, 30500))

    def test_no_happy_hour(self):
        HappyHour.objects.create(name="Lunch", percent=50, days=list(range(7)), starts="00:00", ends="23:59:59.999999", made_by=Staff.objects.get(role="manager"))
        self.came("offline/sales", self.sale((self.dal, 1), total=21000))

    def test_what_does_not_fit_leaves_nothing_and_can_be_sent_again(self):
        key, body = str(uuid.uuid4()), self.sale((self.dal, 1), total=21000)
        Restaurant.objects.update(gst_rate=18)
        self.assertIn("₹236", self.refused("total_changed", "offline/sales", body, key=key))
        self.assertEqual((Order.objects.count(), Bill.objects.count(), Sent.objects.count()), (0, 0, 0))
        Restaurant.objects.update(gst_rate=5)
        self.came("offline/sales", body, key=key)
        self.assertEqual(Bill.objects.get().number[-5:], "00001")

    def test_cash_goes_into_the_open_till(self):
        body = self.sale((self.dal, 1), total=21000, method="cash", tendered=50000)
        self.refused("no_till", "offline/sales", body)
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 10000})
        self.came("offline/sales", body)
        self.assertEqual(Payment.objects.get().shift.cashier.username, "cashier")

    def test_who_may_not(self):
        body = self.sale((self.dal, 1), total=21000)
        self.refused("not_allowed", "offline/sales", body, client=self.waiter)
        self.refused("old_prices", "offline/sales", {**body, "prices": "x"})
        self.no("check_fields", self.cashier, "post", "offline/sales", body)  # without a key it could count twice
        self.refused("check_fields", "offline/sales", {**body, "method": "gift"})

    def test_the_bill_says_so(self):
        done = self.came("offline/sales", self.sale((self.dal, 1), total=21000, note="Table 5"))
        bill = Bill.objects.get(number=done["bill"])
        self.assertIsNotNone(self.ok(self.cashier, "get", f"bills/{bill.id}")["paid_offline_at"])
        self.assertIn("Paid", [row[1] for row in invoice(bill).said if row[0] == "pair"])
        entry = AuditEntry.objects.get(action="payment_taken")
        self.assertAlmostEqual(time_of(entry.details["made_at"]), timezone.now() - timedelta(minutes=20), delta=timedelta(seconds=30))
        with self.assertRaisesMessage(Exception, "An issued bill cannot be changed"):
            Bill.objects.update(paid_offline_at=None)


class CollectTests(Kept):
    def collect(self, order, total, **more):
        return f"offline/orders/{order['id']}/collect", {"total": total, "method": "upi", "seen_at": self.pack()["now"], **more}

    def test_a_table_pays(self):
        order = self.send(self.open(table=self.t3), (self.dal, 1))
        self.came(*self.collect(order, 21000))
        self.assertEqual((Order.objects.get().is_paid, Bill.objects.get().paid_offline_at is not None), (True, True))

    def test_what_changed_meanwhile_is_refused(self):
        order = self.send(self.open(table=self.t3), (self.dal, 1))
        sent = self.collect(order, 21000)
        self.send(order, (self.roti, 1))
        self.refused("total_changed", *sent)
        self.assertFalse(Bill.objects.exists())
        self.pay(self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill")))
        self.assertEqual(self.refused("total_changed", *self.collect(order, 24150)), "This bill is already paid.")
        self.refused("order_finished", *self.collect(self.cancelled(), 21000))

    def cancelled(self):
        order = self.open(table=self.t1)
        Order.objects.filter(pk=order["id"]).update(status="cancelled")
        return order

    def test_only_what_is_left(self):
        bill = self.issue(self.draft())
        self.pay(bill, 1000)
        self.assertEqual(self.refused("total_changed", *self.collect(bill["order"], 21000)), "Now ₹200 is left to pay on this bill, not ₹210.")
        self.came(*self.collect(bill["order"], 20000))

    def test_the_happy_hour_of_then_counts(self):
        then = timezone.localtime() - timedelta(hours=2)
        starts, ends = (then - timedelta(minutes=30)).time(), (then + timedelta(minutes=30)).time()
        HappyHour.objects.create(name="Tea", percent=50, days=list(range(7)), starts=starts, ends=ends, made_by=Staff.objects.get(role="manager"))
        order = self.send(self.open(table=self.t3), (self.dal, 1))
        self.refused("total_changed", *self.collect(order, 10500))
        self.came(*self.collect(order, 10500, seen_at=then.isoformat()))

    def test_another_cashier_has_the_bill(self):
        order = self.send(self.open(table=self.t3), (self.dal, 1))
        self.ok(self.second_cashier(), "post", f"orders/{order['id']}/bill")
        self.refused("taken", *self.collect(order, 21000))


class OtherTests(Kept):
    def test_an_expense(self):
        category = Category.objects.first() or Category.objects.create(name="Milk")
        Restaurant.objects.update(expense_limit=100000)
        BoxEntry.objects.create(kind="put_in", amount=50000, note="Start", day=Restaurant.current().day_of(), by=Staff.objects.get(role="manager"))
        body, key = {"category_id": category.id, "amount": 4000, "paid_from": "box", "note": "Two litres"}, str(uuid.uuid4())
        for _ in range(2):
            self.came("offline/expenses", body, key=key, ago=timedelta(days=1))
        expense = Expense.objects.get()
        self.assertEqual((expense.day, expense.status), (Restaurant.current().day_of() - timedelta(days=1), "approved"))
        self.refused("no_till", "offline/expenses", {**body, "paid_from": "till"})
        self.ok(self.manager, "post", f"days/{expense.day}/close", {"note": "Fine"})
        self.came("offline/expenses", body, ago=timedelta(days=1))
        self.assertEqual(Expense.objects.latest("id").day, Restaurant.current().day_of())

    def test_a_refund_and_the_count_of_the_till(self):
        Restaurant.objects.update(refund_limit=10000)
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 10000})
        bill, key = self.paid((self.dal, 1), method="cash"), str(uuid.uuid4())
        for _ in range(2):
            self.came(f"bills/{bill['id']}/refunds", self.refund_body(5000, "cash"), key=key)
        self.assertEqual(Refund.objects.get().amount, 5000)
        for _ in range(2):  # it has no key of its own, and does not need one
            self.came("till/count", {"counted": 26000, "note": ""}, key=str(uuid.UUID(int=7)))
        self.assertEqual(TillCount.objects.get().difference, 0)

    def test_the_kitchen(self):
        ticket_id = self.send(self.open(), (self.dal, 1), (self.roti, 2))["tickets"][0]["id"]
        path = f"kitchen/tickets/{ticket_id}/move"
        [ticket] = self.pack(self.chef)["kitchen"]
        seen = {str(line["id"]): line["status"] for line in ticket["lines"]}
        self.came(path, {"to": "cooking", "was": seen}, client=self.chef)
        self.came(path, {"to": "cooking", "was": seen}, client=self.chef)  # somebody else did the same: that fits
        self.refused("ticket_changed", path, {"to": "ready", "was": seen}, client=self.chef)
        self.came(path, {"to": "ready", "was": dict.fromkeys(seen, "cooking")}, client=self.chef)
        self.refused("ticket_changed", path, {"to": "cooking", "was": {next(iter(seen)): "ready"}}, client=self.chef)  # a dish it does not know

    def test_setting_aside_tells_the_managers(self):
        self.came("offline/set-aside", {"kind": "payment", "amount": 21000, "about": "Table 3", "refused": "This bill is already paid.", "reason": "Paid at the till"})
        entry = AuditEntry.objects.get(action="offline_set_aside")
        self.assertEqual((entry.subject, entry.reason, entry.details["refused"]), ("Payment without a connection, Table 3, ₹210", "Paid at the till", "This bill is already paid."))
        self.assertEqual(set(Note.objects.values_list("person__role", flat=True)), {Role.MANAGER, Role.OWNER})
        self.refused("check_fields", "offline/set-aside", {"kind": "sale", "amount": 21000, "reason": ""})


class OnceTests(Kept):
    def test_a_wrong_key(self):
        self.refused("check_fields", "sold-out", key="abc")

    def test_the_time_is_never_in_the_future(self):
        now = timezone.now()
        for text in ("", "soon", (now + timedelta(days=3)).isoformat(), "2026-01-01T10:00:00"):
            self.assertAlmostEqual(time_of(text), now, delta=timedelta(seconds=5))
        self.assertEqual(time_of("2026-12-01T10:00:00Z").day, 1)
        self.assertGreater(time_of("0001-01-01T00:00:00+05:00"), now - timedelta(days=401))

    def test_a_fault_undoes_everything(self):
        self.cashier.raise_request_exception = False
        with patch("offline.api.bills.pay", side_effect=RuntimeError("test")):
            self.assertEqual(self.kept("offline/sales", self.sale((self.dal, 1), total=21000)).status_code, 500)
        self.assertEqual((Order.objects.count(), Sent.objects.count()), (0, 0))

    def test_signed_out_it_waits(self):
        key, body = str(uuid.uuid4()), self.sale((self.dal, 1), total=21000)
        self.ok(self.cashier, "post", "sign-out")
        self.refused("signed_out", "offline/sales", body, key=key)
        self.assertFalse(Sent.objects.exists())

    def test_old_keys_go(self):
        self.came("offline/sales", self.sale((self.dal, 1), total=21000))
        Sent.objects.update(at=timezone.now() - timedelta(days=401))
        forget_sent()
        self.assertFalse(Sent.objects.exists())


class SumTests(SimpleTestCase):
    def test_the_same_sums_as_on_a_device(self):
        """web/scripts/check-sums.mjs does these with the program that runs on devices."""
        path = Path(__file__).resolve().parents[3] / "web/scripts/sums.json"
        for row in json.loads(path.read_text()):
            split = "igst" if row["is_igst"] else "cgst_sgst"
            sums = work_out([Item(amount, Decimal(rate)) for amount, rate in row["lines"]], split=split, round_to_rupee=row["round"], inside=row.get("inside", False))
            self.assertEqual((sums.items_total, sum(t.cgst + t.sgst + t.igst for t in sums.taxes), sums.rounding, sums.total), tuple(row["sums"]), row)


class RaceTests(RaceCase):
    def test_sent_twice_at_the_same_moment(self):
        kept = Kept()
        kept.cashier = self.helper.cashier
        body, key = {"prices": kept.pack()["sell"]["prices"], "items": kept.items((MoneyTestCase.dal, 1)), "total": 20000, "method": "upi"}, str(uuid.uuid4())
        clients = [self.helper.client_for(Role.CASHIER) for _ in range(2)]
        self.assertEqual(self.together(*(lambda c=c: kept.kept("offline/sales", body, key=key, client=c) for c in clients)), [200, 200])
        self.assertEqual((Bill.objects.count(), Payment.objects.count()), (1, 1))
