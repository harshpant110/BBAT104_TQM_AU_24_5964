import uuid
from decimal import Decimal

from service.models import MealPart
from stock.models import Item, Move, Sold

from .base import StockTestCase


class RecipeTests(StockTestCase):
    def test_a_paid_dish_takes_its_ingredients_once(self):
        self.goods((self.rice, 10, 10000), (self.cream, 5, 40000))
        self.recipe(self.dal, (self.rice, 200, "g"), (self.cream, 50, "ml"))
        bill = self.issue(self.draft((self.dal, 2)))
        self.assertEqual(self.on_hand(self.rice), 10)  # billed is not paid
        half = self.pay(bill, amount=10000)
        self.assertEqual(self.on_hand(self.rice), 10)
        paid = self.pay(half)
        self.assertEqual((self.on_hand(self.rice), self.on_hand(self.cream)), (Decimal("9.6"), Decimal("4.9")))
        sold = Sold.objects.get()
        self.assertEqual((sold.quantity, sold.way, sold.cost), (2, "recipe", 8000))  # 0.4 kg at ₹100 and 0.1 l at ₹400
        # Taking the payment back and paying again takes nothing twice, and a refund brings nothing back
        self.ok(self.manager, "post", f"bills/{paid['id']}/refunds", self.refund_body(paid["received"], lowers_bill=False))
        self.assertEqual(self.on_hand(self.rice), Decimal("9.6"))
        self.pay(self.ok(self.cashier, "get", f"bills/{paid['id']}"))
        self.assertEqual(self.on_hand(self.rice), Decimal("9.6"))

    def test_a_changed_recipe_does_not_touch_what_was_sold(self):
        self.goods((self.rice, 10, 10000))
        self.recipe(self.dal, (self.rice, 200, "g"))
        self.paid((self.dal, 1))
        self.recipe(self.dal, (self.rice, 500, "g"))
        self.assertEqual(Sold.objects.get().cost, 2000)
        self.assertEqual(self.on_hand(self.rice), Decimal("9.8"))
        self.assertEqual(self.ok(self.manager, "get", "stock/food-cost")["cost"], 2000)

    def test_a_shortage_never_stops_a_sale_and_a_count_puts_it_right(self):
        self.recipe(self.dal, (self.rice, 200, "g"))
        self.assertEqual(self.paid((self.dal, 1))["due"], 0)
        self.assertEqual(self.on_hand(self.rice), Decimal("-0.2"))
        self.assertIsNone(Sold.objects.get().cost)  # nobody knows yet what rice costs
        self.goods({"item_id": self.rice.id, "amount": 1, "price": 10000, "place_id": self.cold.id, "batch_number": "A"})
        self.assertEqual(self.left_of(self.rice, self.cold), Decimal("0.8"))
        self.entry("count", [(self.rice, 1)])
        self.assertEqual(self.on_hand(self.rice), 1)

    def test_options_half_portions_and_set_meals_take_theirs(self):
        self.goods((self.cola, 20, 2000), (self.rice, 10, 10000), (self.cream, 5, 40000))
        self.recipe(self.lassi, (self.cream, 100, "ml"))
        self.recipe(self.large, (self.cream, 50, "ml"), kind="option")
        self.recipe(self.roti, (self.cola, 1), way="item")
        self.dal.half_price = 12000
        self.dal.save()
        self.recipe(self.dal, (self.rice, 200, "g"))
        MealPart.objects.create(meal=self.meal(), dish=self.roti, quantity=2)
        items = [
            {"dish_id": self.lassi.id, "quantity": 2, "options": [self.large.id]}, {"dish_id": self.dal.id, "quantity": 1, "portion": "half"},
            {"dish_id": self.thali.id, "quantity": 3},
        ]  # fmt: skip
        order = self.send(self.open(table=self.t3), items=items)
        self.pay(self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill")))
        self.assertEqual((self.on_hand(self.cream), self.on_hand(self.rice), self.on_hand(self.cola)), (Decimal("4.7"), Decimal("9.9"), 14))

    def meal(self):
        from service.models import Dish

        self.thali = Dish.objects.create(category=self.dal.category, name="Thali", price=30000, food_type="veg", is_meal=True)
        return self.thali

    def test_only_what_really_came_back_goes_into_stock_again(self):
        self.goods({"item_id": self.cola.id, "amount": 10, "price": 2000, "place_id": self.bar.id})
        self.recipe(self.roti, (self.cola, 1), way="item")
        bill = self.paid((self.roti, 3), (self.dal, 1))
        rows = self.ok(self.cashier, "get", f"stock/sold/{bill['order']['id']}")["rows"]
        self.assertEqual([(r["name"], r["quantity"]) for r in rows], [("Roti", 3)])
        body = {"line_id": rows[0]["line_id"], "quantity": 2, "reason": "Bottles still closed"}
        self.assertEqual(self.ok(self.cashier, "post", "stock/came-back", body)["rows"][0]["came_back"], 2)
        self.assertEqual((self.on_hand(self.cola), self.left_of(self.cola, self.bar)), (9, 9))
        self.assertIn("Only 1", self.no("too_much", self.cashier, "post", "stock/came-back", body)["message"])
        self.ok(self.cashier, "post", "stock/came-back", {**body, "quantity": 1})
        self.assertIn("All of these", self.no("too_much", self.cashier, "post", "stock/came-back", body)["message"])
        self.assertEqual(self.ok(self.manager, "get", "stock/food-cost")["cost"], 0)
        self.assertEqual(self.call(self.waiter, "post", "stock/came-back", body).status_code, 403)

    def test_thirds_come_back_without_a_remainder(self):
        self.goods((self.cream, 1, 40000))
        self.recipe(self.dal, (self.cream, "0.333"))
        bill = self.paid((self.dal, 3))
        line = self.ok(self.cashier, "get", f"stock/sold/{bill['order']['id']}")["rows"][0]["line_id"]
        for _ in range(3):
            self.ok(self.manager, "post", "stock/came-back", {"line_id": line, "quantity": 1, "reason": "Not touched"})
        self.assertEqual(self.on_hand(self.cream), 1)

    def test_recipes_never_go_in_a_circle(self):
        base = Item.objects.create(name="Base", unit="kg", is_made=True)
        self.recipe(self.gravy, (base, 1), kind="item", makes=2)
        body = {"way": "recipe", "lines": [{"item_id": self.gravy.id, "amount": 1}]}
        self.assertIn("made of itself", self.no("circle", self.manager, "put", f"stock/recipes/item/{base.id}", body)["message"])
        self.no("circle", self.manager, "put", f"stock/recipes/item/{base.id}", {"way": "recipe", "lines": [{"item_id": base.id, "amount": 1}]})
        self.no("not_made_here", self.manager, "put", f"stock/recipes/item/{self.rice.id}", body)

    def test_costs_come_from_the_recipe_until_it_was_made(self):
        self.goods((self.rice, 10, 10000))
        self.recipe(self.gravy, (self.rice, 1), kind="item", makes=4)
        self.recipe(self.dal, (self.gravy, 200, "g"))
        dish = self.ok(self.manager, "get", "stock/recipes")["dishes"][0]
        self.assertEqual((dish["cost"], dish["share"], dish["margin"]), (500, "2.5", 19500))
        found = self.ok(self.manager, "get", "stock/recipes")
        self.assertEqual([d["way"] for d in found["dishes"]], ["recipe", "", ""])
        self.ok(self.manager, "post", "stock/recipes/not-tracked", {"dish_ids": [self.dal.id, self.roti.id], "option_ids": [self.small.id]})
        found = self.ok(self.manager, "get", "stock/recipes")
        self.assertEqual([d["way"] for d in found["dishes"]], ["recipe", "", "none"])
        self.assertEqual({o["name"]: o["way"] for o in found["options"]}, {"Small": "none", "Large": ""})

    def test_a_recipe_needs_known_items_and_sound_amounts(self):
        path = f"stock/recipes/dish/{self.dal.id}"
        line = {"item_id": self.rice.id, "amount": 1}
        self.no("check_fields", self.manager, "put", path, {"way": "recipe", "lines": []})
        self.no("check_fields", self.manager, "put", path, {"way": "recipe", "lines": [line, line]})
        self.no("check_fields", self.manager, "put", path, {"way": "recipe", "lines": [{**line, "amount": 0}]})
        self.no("check_fields", self.manager, "put", path, {"way": "item", "lines": [line, {**line, "item_id": self.cream.id}]})
        self.no("check_fields", self.manager, "put", path, {"way": "none", "lines": [line]})
        Item.objects.filter(pk=self.rice.pk).update(is_active=False)
        self.no("check_fields", self.manager, "put", path, {"way": "recipe", "lines": [line]})

    def test_the_menu_editor_keeps_the_recipes_of_options(self):
        self.recipe(self.large, (self.cream, 50, "ml"), kind="option")
        groups = [{"name": "Size", "pick_min": 1, "pick_max": 1, "options": [{"name": "Large", "price": 5000}, {"name": "Small", "price": 0}]}]
        body = {"name": "Lassi", "category_id": self.lassi.category_id, "price": 9000, "food_type": "veg", "option_groups": groups}
        self.ok(self.manager, "put", f"menu/dishes/{self.lassi.id}", body)
        self.assertEqual(self.ok(self.manager, "get", f"stock/recipes/option/{self.large.id}")["way"], "recipe")

    def test_a_dish_sold_without_a_choice_is_listed(self):
        self.paid((self.dal, 1))
        self.assertEqual(self.ok(self.manager, "get", "stock/food-cost")["unknown"], ["Dal"])
        self.assertFalse(Move.objects.exists())

    def test_an_order_billed_again_after_a_change_takes_only_what_is_new(self):
        self.goods((self.rice, 10, 10000))
        self.recipe(self.dal, (self.rice, 1))
        paid = self.paid((self.dal, 1))
        self.ok(self.manager, "post", f"bills/{paid['id']}/refunds", self.refund_body(paid["received"], lowers_bill=False))
        self.ok(self.manager, "post", f"bills/{paid['id']}/cancel", {"reason": "One dish was missing"})
        self.ok(self.manager, "post", f"orders/{paid['order']['id']}/send", {"key": str(uuid.uuid4()), "items": self.items((self.dal, 1))})
        self.pay(self.issue(self.ok(self.cashier, "post", f"orders/{paid['order']['id']}/bill")))
        self.assertEqual(self.on_hand(self.rice), 8)
