from datetime import timedelta
from unittest import mock

from django.db import DatabaseError, transaction
from django.test import Client
from django.utils import timezone

from people.permissions import Role
from restaurant.models import Restaurant
from service.models import Dish, Option
from stock.models import Confirmation, Item, Statement, Supplier

from .base import StockTestCase


class AllergenTests(StockTestCase):
    def setUp(self):
        super().setUp()
        self.owner = self.client_for(Role.OWNER)
        self.set_list("milk", "gluten", "nuts")

    def set_list(self, *codes, source="FSSAI labelling rules"):
        return self.ok(self.manager, "put", "allergens/list", {"allergens": codes, "source": source})

    def look(self, thing, client=None):
        return self.ok(client or self.chef, "get", f"allergens/{type(thing).__name__.lower()}/{thing.id}")

    def body(self, thing, more=None, **says):
        versions = self.look(thing)["versions"]
        return {"after": versions[0]["id"] if versions else None, "says": says, "source": "label", **(more or {})}

    def say(self, thing, more=None, client=None, **says):
        return self.ok(client or self.chef, "post", f"allergens/{type(thing).__name__.lower()}/{thing.id}", self.body(thing, more, **says))

    def confirm(self, thing, **more):
        latest = self.look(thing)["versions"][0]["id"]
        return self.ok(self.manager, "post", f"allergens/statements/{latest}/confirm", {"looked": True, **more})

    def on_the_menu(self, name):
        dishes = {d["name"]: d for c in self.ok(Client(), "get", "site/menu")["categories"] for d in c["dishes"]}
        return dishes[name]["allergens"], dishes[name]["may_contain"]

    def later(self, days):
        return mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(days=days))


class SumTests(AllergenTests):
    def test_a_dish_adds_up_its_recipe_down_to_the_last_ingredient(self):
        self.recipe(self.gravy, (self.cream, 1), kind="item", makes=1)
        self.recipe(self.dal, (self.gravy, "0.2"), (self.rice, "0.1"))
        self.say(self.cream, milk="contains", gluten="no", nuts="may")
        self.assertEqual(self.on_the_menu("Dal"), (["milk"], ["nuts"]))
        dal = self.look(self.dal)
        self.assertEqual((dal["state"], dal["contains"], dal["may"], dal["unknown"]), ("adds_up", ["milk"], ["nuts"], ["gluten"]))
        self.assertEqual([(row["name"], row["state"]) for row in dal["made_of"]], [("Rice", "none"), ("Gravy", "adds_up")])

    def test_what_is_missing_is_never_free_of_it(self):
        self.recipe(self.dal, (self.cream, "0.2"), (self.rice, "0.1"))
        everything = {"milk": "no", "gluten": "no", "nuts": "no"}
        self.say(self.cream, **everything)
        self.confirm(self.cream)
        self.assertEqual(self.look(self.dal)["unknown"], ["milk", "gluten", "nuts"])  # nobody said anything about the rice
        self.say(self.rice, **everything)
        self.assertEqual(self.look(self.dal)["unknown"], ["milk", "gluten", "nuts"])  # said, but nobody looked at it
        self.confirm(self.rice)
        self.assertEqual(self.look(self.dal)["unknown"], [])
        self.assertEqual(self.on_the_menu("Dal"), ([], []))  # guests are never told "free of"

    def test_options_add_their_own_and_a_recipe_change_counts_at_once(self):
        self.say(self.large, nuts="contains")
        self.recipe(self.large, (self.cream, "0.1"), kind="option")
        self.say(self.cream, milk="contains")
        self.assertEqual(sorted(Option.objects.get(pk=self.large.pk).allergens), ["milk", "nuts"])
        self.recipe(self.large, (self.rice, "0.1"), kind="option")
        self.assertEqual(Option.objects.get(pk=self.large.pk).allergens, ["nuts"])


class VersionTests(AllergenTests):
    def test_a_new_version_takes_the_place_of_the_old_one_which_stays(self):
        self.say(self.dal, {"proof": "Lot 44"}, milk="contains")
        old = self.body(self.dal, nuts="contains")
        self.say(self.dal, gluten="may")
        self.no("said_already", self.chef, "post", f"allergens/dish/{self.dal.id}", old)
        first, second = reversed(self.look(self.dal, self.owner)["versions"])
        self.assertEqual((first["says"], first["proof"], second["says"]), ({"milk": "contains"}, "Lot 44", {"gluten": "may"}))
        self.assertEqual(self.on_the_menu("Dal"), ([], ["gluten"]))
        for change in (lambda: Statement.objects.filter(pk=first["id"]).update(says={}), lambda: Statement.objects.filter(pk=first["id"]).delete()):
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()

    def test_only_a_manager_confirms_and_only_after_looking(self):
        said = self.say(self.dal, milk="no")
        self.assertEqual((said["state"], said["unknown"][0]), ("new", "milk"))
        path = f"allergens/statements/{said['versions'][0]['id']}/confirm"
        self.no("not_allowed", self.chef, "post", path, {"looked": True})
        self.no("not_allowed", self.owner, "post", path, {"looked": True})
        self.assertEqual(self.call(self.manager, "post", path, {"looked": False}).status_code, 422)
        self.no("check_fields", self.manager, "post", path, {"looked": True, "look_again": str(timezone.localdate() - timedelta(days=1))})
        self.assertFalse(Confirmation.objects.exists())
        done = self.ok(self.manager, "post", path, {"looked": True})
        self.assertEqual((done["state"], done["unknown"]), ("fine", ["gluten", "nuts"]))
        self.say(self.dal, milk="may")
        self.no("said_again", self.manager, "post", path, {"looked": True})

    def test_the_owner_reads_and_waiters_do_not_come_in(self):
        self.ok(self.owner, "get", "allergens")
        self.no("not_allowed", self.owner, "post", f"allergens/dish/{self.dal.id}", self.body(self.dal, milk="no"))
        self.no("not_allowed", self.owner, "put", "allergens/list", {"allergens": [], "source": ""})
        self.no("not_allowed", self.waiter, "get", "allergens")

    def test_a_changed_supplier_recipe_or_name_has_to_be_looked_at_again(self):
        self.say(self.rice, gluten="no", nuts="may")
        self.confirm(self.rice)
        self.assertEqual(self.look(self.rice)["state"], "fine")
        Item.objects.filter(pk=self.rice.pk).update(supplier=Supplier.objects.create(name="Hill Mill"))
        rice = self.look(self.rice)
        self.assertEqual((rice["state"], rice["may"], rice["unknown"]), ("changed", ["nuts"], ["milk", "gluten"]))
        self.assertEqual(self.confirm(self.rice)["state"], "fine")
        self.say(self.dal, milk="contains")
        self.confirm(self.dal)
        self.recipe(self.dal, (self.rice, "0.1"))
        self.assertEqual(self.look(self.dal)["state"], "changed")
        self.assertEqual(self.on_the_menu("Dal"), (["milk"], ["nuts"]))  # what it contains stays visible meanwhile
        self.say(self.large, milk="no")
        self.confirm(self.large)
        Option.objects.filter(pk=self.large.pk).update(name="Very large")
        self.assertEqual(self.look(self.large)["state"], "changed")

    def test_dates_that_pass(self):
        soon, week = (str(timezone.localdate() + timedelta(days=days)) for days in (3, 7))
        self.no("check_fields", self.chef, "post", f"allergens/item/{self.rice.id}", self.body(self.rice, {"holds_until": "2024-01-01"}, milk="no"))
        self.say(self.rice, {"holds_until": week}, milk="contains", nuts="no")
        self.confirm(self.rice, look_again=soon)
        for days, state in ((1, "fine"), (5, "due"), (9, "old")):
            with self.later(days):
                self.manager, self.chef = self.client_for(Role.MANAGER), self.client_for(Role.CHEF)
                rice = self.look(self.rice)
                self.assertEqual((rice["state"], rice["contains"], "nuts" in rice["unknown"]), (state, ["milk"], state != "fine"))
        with self.later(9):
            path = f"allergens/statements/{rice['versions'][0]['id']}/confirm"
            self.no("too_old", self.manager, "post", path, {"looked": True})

    def test_a_deleted_option_leaves_what_was_said(self):
        self.say(self.large, milk="contains")
        self.large.delete()
        kept = Statement.objects.get(name="Large")
        self.assertEqual((kept.option_id, kept.says), (None, {"milk": "contains"}))
        self.ok(self.chef, "get", "allergens")


class ListTests(AllergenTests):
    def test_without_a_list_nothing_is_said_or_shown(self):
        self.say(self.dal, milk="contains")
        self.set_list(source="")
        self.assertEqual(self.on_the_menu("Dal"), ([], []))
        self.assertEqual(self.ok(self.chef, "get", "allergens")["rows"], [])
        self.no("list_changed", self.chef, "post", f"allergens/dish/{self.dal.id}", self.body(self.dal, milk="contains"))
        self.set_list("milk")
        self.assertEqual(self.on_the_menu("Dal"), (["milk"], []))  # it was only out of sight

    def test_the_restaurant_adds_its_own(self):
        self.no("check_fields", self.manager, "put", "allergens/list", {"allergens": ["milk"], "source": ""})
        self.no("check_fields", self.manager, "put", "allergens/list", {"allergens": ["Kiwi", "kiwi"], "source": "Our guests"})
        self.assertEqual(self.set_list("Milk", "Kiwi")["list"], ["milk", "Kiwi"])
        self.say(self.dal, Kiwi="contains")
        self.assertEqual(self.on_the_menu("Dal"), (["Kiwi"], []))
        self.assertEqual(self.call(self.chef, "post", f"allergens/dish/{self.dal.id}", self.body(self.dal, milk="perhaps")).status_code, 422)

    def test_the_list_of_things_has_no_set_meals(self):
        Dish.objects.filter(pk=self.lassi.pk).update(is_meal=True)
        rows = self.ok(self.chef, "get", "allergens")["rows"]
        self.assertNotIn("Lassi", [row["name"] for row in rows])
        self.assertTrue({"Dal", "Rice", "Large"} <= {row["name"] for row in rows})
        self.no("is_meal", self.chef, "post", f"allergens/dish/{self.lassi.id}", self.body(self.lassi, milk="contains"))
