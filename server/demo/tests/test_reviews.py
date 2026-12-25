from io import StringIO

from django.core.management import CommandError, call_command
from django.db import DatabaseError, transaction
from django.test import TestCase

from demo.fill import fill
from demo.reviews import SOURCE, review_allergens
from people.models import Staff
from people.tests.helpers import ApiTestCase
from service.models import Dish, Option
from stock.allergens import Known
from stock.models import Confirmation, Item, Statement


class ReviewTest(ApiTestCase):
    @classmethod
    def setUpTestData(cls):  # the filled example takes the place of the test kitchen
        fill("a long test password", "asha")
        cls.before = {dish.name: set(dish.allergens) for dish in Dish.objects.all()}
        cls.versions = set(Statement.objects.values_list("id", flat=True))
        call_command("review_demo_allergens", stdout=StringIO())
        Staff.objects.update(must_change_password=False)

    def test_everything_is_reviewed_and_nothing_waits(self):
        rows = self.client_for("manager").get("/api/allergens").json()["rows"]
        self.assertEqual(len(rows), Item.objects.count() + Dish.objects.count() + Option.objects.count())
        self.assertEqual([row["name"] for row in rows if row["state"] != "reviewed" or not row["complete"] or row["why"] or row["unknown"]], [])

    def test_every_warning_is_still_there(self):
        for dish in Dish.objects.all():
            self.assertLessEqual(self.before[dish.name], set(dish.allergens), dish.name)
        self.assertEqual(Dish.objects.get(name="Butter Chicken").allergens, ["milk", "nuts"])
        self.assertEqual(Dish.objects.get(name="Chicken Kathi Roll").allergens, ["gluten", "milk", "eggs"])
        self.assertEqual(Dish.objects.get(name="Chocolate Brownie with Ice Cream").may_contain, ["nuts"])

    def test_the_chef_said_it_the_manager_confirmed_it_and_nothing_was_deleted(self):
        self.assertLessEqual(self.versions, set(Statement.objects.values_list("id", flat=True)))
        new = Statement.objects.exclude(pk__in=self.versions)
        self.assertEqual(({one.by.username for one in new}, {source["reference"] for one in new for source in one.sources}), ({"chef"}, {SOURCE}))
        self.assertEqual({one.by.username for one in Confirmation.objects.all()}, {"manager"})
        with self.assertRaises(DatabaseError), transaction.atomic():
            new.delete()

    def test_a_second_time_changes_nothing(self):
        count = Statement.objects.count(), Confirmation.objects.count()
        self.assertEqual(review_allergens(), 0)
        self.assertEqual((Statement.objects.count(), Confirmation.objects.count()), count)

    def test_a_new_declaration_still_asks_for_a_review(self):
        rice = Item.objects.get(name="Basmati rice")
        client, path = self.client_for("chef"), f"/api/allergens/item/{rice.id}"
        now = client.get(path).json()
        source = {"supplier_id": rice.supplier_id, "reference": "New bag", "evidence_date": "2026-01-02", "says": {"mustard": "contains"}}
        self.assertEqual(client.post(path, {"after": now["versions"][0]["id"], "scope": "The rice", "sources": [source]}, "application/json").status_code, 200)
        dish = Dish.objects.get(name="Steamed Basmati Rice")
        self.assertEqual((dish.allergens, Known().look("dish", dish.id)["state"]), (["mustard"], "pending"))

    def test_a_dish_that_is_not_from_the_example_is_left_to_a_person(self):
        dish, heard = Dish.objects.create(name="Our own dish", category=Dish.objects.first().category, station=Dish.objects.first().station, price=10000), []
        self.assertEqual(review_allergens(say=heard.append), 0)
        self.assertEqual((heard, Known().look("dish", dish.id)["state"]), (["Our own dish is not from the example. A person has to look at it."], "pending"))


class RealRestaurantTest(TestCase):
    def test_a_real_restaurant_is_left_alone(self):
        with self.assertRaises(CommandError):
            call_command("review_demo_allergens")
        self.assertFalse(Statement.objects.exists())
