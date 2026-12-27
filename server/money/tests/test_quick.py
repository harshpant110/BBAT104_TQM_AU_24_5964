import uuid

from money.models import Bill, Payment
from restaurant.models import Restaurant
from service.models import Order

from .base import MoneyTestCase


class QuickOrderTests(MoneyTestCase):
    def quick(self, *wanted, **more):
        return {"key": str(uuid.uuid4()), "kind": "takeaway", "items": self.items(*wanted), **more}

    def test_a_cashier_does_it_all_in_one_go(self):
        body = self.quick((self.dal, 1), kind="dine_in", table_id=self.t3.id, guests=2, method="upi", total=21000)
        self.assertEqual(
            self.ok(self.cashier, "post", "quick-orders/sum", {"items": body["items"]}),
            {"items_total": 20000, "discount": 0, "gst_inside": 0, "gst": 1000, "service_charge": 0, "rounding": 0, "total": 21000, "upi": None},
        )
        Restaurant.objects.update(service_charge_percent=10)  # shown apart from the tax
        sums = self.ok(self.cashier, "post", "quick-orders/sum", {"items": body["items"]})
        self.assertEqual((sums["gst"], sums["service_charge"], sums["total"]), (1000, 2000, 23000))
        Restaurant.objects.update(service_charge_percent=0)
        for _ in range(2):  # a second tap changes nothing
            done = self.ok(self.cashier, "post", "quick-orders", body)
        self.assertEqual((done["bill"]["due"], done["order"]["is_paid"], done["order"]["progress"]["kitchen"]), (0, True, 1))
        self.assertEqual((Order.objects.count(), Bill.objects.count(), Payment.objects.get().method), (1, 1, "upi"))

    def test_nothing_is_left_when_the_price_changed(self):
        self.no("total_changed", self.cashier, "post", "quick-orders", self.quick((self.dal, 1), method="card", total=20000))
        self.assertEqual((Order.objects.count(), Bill.objects.count()), (0, 0))

    def test_never_cash_and_never_a_waiter_with_money(self):
        self.no("check_fields", self.cashier, "post", "quick-orders", self.quick((self.dal, 1), method="cash", total=21000))
        self.no("not_allowed", self.waiter, "post", "quick-orders", self.quick((self.dal, 1), method="upi", total=21000))
        self.no("not_allowed", self.chef, "post", "quick-orders", self.quick((self.dal, 1)))
        self.no("not_your_table", self.waiter, "post", "quick-orders", self.quick((self.dal, 1), kind="dine_in", table_id=self.t2.id))
        sent = self.ok(self.waiter, "post", "quick-orders", self.quick((self.dal, 2)))
        self.assertIsNone(sent["bill"])
        [waiting] = self.ok(self.cashier, "get", "billing")["orders"]
        self.assertFalse(waiting["bill_asked"])  # the waiter sends it to the till when the guests are done

    def test_a_table_with_guests_we_know_and_an_allergy(self):
        from regulars.records import Customer

        known = Customer.objects.create(name="Meera", phone="+919876500001")
        items = [
            {**one, **more}
            for one, more in zip(self.items((self.dal, 1), (self.dal, 1)), [{"seat": 2, "allergy": "Nuts"}, {"allergy": "No chilli"}], strict=True)
        ]
        body = {
            "key": str(uuid.uuid4()),
            "kind": "dine_in",
            "table_id": self.t3.id,
            "guests": 2,
            "guest_phone": "9876500001",
            "items": items,
            "customer_id": known.id,
        }
        self.no("not_allowed", self.waiter, "post", "quick-orders", {**body, "table_id": self.t1.id})
        self.assertEqual(Order.objects.count(), 0)
        order = self.ok(self.manager, "post", "quick-orders", body)["order"]
        self.assertEqual((order["customer"]["name"], order["allergies"]), ("Meera", {"2": "Nuts"}))
        self.assertEqual([line["allergy"] for line in order["tickets"][0]["lines"]], ["Nuts", "No chilli"])
        # A note for the whole table comes on top of what was written on one dish.
        order = self.ok(self.manager, "put", f"orders/{order['id']}/allergies", {"allergies": {"": "Milk", "2": "Nuts"}})
        self.assertEqual([line["allergy"] for line in order["tickets"][0]["lines"]], ["Nuts. Milk", "Milk. No chilli"])
