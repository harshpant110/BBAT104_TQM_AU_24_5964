import uuid
from decimal import Decimal

from django.db.models import Sum

from money.tests.base import MoneyTestCase
from people.permissions import Role
from stock.models import Batch, Item, Move, Place, Placed, Supplier


class StockTestCase(MoneyTestCase):
    """Rice in kg, cream in l, bottles by the piece; a cold room and a bar; one supplier."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.fill_stock()

    @classmethod
    def fill_stock(cls):
        cls.cold, cls.bar = Place.objects.create(name="Cold room"), Place.objects.create(name="Bar", position=1)
        cls.farm = Supplier.objects.create(name="Green Farm", gstin="29ABCDE1234F1Z5")
        cls.rice = Item.objects.create(name="Rice", unit="kg", packs=[{"name": "bag", "amount": "25"}], lowest=5, fill_to=50, supplier=cls.farm)
        cls.cream = Item.objects.create(name="Cream", unit="l", place=cls.cold, look_above=2)
        cls.cola = Item.objects.create(name="Cola", unit="piece")
        cls.gravy = Item.objects.create(name="Gravy", unit="kg", is_made=True, keeps_days=2)

    def setUp(self):
        super().setUp()
        self.kitchen_staff = self.client_for(Role.KITCHEN)

    def tearDown(self):
        self.check_books()
        super().tearDown()

    def check_books(self):
        """What must be true whatever happened: see the top of stock/ledger.py."""
        for item in Item.objects.all():
            moved = Move.objects.filter(item=item).aggregate(sum=Sum("amount"))["sum"] or 0
            self.assertEqual(item.on_hand, moved, f"{item}: balance and moves")
            for rows, field in ((Placed.objects.filter(item=item), "amount"), (Batch.objects.filter(item=item), "left")):
                held = rows.aggregate(sum=Sum(field))["sum"] or 0
                self.assertLessEqual(held, max(item.on_hand, 0), f"{item}: {field}")

    def on_hand(self, item):
        return Item.objects.get(pk=item.pk).on_hand

    def goods(self, *lines, client=None, **more):
        """Lines are (item, amount, price) or a dict."""
        rows = [line if isinstance(line, dict) else dict(zip(("item_id", "amount", "price"), (line[0].id, *line[1:]), strict=False)) for line in lines]
        return self.ok(client or self.manager, "post", "stock/deliveries", {"key": str(uuid.uuid4()), "lines": rows, **more})

    def entry(self, kind, lines, client=None, post=True, **more):
        return self.ok(client or self.manager, "post", "stock/entries", self.entry_body(kind, lines, post=post, **more))

    def entry_body(self, kind, lines, post=True, **more):
        rows = [line if isinstance(line, dict) else {"item_id": line[0].id, "amount": str(line[1])} for line in lines]
        return {"key": str(uuid.uuid4()), "kind": kind, "lines": rows, "post": post, **more}

    def recipe(self, thing, *lines, way="recipe", kind="dish", **more):
        rows = [{"item_id": line[0].id, "amount": str(line[1]), "unit": line[2] if len(line) > 2 else ""} for line in lines]
        return self.ok(self.manager, "put", f"stock/recipes/{kind}/{thing.id}", {"way": way, "lines": rows, **more})

    def left_of(self, item, place):
        row = Placed.objects.filter(item=item, place=place).first()
        return row.amount if row else Decimal(0)
