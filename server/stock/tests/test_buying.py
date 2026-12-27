import io
import time
import uuid
from datetime import timedelta
from decimal import Decimal
from unittest import mock

from django.db import DatabaseError, transaction
from django.utils import timezone

from books.models import BankLine
from money.tests.base import RaceCase
from people.permissions import Role
from stock.models import InvoicePayment, Item, Purchase, Supplier

from .base import StockTestCase


class BuyingTests(StockTestCase):
    def line(self, item=None, amount=10, price=100, **more):
        return {"item_id": (item or self.rice).id, "amount": amount, "price": price, **more}

    def order(self, *lines, sent=True, **more):
        made = self.ok(self.manager, "post", "stock/purchases", {"supplier_id": self.farm.id, "lines": lines or [self.line()], **more})
        return self.ok(self.manager, "post", f"stock/purchases/{made['id']}/move", {"to": "sent"}) if sent else made

    def invoice(self, total=100000, number="GF-1", **more):
        body = {"supplier_id": self.farm.id, "number": number, "day": "2026-01-10", "total": total, **more}
        return self.ok(self.manager, "post", "stock/invoices", body)

    def pay_body(self, amount, way="upi", **more):
        return {"key": str(uuid.uuid4()), "amount": amount, "way": way, **more}


class RequestTests(BuyingTests):
    def test_the_kitchen_asks_the_manager_approves_and_it_is_ordered(self):
        asked = self.ok(self.chef, "post", "stock/wanted", {"key": str(uuid.uuid4()), "is_urgent": True, "lines": [self.line(), self.line(self.cream)]})
        self.assertIn("urgent", next(a["text"] for a in self.ok(self.manager, "get", "alerts")["alerts"] if a["key"].startswith("wanted-")))
        self.assertEqual(self.ok(self.kitchen_staff, "get", "stock/wanted")["rows"], [])  # everyone sees their own
        self.assertEqual(self.call(self.chef, "post", f"stock/wanted/{asked['id']}/decide", {"approve": True}).status_code, 403)
        ids = [line["id"] for line in asked["lines"]]
        body = {"supplier_id": self.farm.id, "lines": [self.line()], "wanted_line_ids": ids[:1]}
        self.no("not_approved", self.manager, "post", "stock/purchases", body)
        self.ok(self.manager, "post", f"stock/wanted/{asked['id']}/decide", {"approve": True})
        self.no("already_decided", self.manager, "post", f"stock/wanted/{asked['id']}/decide", {"approve": False, "note": "No, wait"})
        first = self.ok(self.manager, "post", "stock/purchases", body)
        self.assertEqual(self.ok(self.chef, "get", "stock/wanted")["rows"][0]["status"], "approved")  # cream is still to order
        self.ok(self.manager, "post", "stock/purchases", {**body, "lines": [self.line(self.cream)], "wanted_line_ids": ids[1:]})
        self.assertEqual(self.ok(self.chef, "get", "stock/wanted")["rows"][0]["status"], "ordered")
        self.ok(self.manager, "post", f"stock/purchases/{first['id']}/move", {"to": "cancelled"})
        self.assertEqual(self.ok(self.chef, "get", "stock/wanted")["rows"][0]["status"], "approved")  # it can be ordered again

    def test_a_refusal_says_why(self):
        asked = self.ok(self.chef, "post", "stock/wanted", {"key": str(uuid.uuid4()), "lines": [self.line()]})
        self.ok(self.manager, "post", f"stock/wanted/{asked['id']}/decide", {"approve": False, "note": "We have enough"})
        self.assertIn("We have enough", next(a["text"] for a in self.ok(self.chef, "get", "alerts")["alerts"] if a["key"].startswith("answered-")))

    def test_offers_are_compared_per_unit_and_one_becomes_an_order(self):
        offer = {"supplier_id": self.farm.id, "lines": [self.line(amount=2, unit="bag", price=250000)]}
        self.no("check_fields", self.manager, "post", "stock/offers", {**offer, "lines": [self.line(price=None)]})
        late = self.ok(self.manager, "post", "stock/offers", {**offer, "holds_until": "2024-01-01"})
        good = self.ok(self.manager, "post", "stock/offers", offer)
        self.assertEqual(Decimal(good["lines"][0]["each"]), 10000)
        self.no("too_late", self.manager, "post", f"stock/offers/{late['id']}/accept", {})
        order = self.ok(self.manager, "post", f"stock/offers/{good['id']}/accept", {})
        self.assertEqual((order["status"], order["value"], order["lines"][0]["unit"]), ("draft", 500000, "bag"))
        self.no("already_decided", self.manager, "post", f"stock/offers/{good['id']}/accept", {})
        self.ok(self.manager, "post", f"stock/offers/{late['id']}/close", {})
        self.assertEqual(self.ok(self.manager, "get", "stock/offers?closed=false"), [])
        self.assertEqual([row["purchase_id"] for row in self.ok(self.manager, "get", "stock/offers")], [order["id"], None])


class PurchaseTests(BuyingTests):
    def test_an_order_takes_only_allowed_steps(self):
        draft = self.order(sent=False)
        path = f"stock/purchases/{draft['id']}"
        self.no("wrong_state", self.manager, "post", f"{path}/move", {"to": "received"})
        body = {"supplier_id": self.farm.id, "lines": [self.line(amount=5)]}
        self.assertEqual(self.ok(self.manager, "put", path, body)["lines"][0]["amount"], "5.000")
        self.ok(self.manager, "post", f"{path}/move", {"to": "sent"})
        self.no("not_a_draft", self.manager, "put", path, body)
        self.ok(self.manager, "post", f"{path}/move", {"to": "cancelled", "reason": "Too late"})
        self.no("wrong_state", self.manager, "post", f"{path}/move", {"to": "sent"})
        goods = {"key": str(uuid.uuid4()), "purchase_id": draft["id"], "lines": [self.line()]}
        self.no("wrong_state", self.manager, "post", "stock/deliveries", goods)

    def test_partial_deliveries_add_up(self):
        order = self.order(self.line(amount=10), self.line(self.cream, 4, 400))
        rice, cream = (line["id"] for line in order["lines"])
        first = self.goods(self.line(amount=6, order_line_id=rice), purchase_id=order["id"])
        self.assertEqual(first["supplier_id"], self.farm.id)
        read = lambda: self.ok(self.manager, "get", f"stock/purchases/{order['id']}")  # noqa: E731
        self.assertEqual((read()["status"], read()["lines"][0]["received"]), ("partly", "6.000"))
        self.goods(self.line(amount=4, order_line_id=rice), self.line(self.cream, 4, 400, order_line_id=cream), purchase_id=order["id"])
        self.assertEqual((read()["status"], self.on_hand(self.rice), len(read()["deliveries"])), ("received", 10, 2))
        other = self.order(self.line(amount=1))
        body = {"key": str(uuid.uuid4()), "purchase_id": other["id"], "lines": [self.line(order_line_id=rice)]}
        self.no("check_fields", self.manager, "post", "stock/deliveries", body)

    def test_an_order_can_end_with_less(self):
        order = self.order(self.line(amount=10))
        self.goods(self.line(amount=6, order_line_id=order["lines"][0]["id"]), purchase_id=order["id"])
        self.no("wrong_state", self.manager, "post", f"stock/purchases/{order['id']}/move", {"to": "cancelled", "reason": "The rest"})
        self.assertEqual(
            self.ok(self.manager, "post", f"stock/purchases/{order['id']}/move", {"to": "received", "reason": "No more coming"})["status"], "received"
        )

    def test_the_same_delivery_sent_twice_comes_in_once(self):
        body = {"key": str(uuid.uuid4()), "lines": [self.line()]}
        for _ in range(2):
            self.ok(self.manager, "post", "stock/deliveries", body)
        self.assertEqual(self.on_hand(self.rice), 10)

    def test_a_supplier_is_switched_off_not_deleted(self):
        body = {"name": "Green Farm", "is_active": False}
        self.ok(self.manager, "put", f"suppliers/{self.farm.id}", body)
        self.no("switched_off", self.manager, "post", "stock/purchases", {"supplier_id": self.farm.id, "lines": [self.line()]})
        self.no("name_taken", self.manager, "post", "suppliers", {"name": "green farm"})
        self.no("check_fields", self.manager, "post", "suppliers", {"name": "Other", "gstin": "NOPE"})


class InvoiceTests(BuyingTests):
    def test_an_invoice_is_paid_in_parts_and_never_too_much(self):
        invoice = self.invoice(100000)
        path = f"stock/invoices/{invoice['id']}"
        body = self.pay_body(60000)
        for _ in range(2):  # a double tap pays once
            self.assertEqual(self.ok(self.manager, "post", f"{path}/pay", body)["left"], 40000)
        self.assertIn("₹400", self.no("too_much", self.manager, "post", f"{path}/pay", self.pay_body(40001))["message"])
        self.no("has_payments", self.manager, "post", f"{path}/cancel", {"reason": "Wrong one"})
        payment = InvoicePayment.objects.get()
        with self.assertRaises(DatabaseError), transaction.atomic():
            InvoicePayment.objects.update(amount=1)
        back = {"key": str(uuid.uuid4()), "reason": "Paid another one"}
        self.assertEqual(self.ok(self.manager, "post", f"stock/invoice-payments/{payment.id}/take-back", back)["left"], 100000)
        self.no("already_decided", self.manager, "post", f"stock/invoice-payments/{payment.id}/take-back", {**back, "key": str(uuid.uuid4())})
        self.assertTrue(self.ok(self.manager, "post", f"{path}/cancel", {"reason": "Wrong one"})["is_cancelled"])
        self.no("cancelled", self.manager, "post", f"{path}/pay", self.pay_body(1))
        self.invoice(5000)  # the number is free again

    def test_an_invoice_number_counts_once_per_supplier(self):
        self.invoice(number="GF-1")
        body = {"supplier_id": self.farm.id, "number": "gf-1", "day": "2026-01-10", "total": 5}
        self.no("there_already", self.manager, "post", "stock/invoices", body)
        self.no("check_fields", self.manager, "post", "stock/invoices", {**body, "number": "2", "gst": 6})
        self.no("check_fields", self.manager, "post", "stock/invoices", {**body, "number": "2", "due": "2026-01-01"})

    def test_an_invoice_can_come_with_the_goods_or_after_them(self):
        with_it = self.goods(self.line(), supplier_id=self.farm.id, invoice={"number": "A", "day": "2026-01-10", "total": 1000})
        self.assertEqual(with_it["invoice"], "A")
        later = self.goods(self.line(), supplier_id=self.farm.id)
        self.invoice(1200, "B", delivery_ids=[later["id"]])
        body = {"supplier_id": self.farm.id, "number": "C", "day": "2026-01-10", "total": 5, "delivery_ids": [later["id"]]}
        self.no("other_delivery", self.manager, "post", "stock/invoices", body)
        papers = self.ok(self.manager, "get", "stock/price-check?since=2026-01-01&until=2026-01-31")["invoices"]
        self.assertEqual({p["number"]: p["difference"] for p in papers}, {"A": 0, "B": 200})

    def test_goods_that_go_back_lower_the_open_invoice(self):
        goods = self.goods(self.line(amount=10, price=1000), supplier_id=self.farm.id, invoice={"number": "A", "day": "2026-01-10", "total": 10000})
        path, line = f"stock/deliveries/{goods['id']}/send-back", goods["lines"][0]["id"]
        body = {"key": str(uuid.uuid4()), "reason": "Wet bags", "lines": [{"line_id": line, "amount": 4}]}
        for _ in range(2):
            done = self.ok(self.manager, "post", path, body)
        self.assertEqual((self.on_hand(self.rice), done["returns"][0]["value"], done["lines"][0]["went_back"]), (6, 4000, "4.000"))
        self.assertEqual(self.ok(self.manager, "get", f"stock/invoices/{goods['invoice_id']}")["left"], 6000)
        self.assertIn(
            "At most 6 kg",
            self.no("check_fields", self.manager, "post", path, {**body, "key": str(uuid.uuid4()), "lines": [{"line_id": line, "amount": 7}]})["message"],
        )

    def test_goods_that_were_paid_become_credit_for_the_next_invoice(self):
        goods = self.goods(self.line(amount=10, price=1000), supplier_id=self.farm.id, invoice={"number": "A", "day": "2026-01-10", "total": 10000})
        self.ok(self.manager, "post", f"stock/invoices/{goods['invoice_id']}/pay", self.pay_body(8000))
        body = {"key": str(uuid.uuid4()), "reason": "Wet bags", "lines": [{"line_id": goods["lines"][0]["id"], "amount": 5}]}
        self.assertEqual(self.ok(self.manager, "post", f"stock/deliveries/{goods['id']}/send-back", body)["returns"][0]["off_invoice"], 2000)
        figures = self.ok(self.manager, "get", "suppliers")[0]
        self.assertEqual((figures["owed"], figures["credit"], figures["spent"]), (0, 3000, 5000))
        self.assertEqual([(row["value"], row["credit"]) for row in self.ok(self.manager, "get", "stock/returns")], [(5000, 3000)])
        nxt = self.invoice(5000, "B")
        self.assertIn("credit", [way["value"] for way in nxt["ways"]])
        self.no("too_much", self.manager, "post", f"stock/invoices/{nxt['id']}/pay", self.pay_body(3001, "credit"))
        self.assertEqual(self.ok(self.manager, "post", f"stock/invoices/{nxt['id']}/pay", self.pay_body(3000, "credit"))["left"], 2000)
        self.assertEqual(self.ok(self.manager, "get", "suppliers")[0]["credit"], 0)
        self.assertEqual(self.ok(self.manager, "get", "stock/returns")[0]["credit"], 0)

    def test_a_return_takes_its_price_out_of_the_average(self):
        self.goods(self.line(amount=10, price=100))
        dear = self.goods(self.line(amount=10, price=300))
        body = {"key": str(uuid.uuid4()), "reason": "Too dear", "lines": [{"line_id": dear["lines"][0]["id"], "amount": 10}]}
        self.ok(self.manager, "post", f"stock/deliveries/{dear['id']}/send-back", body)
        self.assertEqual(Item.objects.get(pk=self.rice.pk).cost, 100)

    def test_pasted_text_fills_the_fields(self):
        text = """Green Farm Pvt Ltd   GSTIN: 29ABCDE1234F1Z5
            Bill to: Test Kitchen  27AAPFU0939F1ZV
            Tax Invoice No: GF/2026/118      Invoice Date: 05-Jan-2026     Due Date: 20/01/2026
            Rice 2 bags   2,500.00
            Subtotal 2,500.00
            CGST @2.5%  62.50
            SGST @2.5%  62.50
            Grand Total: ₹2,625.00"""
        found = self.ok(self.manager, "post", "stock/invoices/read", {"text": text})
        wanted = {"supplier_id": self.farm.id, "number": "GF/2026/118", "day": "2026-01-05", "due": "2026-01-20", "total": 262500, "gst": 12500}
        self.assertEqual(found, wanted)
        nothing = self.ok(self.manager, "post", "stock/invoices/read", {"text": "Hello there"})
        self.assertEqual(set(nothing.values()) - {None, "", 0}, set())
        began = time.monotonic()  # the text of a PDF can have very long gaps
        gaps = self.ok(self.manager, "post", "stock/invoices/read", {"text": "Invoice" + " " * 9000 + "\n" * 9000 + "Total: 1,200.00"})
        self.assertEqual(gaps["total"], 120000)
        self.assertLess(time.monotonic() - began, 2)

    def test_a_payment_on_the_bank_statement_is_not_taken_back(self):
        invoice = self.invoice(100000)
        self.ok(self.manager, "post", f"stock/invoices/{invoice['id']}/pay", self.pay_body(60000, "bank"))
        payment = InvoicePayment.objects.get()
        line = BankLine.objects.create(day=payment.day, text="GREEN FARM", amount=-60000, payment=payment, nth=1)
        path, body = f"stock/invoice-payments/{payment.id}/take-back", {"key": str(uuid.uuid4()), "reason": "Paid another one"}
        self.no("on_statement", self.manager, "post", path, body)
        self.ok(self.owner, "post", f"bank/{line.id}/set-aside", {"aside": False})
        self.assertEqual(self.ok(self.manager, "post", path, body)["left"], 100000)


class FigureTests(BuyingTests):
    def test_a_price_that_rises_stands_out(self):
        self.goods(self.line(price=100))
        order = self.order(self.line(price=100))
        self.goods(self.line(price=104, order_line_id=order["lines"][0]["id"]), purchase_id=order["id"])
        self.goods(self.line(amount=1, unit="bag", price=2900))  # ₹1.16 a kilo
        rows = self.ok(self.manager, "get", "stock/price-check")["rows"]
        self.assertEqual([(r["paid"], r["rise"], r["stands_out"]) for r in rows], [("116.00", "11.5", True), ("104.00", "4.0", False), ("100.00", None, False)])
        self.assertEqual([r["stands_out"] for r in self.ok(self.manager, "get", "stock/price-check?percent=3")["rows"]], [True, True, False])

    def test_goods_after_midnight_belong_to_the_evening_before(self):
        night = (timezone.localtime() + timedelta(days=2)).replace(hour=1, minute=30)
        with mock.patch("django.utils.timezone.now", return_value=night):
            self.manager = self.client_for(Role.MANAGER)
            goods = self.goods(self.line(price=100))
            self.assertEqual(goods["day"], str(night.date() - timedelta(days=1)))
            self.assertEqual(len(self.ok(self.manager, "get", "stock/price-check")["rows"]), 1)

    def test_the_shopping_list(self):
        self.goods(self.line(amount=6, price=100), self.line(self.cream, 9, 400), self.line(self.cola, 100, 20))
        self.assertEqual(self.ok(self.manager, "get", "stock/shopping-list")["rows"], [])
        self.entry("waste", [(self.rice, 2)], why="spoiled")  # 4 left, 5 is the lowest
        self.entry("waste", [(self.cream, "8.5")], why="spoiled")  # half a litre left, for under two days at this pace
        rows = {r["item"]: r for r in self.ok(self.manager, "get", "stock/shopping-list")["rows"]}
        self.assertEqual({name: r["why"] for name, r in rows.items()}, {"Rice": "low", "Cream": "runs_out"})
        self.assertEqual((rows["Rice"]["buy"], rows["Rice"]["supplier"], rows["Rice"]["last_price"]), ("46.000", "Green Farm", 100))
        self.order(self.line(amount=46))
        self.assertEqual([r["item"] for r in self.ok(self.manager, "get", "stock/shopping-list")["rows"]], ["Cream"])

    def test_how_a_supplier_does(self):
        today = timezone.localdate()
        order = self.order(self.line(amount=10, price=100), expected=str(today))
        self.goods(self.line(amount=10, order_line_id=order["lines"][0]["id"]), purchase_id=order["id"])
        late = self.order(self.line(amount=1), expected="2026-01-01")
        self.goods(self.line(amount=1, order_line_id=late["lines"][0]["id"]), purchase_id=late["id"])
        self.invoice(700)
        figures = self.ok(self.manager, "get", "suppliers")[0]
        self.assertEqual([figures[k] for k in ("orders", "spent", "on_time", "days", "owed")], [2, 1100, 50, 0, 700])


class FileTests(BuyingTests):
    def upload(self, text, **query):
        path = "/api/stock/file" + ("?" + "&".join(f"{k}={v}" for k, v in query.items()) if query else "")
        return self.manager.post(path, io.BytesIO(text.encode()).read(), content_type="application/octet-stream")

    TEXT = "Name,Unit,Lowest amount,Packs,Usual supplier,Opening amount,Cost of one\nSugar,kgs,2,bag = 50,Green Farm,10,45.50\nRice,,8,,,99,\nOil,barrel,,,,,\n"

    def test_a_file_is_looked_at_before_it_is_taken_over(self):
        looked = self.upload(self.TEXT).json()
        self.assertEqual([r["what"] for r in looked["rows"]], ["new", "change", "problem"], looked)
        self.assertFalse(Item.objects.filter(name="Sugar").exists())
        self.assertEqual(self.upload(self.TEXT, save=1).json()["code"], "has_problems")
        self.assertEqual(self.upload(self.TEXT, save=1, skip_problems=1).json()["new"], 1)
        sugar = Item.objects.get(name="Sugar")
        self.assertEqual((sugar.on_hand, sugar.cost, sugar.supplier_id, sugar.lowest), (10, 4550, self.farm.id, 2))
        self.assertEqual((self.on_hand(self.rice), Item.objects.get(pk=self.rice.pk).lowest), (99, 8))
        # The second time the item has a history, so its amount stays
        again = self.upload("Name,Opening amount\nSugar,500\n", save=1).json()
        self.assertIn("count it instead", again["rows"][0]["text"])
        self.assertEqual(self.on_hand(sugar), 10)

    def test_the_download_can_be_read_back_without_changes(self):
        self.goods(self.line())
        text = self.call(self.manager, "get", "stock/files/items.csv").content.decode("utf-8-sig")
        self.assertEqual({r["what"] for r in self.upload(text).json()["rows"]}, {"same"})


class BuyingRaceTests(RaceCase):
    def setUp(self):
        super().setUp()
        StockTestCase.fill_stock.__func__(StockTestCase)
        self.stock = BuyingTests()
        StockTestCase.setUp(self.stock)
        self.stock.farm = Supplier.objects.get()

    def test_two_people_cannot_pay_one_invoice_twice(self):
        invoice = self.stock.invoice(1000)
        pay = [lambda body=self.stock.pay_body(700): self.stock.call(self.stock.manager, "post", f"stock/invoices/{invoice['id']}/pay", body) for _ in range(2)]
        self.assertEqual(self.together(*pay), [200, 409])

    def test_two_deliveries_on_one_order_at_once(self):
        order = self.stock.order(self.stock.line(amount=10))
        line = order["lines"][0]["id"]
        goods = [
            lambda body={"key": str(uuid.uuid4()), "purchase_id": order["id"], "lines": [self.stock.line(amount=5, order_line_id=line)]}:
            self.stock.call(self.stock.manager, "post", "stock/deliveries", body)
            for _ in range(2)
        ]  # fmt: skip
        self.assertEqual(self.together(*goods), [200, 200])
        self.assertEqual((Purchase.objects.get().status, self.stock.on_hand(self.stock.rice)), ("received", 10))
