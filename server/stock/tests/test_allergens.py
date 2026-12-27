from datetime import timedelta
from unittest import mock

from django.db import DatabaseError, transaction
from django.test import Client
from django.utils import timezone

from people.models import Staff
from people.permissions import Role
from service.models import Dish, MealPart, Option
from stock.allergens import keep_watch
from stock.models import Confirmation, Item, Statement, Supplier

from .base import StockTestCase


class AllergenTests(StockTestCase):
    def setUp(self):
        super().setUp()
        self.owner = self.client_for(Role.OWNER)
        self.set_list("milk", "gluten", "nuts")

    def list_body(self, *codes, enabled=True, source="FSSAI labelling rules"):
        return {
            "enabled": enabled,
            "allergens": [{"code": code, "name": {"kiwi": "Kiwi fruit"}.get(code, code.title())} for code in codes],
            "source": source,
            "version": self.ok(self.manager, "get", "allergens")["settings"]["version"],
        }

    def set_list(self, *codes, **more):
        return self.ok(self.manager, "put", "allergens/list", self.list_body(*codes, **more))

    def look(self, thing, client=None):
        return self.ok(client or self.chef, "get", f"allergens/{type(thing).__name__.lower()}/{thing.id}")

    def body(self, thing, more=None, **says):
        versions = self.look(thing)["versions"]
        source = {"reference": "Label of lot 44", "evidence_date": str(timezone.localdate()), "says": says, **(more or {})}
        return {"after": versions[0]["id"] if versions else None, "scope": "The whole product", "sources": [source]}

    def say(self, thing, more=None, client=None, **says):
        return self.ok(client or self.chef, "post", f"allergens/{type(thing).__name__.lower()}/{thing.id}", self.body(thing, more, **says))

    def confirm(self, thing, **more):
        now = self.look(thing)
        return self.ok(self.manager, "post", f"allergens/statements/{now['versions'][0]['id']}/confirm", {"looked": True, "seen": now["seen"], **more})

    def on_the_menu(self, name):
        dishes = {d["name"]: d for c in self.ok(Client(), "get", "site/menu")["categories"] for d in c["dishes"]}
        return dishes[name]["allergens"], dishes[name]["may_contain"]

    def later(self, days):
        return mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(days=days))


NOTHING = {"milk": "no", "gluten": "no", "nuts": "no"}


class SumTests(AllergenTests):
    def test_a_dish_adds_up_its_recipe_down_to_the_last_ingredient(self):
        self.recipe(self.gravy, (self.cream, 1), kind="item", makes=1)
        self.recipe(self.dal, (self.gravy, "0.2"), (self.rice, "0.1"))
        self.say(self.cream, milk="contains", gluten="no", nuts="may")
        self.assertEqual(self.on_the_menu("Dal"), (["milk"], ["nuts"]))
        dal = self.look(self.dal)
        self.assertEqual((dal["state"], dal["contains"], dal["may"], dal["unknown"]), ("pending", ["milk"], ["nuts"], ["gluten"]))
        self.assertEqual({row["name"] for row in dal["made_of"]}, {"Rice", "Gravy"})
        self.assertTrue({"Dal: No declaration", "Rice: No declaration", "Cream: Declaration or composition needs review"} <= set(dal["why"]))

    def test_what_is_missing_is_never_free_of_it(self):
        self.recipe(self.dal, (self.cream, "0.2"), (self.rice, "0.1"))
        for thing in (self.cream, self.rice, self.dal):
            self.assertEqual(self.look(self.dal)["unknown"], ["milk", "gluten", "nuts"])
            self.say(thing, **NOTHING)  # said, but nobody looked at it
            self.assertEqual(self.look(self.dal)["unknown"], ["milk", "gluten", "nuts"])
            self.assertTrue(self.look(thing)["comes_to_complete"])
            self.assertEqual(self.confirm(thing)["state"], "reviewed")
        dal = self.look(self.dal)
        self.assertEqual((dal["no"], dal["complete"], dal["reviewed"], dal["why"]), (["milk", "gluten", "nuts"], True, True, []))
        self.assertEqual(self.on_the_menu("Dal"), ([], []))  # guests are never told "free of"

    def test_options_add_their_own_and_a_recipe_change_counts_at_once(self):
        self.say(self.large, nuts="contains")
        self.recipe(self.large, (self.cream, "0.1"), kind="option")
        self.say(self.cream, milk="contains")
        self.assertEqual(sorted(Option.objects.get(pk=self.large.pk).allergens), ["milk", "nuts"])
        self.recipe(self.large, (self.rice, "0.1"), kind="option")
        self.assertEqual(Option.objects.get(pk=self.large.pk).allergens, ["nuts"])

    def test_a_set_meal_is_what_its_dishes_are(self):
        Dish.objects.filter(pk=self.lassi.pk).update(is_meal=True)
        MealPart.objects.create(meal=self.lassi, dish=self.dal)
        self.say(self.dal, milk="contains")
        self.assertEqual(self.look(self.lassi)["contains"], ["milk"])

    def test_the_most_careful_source_counts_and_all_of_them_must_know(self):
        body = self.body(self.rice, **NOTHING)
        body["sources"].append({**body["sources"][0], "says": {"milk": "may", "gluten": "no"}})
        self.ok(self.chef, "post", f"allergens/item/{self.rice.id}", body)
        rice = self.confirm(self.rice)
        self.assertEqual((rice["state"], rice["may"], rice["no"], rice["unknown"]), ("verify", ["milk"], [], ["gluten", "nuts"]))
        self.assertEqual((rice["why"], rice["alternatives"]), (["Rice: Source declaration has unknown results"], True))


class VersionTests(AllergenTests):
    def test_a_warning_stays_until_what_takes_it_back_is_confirmed(self):
        self.say(self.dal, milk="contains")
        old = self.body(self.dal, nuts="contains")
        self.say(self.dal, **NOTHING)
        self.no("said_already", self.chef, "post", f"allergens/dish/{self.dal.id}", old)
        first, second = reversed(self.look(self.dal, self.owner)["versions"])
        self.assertEqual((first["says"], first["sources"][0]["reference"], second["says"]), ({"milk": "contains"}, "Label of lot 44", NOTHING))
        self.assertEqual(self.on_the_menu("Dal"), (["milk"], []))
        self.confirm(self.dal)
        self.assertEqual(self.on_the_menu("Dal"), ([], []))
        for change in (lambda: Statement.objects.filter(pk=first["id"]).update(says={}), lambda: Statement.objects.filter(pk=first["id"]).delete()):
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()

    def test_only_a_manager_confirms_and_only_after_looking(self):
        said = self.say(self.dal, milk="no")
        self.assertEqual((said["state"], said["unknown"][0]), ("pending", "milk"))
        path, good = f"allergens/statements/{said['versions'][0]['id']}/confirm", {"looked": True, "seen": said["seen"]}
        self.no("not_allowed", self.chef, "post", path, good)
        self.no("not_allowed", self.owner, "post", path, good)
        self.assertEqual(self.call(self.manager, "post", path, {**good, "looked": False}).status_code, 422)
        self.no("check_fields", self.manager, "post", path, {**good, "look_again": (timezone.now() - timedelta(days=1)).isoformat()})
        self.no("said_again", self.manager, "post", path, {**good, "seen": "something else"})
        self.assertFalse(Confirmation.objects.exists())
        done = self.ok(self.manager, "post", path, good)
        self.assertEqual((done["state"], done["unknown"]), ("verify", ["milk", "gluten", "nuts"]))
        self.no("said_again", self.manager, "post", path, good)  # the review itself is new since
        self.say(self.dal, milk="may")
        self.no("said_again", self.manager, "post", path, {"looked": True, "seen": self.look(self.dal)["seen"]})

    def test_the_owner_reads_and_waiters_do_not_come_in(self):
        self.ok(self.owner, "get", "allergens")
        self.no("not_allowed", self.owner, "post", f"allergens/dish/{self.dal.id}", self.body(self.dal, milk="no"))
        self.no("not_allowed", self.owner, "put", "allergens/list", self.list_body())
        self.no("not_allowed", self.waiter, "get", "allergens")

    def test_a_changed_supplier_recipe_name_or_ingredient_has_to_be_looked_at_again(self):
        self.say(self.rice, **NOTHING)
        self.confirm(self.rice)
        self.assertEqual(self.look(self.rice)["state"], "reviewed")
        Item.objects.filter(pk=self.rice.pk).update(supplier=Supplier.objects.create(name="Hill Mill"))
        self.assertEqual((self.look(self.rice)["state"], self.look(self.rice)["no"]), ("pending", []))
        self.assertEqual(self.confirm(self.rice)["state"], "reviewed")
        self.say(self.dal, milk="contains")
        self.confirm(self.dal)
        self.recipe(self.dal, (self.rice, "0.1"))
        self.assertEqual(self.look(self.dal)["state"], "pending")
        self.assertEqual(self.on_the_menu("Dal"), (["milk"], []))  # what it contains stays visible meanwhile
        self.confirm(self.dal)
        self.assertEqual(self.look(self.dal)["state"], "verify")
        self.say(self.rice, nuts="may")
        self.assertEqual(self.look(self.dal)["state"], "pending")
        self.say(self.large, milk="no")
        self.confirm(self.large)
        Option.objects.filter(pk=self.large.pk).update(name="Very large")
        self.assertEqual(self.look(self.large)["state"], "pending")

    def test_dates_that_pass(self):
        soon, week = ((timezone.now() + timedelta(days=days)).isoformat() for days in (3, 7))
        self.no(
            "check_fields",
            self.chef,
            "post",
            f"allergens/item/{self.rice.id}",
            self.body(self.rice, {"evidence_date": str(timezone.localdate() + timedelta(days=2))}, milk="no"),
        )
        self.say(self.rice, nuts="contains")
        self.say(self.rice, {"valid_until": week}, **NOTHING)
        self.confirm(self.rice, look_again=soon)
        for days, state, why in (
            (1, "reviewed", []),
            (5, "verify", ["Rice: Review deadline passed"]),
            (9, "verify", ["Rice: Review deadline passed", "Rice: Source validity deadline passed"]),
        ):
            with self.later(days):
                self.manager, self.chef = self.client_for(Role.MANAGER), self.client_for(Role.CHEF)
                rice = self.look(self.rice)
                self.assertEqual((rice["state"], rice["why"], rice["contains"]), (state, why, ["nuts"] if why else []))
        self.recipe(self.dal, (self.rice, "0.1"))
        self.assertEqual((keep_watch(), self.on_the_menu("Dal")), (0, ([], [])))
        with self.later(9):
            self.assertEqual((keep_watch(), self.on_the_menu("Dal")), (1, (["nuts"], [])))

    def test_a_deleted_option_leaves_what_was_said(self):
        self.say(self.large, milk="contains")
        self.large.delete()
        kept = Statement.objects.get(name="Large")
        self.assertEqual((kept.option_id, kept.says), (None, {"milk": "contains"}))
        self.ok(self.chef, "get", "allergens")

    def test_what_was_said_before_there_were_many_sources_is_still_read(self):
        old = Statement.objects.create(
            item=self.rice,
            name="Rice",
            says={"milk": "contains"},
            source="label",
            proof="Lot 7",
            basis={"items": [], "supplier": self.rice.supplier_id},
            by=None,
        )
        Confirmation.objects.create(statement=old, basis=old.basis, by=Staff.objects.filter(role=Role.MANAGER).first())
        rice = self.look(self.rice)
        self.assertEqual((rice["state"], rice["contains"]), ("verify", ["milk"]))
        self.assertEqual([source["reference"] for source in rice["versions"][0]["sources"]], ["On the label: Lot 7"])


class ListTests(AllergenTests):
    def test_switched_off_nothing_is_said_or_shown(self):
        self.say(self.dal, milk="contains")
        body = self.body(self.dal, milk="contains")
        self.set_list("milk", enabled=False)
        self.assertEqual(self.on_the_menu("Dal"), ([], []))
        self.assertEqual(self.ok(self.chef, "get", "allergens")["rows"], [])
        self.no("list_changed", self.chef, "post", f"allergens/dish/{self.dal.id}", body)
        self.set_list("milk")
        self.assertEqual(self.on_the_menu("Dal"), (["milk"], []))  # it was only out of sight

    def test_the_restaurant_adds_its_own(self):
        self.no("check_fields", self.manager, "put", "allergens/list", self.list_body())
        self.no("check_fields", self.manager, "put", "allergens/list", self.list_body("kiwi", "kiwi"))
        self.no("check_fields", self.manager, "put", "allergens/list", self.list_body("Kiwi"))
        self.no("list_changed", self.manager, "put", "allergens/list", {**self.list_body("milk"), "version": "older"})
        self.assertEqual(self.set_list("milk", "kiwi")["settings"]["list"], [{"code": "milk", "name": "Milk"}, {"code": "kiwi", "name": "Kiwi fruit"}])
        self.say(self.dal, kiwi="contains")
        self.assertEqual(self.on_the_menu("Dal"), (["kiwi"], []))
        self.assertEqual(self.ok(Client(), "get", "site")["allergen_names"], {"kiwi": "Kiwi fruit"})
        self.assertEqual(self.call(self.chef, "post", f"allergens/dish/{self.dal.id}", self.body(self.dal, milk="perhaps")).status_code, 422)

    def test_a_changed_list_has_to_be_looked_at_again(self):
        self.say(self.rice, **NOTHING)
        self.confirm(self.rice)
        self.set_list("milk")
        self.assertEqual(self.look(self.rice)["state"], "pending")
        self.assertEqual(self.confirm(self.rice)["state"], "reviewed")
