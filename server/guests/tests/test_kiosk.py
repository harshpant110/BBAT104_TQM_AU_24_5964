from datetime import timedelta

from django.test import Client
from django.utils import timezone

from devices import printing
from devices.models import Printer, PrintJob
from guests.kiosk import bursts
from money.models import HappyHour
from people.models import AuditEntry, Staff
from people.permissions import Role
from restaurant.models import Restaurant
from service.models import Dish, Order

from .base import GuestTestCase, key


class KioskTests(GuestTestCase):
    def setUp(self):
        super().setUp()
        self.set("both")
        self.kiosk = Client()  # nobody is signed in there

    def set(self, ways):
        self.settings = self.ok(self.owner, "put", "kiosk", {"kiosk_ways": ways})
        self.code = Restaurant.current().kiosk_code

    def body(self, *wanted, **more):
        items = self.items(*(wanted or [(self.dal, 1)]))
        total = self.ok(self.kiosk, "post", "site/quote", {"items": items, "here": True})["total"]
        return {"key": key(), "kind": "dine_in", "items": items, "total": total, **more}

    def order(self, *wanted, **more):
        return self.ok(self.kiosk, "post", f"site/kiosk/{self.code}/orders", self.body(*wanted, **more))

    def bill(self, order_id):
        return self.issue(self.ok(self.cashier, "post", f"orders/{order_id}/bill"))

    def test_an_order_from_the_kiosk_to_the_paid_bill(self):
        made = self.order((self.dal, 2))
        self.assertEqual((made["total"], made["waits"]), (42000, False))
        order = Order.objects.get()
        self.assertEqual((made["number"], str(order), order.source, order.guest_name), (order.id, f"Order {order.id}, Eat here", "kiosk", ""))
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"][0]["place"], f"Eat here {order.id}")
        row = self.ok(self.cashier, "get", "guest-orders")["orders"][0]
        self.assertEqual((row["id"], row["place"], row["source"], row["is_paid"]), (order.id, "Eat here", "kiosk", False))
        self.pay(self.bill(order.id), 42000)
        self.kitchen("ready")
        order.refresh_from_db()
        self.assertEqual((order.is_paid, order.status), (True, "open"))  # the food is still on the counter
        self.ok(self.cashier, "post", f"orders/{order.id}/serve", {"line_ids": None})
        order.refresh_from_db()
        self.assertEqual(order.status, "closed")

    def test_takeaway_and_which_ways_are_offered(self):
        self.assertEqual(self.ok(self.kiosk, "get", f"site/kiosk/{self.code}")["ways"], ["dine_in", "takeaway"])
        self.order(kind="takeaway")
        self.assertEqual(Order.objects.get().place, "Takeaway")
        self.set("dine_in")
        self.assertEqual(self.ok(self.kiosk, "get", f"site/kiosk/{self.code}")["ways"], ["dine_in"])
        self.no("not_this_way", self.kiosk, "post", f"site/kiosk/{self.code}/orders", self.body(kind="takeaway"))

    def test_the_same_order_twice_is_one(self):
        body = self.body()
        first, second = (self.ok(self.kiosk, "post", f"site/kiosk/{self.code}/orders", body) for _ in range(2))
        self.assertEqual((first, Order.objects.count()), (second, 1))

    def test_a_key_of_another_order_says_nothing_about_it(self):
        self.takeaway(key=(used := key()))
        self.no("try_again", self.kiosk, "post", f"site/kiosk/{self.code}/orders", self.body(key=used))

    def test_the_owner_switches_it_off_or_gives_it_a_new_address(self):
        body, old = self.body(), self.code
        self.assertIn(old, self.settings["link"])
        self.ok(self.owner, "post", "kiosk/new-address")
        self.no("not_found", self.kiosk, "get", f"site/kiosk/{old}")
        self.no("not_found", self.kiosk, "post", f"site/kiosk/{old}/orders", body)
        self.set("")
        self.assertIsNone(self.settings["link"])
        self.no("not_found", self.kiosk, "get", f"site/kiosk/{self.code}")
        self.no("not_found", self.kiosk, "post", f"site/kiosk/{self.code}/orders", body)
        for nobody in (self.manager, self.cashier, self.chef, self.waiter):
            self.no("not_allowed", nobody, "put", "kiosk", {"kiosk_ways": "both"})
        self.assertEqual(list(AuditEntry.objects.filter(action="kiosk_changed").values_list("actor__role", flat=True)), [Role.OWNER] * 3)

    def test_without_an_address_there_is_no_way_in(self):
        Restaurant.objects.update(kiosk_ways="", kiosk_code="")
        self.no("not_found", self.kiosk, "get", "site/kiosk/%20")

    def test_it_waits_for_staff_when_online_orders_do(self):
        self.rules(takeaway_waits=True)
        made = self.order()
        self.assertTrue(made["waits"])
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"], [])
        alert = next(a for a in self.ok(self.cashier, "get", "alerts")["alerts"] if a["kind"] == "guest")
        self.assertEqual((alert["text"], alert["to"]), ("New order from the kiosk", "/guest-orders"))
        ticket = self.ok(self.cashier, "get", "guest-orders")["orders"][0]["ticket_id"]
        self.ok(self.cashier, "post", f"tickets/{ticket}/answer", {"accept": True})
        self.assertEqual(len(self.ok(self.chef, "get", "kitchen")["tickets"]), 1)

    def test_a_declined_order_ends(self):
        self.rules(takeaway_waits=True)
        self.order()
        ticket = self.ok(self.cashier, "get", "guest-orders")["orders"][0]["ticket_id"]
        self.ok(self.cashier, "post", f"tickets/{ticket}/answer", {"accept": False, "reason": "Nobody came to pay"})
        self.assertEqual(Order.objects.get().status, "cancelled")

    def test_it_never_waits_for_an_online_payment(self):
        self.rules(payment_provider="practice")
        self.assertFalse(self.order()["waits"])
        self.assertEqual(Order.objects.get().tickets.get().waits_for, "")

    def test_menu_prices_and_happy_hour(self):
        self.rules(online_price_percent=10)
        HappyHour.objects.create(name="Lunch", percent=50, days=[0, 1, 2, 3, 4, 5, 6], starts="00:00", ends="23:59:59.999999", made_by=Staff.objects.get(role="manager"))
        made = self.order((self.dal, 1))
        self.assertEqual(made["total"], 10500)  # half of 200, with 5% GST
        self.assertEqual(self.bill(made["number"])["figures"]["total"], 10500)
        self.assertEqual(self.basket((self.dal, 1))[1], 23100)  # website takeaway: 10% more, and no happy hour

    def test_what_changed_meanwhile(self):
        body, path = self.body(), f"site/kiosk/{self.code}/orders"
        Dish.objects.filter(pk=self.dal.pk).update(price=30000)
        self.no("total_changed", self.kiosk, "post", path, body)
        Dish.objects.filter(pk=self.dal.pk).update(is_available=False)
        self.no("sold_out", self.kiosk, "post", path, body)
        self.rules(is_paused=True)
        self.no("paused", self.kiosk, "post", path, body)
        self.assertEqual(Order.objects.count(), 0)

    def test_an_order_can_go_to_a_table(self):
        made = self.order()
        self.ok(self.manager, "post", f"orders/{made['number']}/table", {"table_id": self.t3.id})
        self.assertEqual(Order.objects.get().place, "Table 3")

    def test_the_number_is_printed(self):
        printer = Printer.objects.create(name="Kiosk", way="network", address="192.168.1.9:9100", for_kiosk=True)
        made = self.order((self.dal, 2))
        job = PrintJob.objects.get()
        self.assertEqual((job.printer, printing.title(job)), (printer, f"Number of order {made['number']}"))
        said = [str(part) for kind, *what in printing.paper(job).said if kind in ("text", "pair") for part in what[:2]]
        self.assertIn(str(made["number"]), said)
        self.assertEqual(said[said.index("To pay, with taxes") + 1], "₹420")

    def test_many_orders_at_once_warn_the_owner_once_in_half_an_hour(self):
        now, day = timezone.now().replace(minute=0, second=0, microsecond=0), Restaurant.current().day_of()
        made = [self.order()["number"] for _ in range(20)]

        def at(*minutes):
            Order.objects.update(day=day - timedelta(days=5))
            for order_id, minute in zip(made, minutes, strict=False):
                Order.objects.filter(pk=order_id).update(opened_at=now + timedelta(minutes=minute), day=day)
            return [round((moment - now).total_seconds() / 60, 1) for _, moment in bursts(day, day)]

        self.assertEqual(at(*range(9)), [])
        self.assertEqual(at(*(n * 0.6 for n in range(10))), [])  # ten in 5.4 minutes
        self.assertEqual(at(*(n * 0.5 for n in range(10))), [4.5])
        self.assertEqual(at(*(n * 0.5 for n in range(20))), [4.5])  # still the same half hour
        self.assertEqual(at(*(n * 0.5 for n in range(10)), *(35 + n * 0.5 for n in range(10))), [4.5, 39.5])
        news = self.ok(self.owner, "get", "alerts")["alerts"]
        self.assertTrue(any("orders from the kiosk within 5 minutes" in alert["text"] for alert in news))
        self.assertFalse(any("kiosk within" in alert["text"] for alert in self.ok(self.manager, "get", "alerts")["alerts"]))

    def test_reports_know_the_kiosk(self):
        for kind in ("dine_in", "takeaway"):
            self.pay(self.bill(self.order(kind=kind)["number"]))
        today = Restaurant.current().day_of().isoformat()
        for code in ("ways", "tables"):
            found = self.ok(self.owner, "get", f"reports/view/{code}?since={today}&until={today}")
            if code == "ways":
                self.assertEqual({row[0] for row in found["tables"][0]["rows"]}, {"Eat here from the kiosk", "Takeaway from the kiosk"})
            else:
                self.assertEqual(found["tables"][0]["rows"], [])


class AtTheTableTests(GuestTestCase):
    def test_a_table_pays_menu_prices_in_its_basket_too(self):
        self.rules(online_price_percent=10)
        items = self.items((self.dal, 1))
        self.assertEqual(self.ok(self.guest, "post", "site/quote", {"items": items, "here": True})["total"], 21000)
        order = self.at_table()
        self.assertEqual(self.more(order, (self.dal, 1)).json()["sums"]["total"], 21000)
