"""Several recipes for one product, waste that a batch counted already, the stock journal, and what stands beside a recipe."""

from decimal import Decimal

from stock.models import Item, KeptRecipe, Move, Recipe

from .base import StockTestCase


class KeptRecipeTests(StockTestCase):
    def setUp(self):
        super().setUp()
        self.goods((self.rice, 10, 10000), (self.cream, 5, 40000))

    def kept(self):
        return self.ok(self.manager, "get", f"stock/recipes/item/{self.gravy.id}")["kept"]

    def names(self):
        return {(one["name"], one["version"]) for one in self.kept()}, next((one["name"], one["version"]) for one in self.kept() if one["is_used"])

    def test_every_change_is_a_version_and_names_stand_side_by_side(self):
        self.recipe(self.gravy, (self.rice, 1), kind="item", makes=5)
        self.recipe(self.gravy, (self.rice, 1), kind="item", makes=5)  # nothing changed, so no new version
        self.assertEqual(self.names(), ({("Usual", 1)}, ("Usual", 1)))
        self.recipe(self.gravy, (self.rice, 2), kind="item", makes=5)
        self.recipe(self.gravy, (self.rice, 9), (self.cream, 500, "ml"), kind="item", makes=40, name="Big pot")
        self.assertEqual(self.names(), ({("Usual", 1), ("Usual", 2), ("Big pot", 1)}, ("Big pot", 1)))
        first = next(one for one in self.kept() if one["name"] == "Usual" and one["version"] == 1)
        self.assertEqual(first["lines"], [{"item_id": self.rice.id, "amount": "1", "unit": "kg"}])
        self.ok(self.manager, "post", f"stock/recipes/kept/{first['id']}/use")
        self.assertEqual(self.names()[1], ("Usual", 3))  # the old one again is the newest version, so nothing is rewritten
        recipe = Recipe.objects.get(item=self.gravy)
        self.assertEqual((recipe.makes, recipe.lines.get().amount), (5, 1))
        self.no("not_allowed", self.chef, "post", f"stock/recipes/kept/{first['id']}/use")

    def test_a_retired_recipe_can_come_back(self):
        self.recipe(self.gravy, (self.rice, 1), kind="item", makes=5)
        self.recipe(self.gravy, (self.rice, 9), kind="item", makes=40, name="Big pot")
        usual, big = KeptRecipe.objects.get(name="Usual"), KeptRecipe.objects.get(name="Big pot")
        self.ok(self.manager, "post", f"stock/recipes/kept/{big.id}/retire", {"retired": True})
        self.assertEqual(Recipe.objects.get(item=self.gravy).makes, 40)  # still what it is made of, for its cost and its allergens
        self.ok(self.manager, "post", f"stock/recipes/kept/{usual.id}/retire", {"retired": True})
        self.assertTrue(KeptRecipe.objects.get(name="Usual").is_retired)
        self.ok(self.manager, "post", f"stock/recipes/kept/{usual.id}/use")
        self.assertFalse(KeptRecipe.objects.get(name="Usual").is_retired)

    def test_the_list_says_what_runs_short_and_what_is_used(self):
        self.recipe(self.dal, (self.rice, 11))
        self.recipe(self.roti, (self.cream, 1))
        rows = {row["name"]: row for row in self.ok(self.chef, "get", "stock/recipes")["dishes"]}
        self.assertEqual((rows["Dal"]["stock"], rows["Dal"]["uses"], rows["Roti"]["stock"], rows["Lassi"]["uses"]), ("short", ["Rice"], "", []))
        line = self.ok(self.chef, "get", f"stock/recipes/dish/{self.dal.id}")["lines"][0]
        self.assertEqual((line["on_hand"], line["stock"]), ("10.000", "short"))


class JournalTests(StockTestCase):
    def setUp(self):
        super().setUp()
        self.goods((self.rice, 10, 10000), (self.cream, 5, 40000))

    def test_waste_of_a_batch_does_not_leave_the_stock_twice(self):
        entry = self.entry("waste", [(self.rice, 1)], why="trimmings", in_batch=True)
        self.assertTrue(entry["in_batch"] and entry["status"] == "posted")
        self.assertEqual(self.on_hand(self.rice), 10)
        self.ok(self.manager, "post", f"stock/entries/{entry['id']}/undo", {"reason": "Not in the batch"})
        self.assertEqual(self.on_hand(self.rice), 10)
        self.assertFalse(self.entry("correction", [(self.rice, 1)], note="Found", in_batch=True)["in_batch"])

    def test_the_journal_by_reason_shift_item_and_place_and_as_a_file(self):
        self.goods({"item_id": self.cream.id, "amount": 2, "price": 40000, "place_id": self.cold.id})
        self.entry("waste", [(self.rice, 1)], why="spoiled", shift="Evening")
        self.entry("waste", [(self.cream, 1)], why="mistake", shift="Morning", place_id=self.cold.id)
        for query, item in ((f"item_id={self.rice.id}", "Rice"), ("why=mistake", "Cream"), ("shift=evening", "Rice"), (f"place_id={self.cold.id}", "Cream")):
            rows = self.ok(self.manager, "get", f"stock/entries?{query}")["rows"]
            self.assertEqual([line["item"] for row in rows for line in row["lines"]], [item], query)
        file = self.call(self.manager, "get", "stock/entries/file.csv?why=spoiled").content.decode()
        self.assertIn("Rice,1.000,kg", file)
        self.assertIn("-100.00,Spoiled,Evening", file)
        self.assertNotIn("Cream", file)
        self.assertEqual(self.call(self.chef, "get", "stock/entries/file.csv").status_code, 403)

    def test_the_items_file_takes_back_what_it_gave(self):
        self.ok(
            self.manager, "post", "stock/items", {"name": "Lemon", "unit": "kg", "packs": [{"name": "piece", "per": "3"}, {"name": "crate", "amount": "10"}]}
        )
        file = self.call(self.manager, "get", "stock/files/items.csv").content.decode()
        self.assertIn("piece = 1/3; crate = 10", file)
        before = Item.objects.get(name="Lemon").packs
        Item.objects.filter(name="Lemon").update(packs=[])
        self.assertEqual(self.manager.post("/api/stock/file?save=1", file.encode(), content_type="text/csv").status_code, 200)
        self.assertEqual(Item.objects.get(name="Lemon").packs, before)

    def test_the_stock_of_the_first_day_is_no_gain(self):
        text = "Name,Unit,Opening amount,Cost of one\nSugar,kg,10,45.50\n"
        response = self.manager.post("/api/stock/file?save=1", text.encode(), content_type="text/csv")
        self.assertEqual(response.status_code, 200, response.content)
        move = Move.objects.get(item__name="Sugar")
        self.assertEqual((move.kind, move.value), ("opening", Decimal("45500.00")))
        self.assertIsNotNone(next(i for i in self.ok(self.manager, "get", "stock/items")["items"] if i["name"] == "Sugar")["last_at"])
        self.assertEqual(Item.objects.get(name="Sugar").on_hand, 10)
