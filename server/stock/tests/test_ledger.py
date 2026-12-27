import uuid
from decimal import Decimal

from django.db import DatabaseError, transaction

from money.tests.base import RaceCase
from stock.models import Batch, Entry, Item, Move, Place, Placed

from .base import StockTestCase


class ItemTests(StockTestCase):
    def body(self, **more):
        return {"name": "Paneer", "unit": "kg", **more}

    def test_units_and_packs_convert_exactly_or_not_at_all(self):
        self.goods({"item_id": self.rice.id, "amount": 2, "unit": "bag", "price": 125000}, {"item_id": self.rice.id, "amount": 500, "unit": "g", "price": 5})
        self.assertEqual(self.on_hand(self.rice), Decimal("50.5"))
        body = {"key": str(uuid.uuid4()), "lines": [{"item_id": self.rice.id, "amount": 1, "unit": "l"}]}
        self.assertIn("kept in kg", self.no("wrong_unit", self.manager, "post", "stock/deliveries", body)["message"])
        self.no("too_small", self.manager, "post", "stock/deliveries", {**body, "lines": [{"item_id": self.rice.id, "amount": "0.5", "unit": "g"}]})
        self.no("check_fields", self.manager, "post", "stock/deliveries", {**body, "lines": [{"item_id": self.rice.id, "amount": "0.0001"}]})

    def test_names_and_codes_are_unique_and_a_used_unit_stays(self):
        paneer = self.ok(self.manager, "post", "stock/items", self.body(code="P1"))
        self.no("name_taken", self.manager, "post", "stock/items", self.body(name="paneer"))
        self.no("name_taken", self.manager, "post", "stock/items", self.body(name="Other", code="p1"))
        self.no("check_fields", self.manager, "post", "stock/items", self.body(name="Other", packs=[{"name": "kg", "amount": 2}]))
        self.no("check_fields", self.manager, "post", "stock/items", self.body(name="Other", lowest=5, fill_to=2))
        self.ok(self.manager, "put", f"stock/items/{paneer['id']}", self.body(unit="g"))
        self.goods({"item_id": paneer["id"], "amount": 100})
        self.no("check_fields", self.manager, "put", f"stock/items/{paneer['id']}", self.body(unit="kg"))
        # Switched off, not deleted: its history stays
        self.assertFalse(self.ok(self.manager, "put", f"stock/items/{paneer['id']}", self.body(unit="g", is_active=False))["is_active"])
        self.assertNotIn("Paneer", [i["name"] for i in self.ok(self.chef, "get", "stock/items")["items"]])
        self.assertEqual([i["name"] for i in self.ok(self.chef, "get", "stock/items?switched_off=1")["items"]], ["Paneer"])

    def test_the_kitchen_sees_amounts_but_no_costs(self):
        self.goods((self.rice, 10, 9000))
        self.assertEqual(self.ok(self.manager, "get", f"stock/items/{self.rice.id}")["cost"], "9000.0000")
        for client in (self.chef, self.kitchen_staff):
            seen = self.ok(client, "get", f"stock/items/{self.rice.id}")
            self.assertEqual(seen["on_hand"], "10.000")
            self.assertNotIn("cost", seen)
            self.assertNotIn("cost", seen["moves"][0])
            self.assertNotIn("price", self.ok(client, "get", "stock/recipes")["dishes"][0])
            self.assertIsNone(self.ok(client, "get", f"stock/recipes/dish/{self.dal.id}")["price"])
        self.assertIn("cost", self.ok(self.owner, "get", f"stock/items/{self.rice.id}"))

    def test_low_stock_is_news_once_and_again_after_it_was_filled_up(self):
        def news():
            return [a["key"] for a in self.ok(self.chef, "get", "alerts")["alerts"] if a["key"].startswith("low-")]

        self.ok(self.manager, "post", "stock/items", self.body(name="Salt", lowest=2))
        self.assertEqual(news(), [])  # nobody bought any yet
        self.goods((self.rice, 6, 100))
        self.entry("waste", [(self.rice, 1)], why="spoiled")
        first = news()
        self.assertEqual(len(first), 1)
        self.entry("waste", [(self.rice, 1)], why="spoiled")
        self.assertEqual(news(), first)
        self.goods((self.rice, 20, 100))
        self.assertEqual(news(), [])
        self.entry("waste", [(self.rice, 20)], why="spoiled")
        self.assertNotEqual(news(), first)
        self.assertEqual(self.ok(self.manager, "get", "stock/items")["low"], 2)
        self.assertEqual(self.ok(self.waiter, "get", "alerts")["alerts"], [])


class MoveTests(StockTestCase):
    def test_the_average_cost_moves_with_every_delivery(self):
        self.goods((self.rice, 10, 100))
        self.goods((self.rice, 30, 200))
        self.assertEqual(Item.objects.get(pk=self.rice.pk).cost, Decimal("175"))
        self.goods((self.rice, 10))  # without a price: more stock, same cost
        self.assertEqual(Item.objects.get(pk=self.rice.pk).cost, Decimal("175"))

    def test_moves_are_permanent(self):
        self.goods((self.rice, 10, 100))
        for change in (lambda: Move.objects.update(amount=1), lambda: Move.objects.all().delete()):
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()

    def test_a_posted_entry_is_permanent_and_only_goes_to_undone(self):
        self.goods((self.rice, 10, 100))
        entry = Entry.objects.get(pk=self.entry("waste", [(self.rice, 1)], why="spoiled")["id"])
        changes = (
            lambda: Entry.objects.filter(pk=entry.pk).update(note="x"), lambda: Entry.objects.filter(pk=entry.pk).update(status="draft"),
            lambda: entry.lines.update(amount=5), lambda: entry.lines.all().delete(), lambda: entry.delete(),
        )  # fmt: skip
        for change in changes:
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()

    def test_the_batch_to_use_first_is_used_first(self):
        self.goods({"item_id": self.cream.id, "amount": 5, "use_by": "2030-02-01", "batch_number": "B"})
        self.goods({"item_id": self.cream.id, "amount": 5, "use_by": "2030-01-01", "batch_number": "A"})
        self.goods({"item_id": self.cream.id, "amount": 5})
        self.entry("waste", [(self.cream, 7)], why="spoiled")
        self.assertEqual({b.number: b.left for b in Batch.objects.all()}, {"A": 0, "B": 3})
        named = Batch.objects.get(number="B")
        self.entry("waste", [{"item_id": self.cream.id, "amount": 1, "batch_id": named.id}], why="expired")
        self.assertEqual(Batch.objects.get(pk=named.pk).left, 2)
        body = self.entry_body("waste", [{"item_id": self.cream.id, "amount": 3, "batch_id": named.id}], why="expired")
        self.no("not_enough_there", self.manager, "post", "stock/entries", body)

    def test_places_say_where_it_is_and_the_total_stays(self):
        self.goods({"item_id": self.rice.id, "amount": 10, "place_id": self.cold.id}, {"item_id": self.rice.id, "amount": 4})
        move = {"item_id": self.rice.id, "amount": 3, "place_id": self.cold.id, "to_place_id": self.bar.id}
        self.entry("move", [move], client=self.chef)
        self.assertEqual((self.left_of(self.rice, self.cold), self.left_of(self.rice, self.bar), self.on_hand(self.rice)), (7, 3, 14))
        self.entry("move", [{**move, "place_id": None, "amount": 4}])  # what had no place yet
        self.no("not_enough_there", self.manager, "post", "stock/entries", self.entry_body("move", [{**move, "place_id": None, "amount": 1}]))
        self.no("not_enough_there", self.manager, "post", "stock/entries", self.entry_body("move", [{**move, "amount": 8}]))
        self.no("check_fields", self.manager, "post", "stock/entries", self.entry_body("move", [{**move, "to_place_id": self.cold.id}]))
        rows = [{"id": self.bar.id, "name": "Bar"}]
        self.assertIn("still stock in Cold room", self.no("not_empty", self.manager, "put", "stock/places", {"rows": rows})["message"])
        found = self.ok(self.manager, "get", f"stock/moves?place_id={self.bar.id}")["rows"]
        self.assertEqual([row["kind"] for row in found], ["move", "move"])

    def test_waste_leaves_what_has_no_place_first_then_the_usual_place(self):
        self.goods(
            {"item_id": self.cream.id, "amount": 2, "place_id": self.bar.id}, {"item_id": self.cream.id, "amount": 2, "place_id": self.cold.id}, (self.cream, 1)
        )
        self.entry("waste", [(self.cream, 2)], why="spoiled")
        self.assertEqual((self.left_of(self.cream, self.cold), self.left_of(self.cream, self.bar)), (1, 2))

    def test_places_can_swap_names_and_an_empty_one_can_go(self):
        self.ok(self.manager, "put", "stock/places", {"rows": [{"id": self.cold.id, "name": "Bar"}, {"id": self.bar.id, "name": "Cold room"}]})
        places = self.ok(self.manager, "put", "stock/places", {"rows": [{"id": self.bar.id, "name": "Cold room"}, {"name": "Attic"}]})
        self.assertEqual([p["name"] for p in places], ["Cold room", "Attic"])
        self.assertIsNone(Item.objects.get(pk=self.cream.pk).place_id)

    def test_nothing_typed_goes_below_zero(self):
        self.goods((self.rice, 2, 100))
        self.assertIn(
            "Only 2 kg of Rice",
            self.no("not_enough", self.manager, "post", "stock/entries", self.entry_body("waste", [(self.rice, 3)], why="spoiled"))["message"],
        )
        self.no("not_enough", self.manager, "post", "stock/entries", self.entry_body("correction", [(self.rice, -3)], note="Spilled"))
        self.assertFalse(Entry.objects.exists())  # all or nothing: not even the draft is there

    def test_moves_can_be_searched_and_downloaded(self):
        self.goods((self.rice, 2, 100), (self.cream, 1, 5000))
        self.entry("waste", [(self.cream, 1)], why="spoiled")
        self.assertEqual(len(self.ok(self.chef, "get", "stock/moves")["rows"]), 3)
        self.assertEqual([m["item"] for m in self.ok(self.chef, "get", "stock/moves?kind=waste")["rows"]], ["Cream"])
        self.assertEqual(self.ok(self.chef, "get", f"stock/moves?item_id={self.rice.id}&since=2021-01-01&until=2021-02-01")["rows"], [])
        for what in ("moves", "report", "waste", "shopping", "items", "empty"):
            for kind in ("csv", "xlsx"):
                self.assertEqual(self.call(self.manager, "get", f"stock/files/{what}.{kind}").status_code, 200, what)
        text = self.call(self.manager, "get", "stock/files/moves.csv").content.decode("utf-8-sig")
        self.assertIn("Cream", text)
        self.assertEqual(self.call(self.manager, "get", "stock/files/secrets.csv").status_code, 404)
        self.assertEqual(self.call(self.manager, "get", "stock/files/moves.exe").status_code, 404)


class StockRaceTests(RaceCase):
    def setUp(self):
        super().setUp()
        StockTestCase.fill_stock.__func__(StockTestCase)
        self.stock = StockTestCase()
        StockTestCase.setUp(self.stock)

    def test_two_deliveries_at_once_lose_nothing(self):
        def goods(price):
            body = {"key": str(uuid.uuid4()), "lines": [{"item_id": self.stock.rice.id, "amount": 10, "price": price, "place_id": self.stock.cold.id}]}
            return lambda: self.stock.call(self.stock.manager, "post", "stock/deliveries", body)

        self.assertEqual(self.together(goods(100), goods(300), goods(200)), [200, 200, 200])
        self.assertEqual(self.stock.on_hand(self.stock.rice), 30)
        self.assertEqual(Item.objects.get(pk=self.stock.rice.pk).cost, 200)
        self.assertEqual(Placed.objects.get().amount, 30)
        self.stock.check_books()

    def test_posting_twice_moves_once(self):
        self.stock.goods((self.stock.rice, 10, 100))
        draft = self.stock.entry("waste", [(self.stock.rice, 4)], post=False, why="spoiled")
        post = lambda: self.stock.call(self.stock.manager, "post", f"stock/entries/{draft['id']}/post")  # noqa: E731
        self.assertEqual(self.together(post, post, post), [200, 200, 200])
        self.assertEqual(self.stock.on_hand(self.stock.rice), 6)

    def test_the_last_of_an_item_can_be_wasted_only_once(self):
        self.stock.goods((self.stock.rice, 3, 100))
        waste = [
            lambda body=self.stock.entry_body("waste", [(self.stock.rice, 2)], why="spoiled"): self.stock.call(
                self.stock.manager, "post", "stock/entries", body
            )
            for _ in range(2)
        ]
        self.assertEqual(self.together(*waste), [200, 409])
        self.assertEqual(self.stock.on_hand(self.stock.rice), 1)


class OtherUnitTests(StockTestCase):
    def test_a_kilo_can_be_so_many_pieces(self):
        body = {
            "name": "Lemon",
            "unit": "kg",
            "lowest": "2",
            "place_name": "Walk-in fridge",
            "packs": [{"name": "piece", "per": "3"}, {"name": "crate", "amount": "10"}],
        }
        lemon = self.ok(self.manager, "post", "stock/items", body)
        self.assertEqual(Place.objects.get(pk=lemon["place_id"]).name, "Walk-in fridge")
        self.goods(
            {"item_id": lemon["id"], "amount": "3", "unit": "piece", "price": 1000},
            {"item_id": lemon["id"], "amount": "1", "unit": "crate", "price": 9000, "batch_number": "B"},
        )
        self.assertEqual(Item.objects.get(pk=lemon["id"]).on_hand, 11)
        self.ok(self.manager, "post", "stock/items", body | {"name": "Lime", "place_name": "walk-in fridge"})
        self.assertEqual(Place.objects.filter(name__iexact="walk-in fridge").count(), 1)
        self.no("check_fields", self.manager, "post", "stock/items", body | {"name": "Plum", "packs": [{"name": "g", "per": "1000"}]})
        self.no("check_fields", self.manager, "post", "stock/items", body | {"name": "Plum", "packs": [{"name": "box"}]})
