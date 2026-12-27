import io
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.test import Client
from django.utils import timezone
from PIL import Image

from people.models import AuditEntry
from restaurant.models import Restaurant
from service.models import Photo, Ticket
from stock.models import Batch, Entry, Item, Move
from stock.reports import production

from .base import StockTestCase


class WasteTests(StockTestCase):
    def setUp(self):
        super().setUp()
        self.goods((self.cream, 10, 40000), (self.rice, 10, 10000))

    def test_waste_needs_a_reason_and_other_needs_a_note(self):
        self.no("check_fields", self.chef, "post", "stock/entries", self.entry_body("waste", [(self.cream, 1)]))
        self.no("check_fields", self.chef, "post", "stock/entries", self.entry_body("waste", [(self.cream, 1)], why="other"))
        self.no("check_fields", self.chef, "post", "stock/entries", self.entry_body("waste", [], why="spoiled"))
        entry = self.entry("waste", [(self.cream, 1)], client=self.kitchen_staff, why="other", note="Dropped", shift="Evening")
        self.assertEqual((entry["status"], entry["number"], entry["shift"], entry["look"]), ("posted", 1, "Evening", ""))
        self.assertNotIn("cost", entry)

    def test_the_kitchen_sees_what_is_low_and_what_was_thrown_away(self):
        Item.objects.filter(pk=self.cream.pk).update(lowest=9)
        self.entry("waste", [(self.cream, 1.5)], client=self.chef, why="spoiled")
        gone = self.entry("waste", [(self.rice, 1)], client=self.chef, why="mistake")
        self.ok(self.manager, "post", f"stock/entries/{gone['id']}/undo", {"reason": "Nothing was thrown away"})
        home = self.ok(self.chef, "get", "kitchen/home")
        self.assertEqual({row["name"] for row in home["items"] if row["is_low"]}, {"Cream"})
        self.assertEqual([(row["item"], float(row["amount"]), row["why"]) for row in home["waste"]], [("Cream", 1.5, "Spoiled")])
        self.assertNotIn("cost", str(home))

    def test_a_large_amount_waits_for_the_manager_who_can_refuse_it(self):
        big = self.entry("waste", [(self.cream, 3)], client=self.chef, why="spoiled")
        self.assertEqual((big["look"], self.on_hand(self.cream)), ("waiting", 7))  # it is gone already
        self.assertIn(f"waste-{big['id']}", [a["key"] for a in self.ok(self.manager, "get", "alerts")["alerts"]])
        self.assertEqual(self.call(self.chef, "post", f"stock/entries/{big['id']}/look", {"is_fine": True}).status_code, 403)
        self.no("check_fields", self.manager, "post", f"stock/entries/{big['id']}/look", {"is_fine": False})
        refused = self.ok(self.manager, "post", f"stock/entries/{big['id']}/look", {"is_fine": False, "note": "It was still good"})
        self.assertEqual((refused["look"], refused["status"], self.on_hand(self.cream)), ("refused", "undone", 10))
        fine = self.entry("waste", [(self.cream, 3)], client=self.chef, why="spoiled")
        self.ok(self.manager, "post", f"stock/entries/{fine['id']}/look", {"is_fine": True})
        self.no("already_decided", self.manager, "post", f"stock/entries/{fine['id']}/look", {"is_fine": True})
        self.assertEqual(self.on_hand(self.cream), 7)
        self.assertEqual(self.entry("waste", [(self.cream, 3)], why="spoiled")["look"], "")  # the Manager's own

    def test_a_thrown_away_dish_takes_its_recipe(self):
        self.no("check_fields", self.chef, "post", "stock/entries", self.entry_body("waste", [], why="sent_back", dish_id=self.dal.id, portions=2))
        self.recipe(self.dal, (self.rice, 200, "g"), (self.cream, 50, "ml"))
        entry = self.entry("waste", [], client=self.chef, why="sent_back", dish_id=self.dal.id, portions=2)
        self.assertEqual(len(entry["lines"]), 2)
        self.assertEqual((self.on_hand(self.rice), self.on_hand(self.cream)), (Decimal("9.6"), Decimal("9.9")))

    def test_the_report_adds_up_by_item_reason_and_person(self):
        self.entry("waste", [(self.cream, 1)], client=self.chef, why="spoiled")
        self.entry("waste", [(self.cream, 1), (self.rice, 2)], client=self.kitchen_staff, why="expired")
        wrong = self.entry("waste", [(self.rice, 5)], why="mistake")
        self.ok(self.manager, "post", f"stock/entries/{wrong['id']}/undo", {"reason": "Wrong item"})
        waste = self.ok(self.manager, "get", "stock/report")["waste"]
        self.assertEqual(waste["total"], 100000)  # 2 l of cream at ₹400, 2 kg of rice at ₹100
        self.assertEqual([(r["item"], Decimal(r["amount"]), r["cost"]) for r in waste["items"]], [("Cream", 2, 80000), ("Rice", 2, 20000)])
        self.assertEqual({r["name"]: r["cost"] for r in waste["reasons"]}, {"Spoiled": 40000, "Past its date": 60000})
        self.assertEqual(sum(r["cost"] for r in waste["people"]), 100000)

    def test_a_photo_can_be_added_once_by_who_wrote_it(self):
        entry = self.entry("waste", [(self.cream, 1)], client=self.chef, why="spoiled")
        out = io.BytesIO()
        Image.new("RGB", (900, 600), "brown").save(out, "JPEG")
        path = f"/api/stock/entries/{entry['id']}/photo"
        send = lambda client: client.put(path, out.getvalue(), content_type="application/octet-stream")  # noqa: E731
        self.assertEqual(send(self.manager).json()["code"], "photo_there")
        self.assertFalse(Photo.objects.exists())  # a refused one is not kept either
        done = send(self.chef)
        self.assertEqual(done.status_code, 200, done.content)
        self.assertEqual(Client().get(done.json()["photo"]).status_code, 200)
        self.assertEqual(send(self.chef).json()["code"], "photo_there")


class CountTests(StockTestCase):
    def test_a_count_changes_only_what_was_counted(self):
        self.goods((self.rice, 10, 100), (self.cream, 5, 400))
        entry = self.entry("count", [(self.rice, 8)], note="Friday")
        self.assertEqual((self.on_hand(self.rice), self.on_hand(self.cream)), (8, 5))
        self.assertEqual(entry["lines"][0]["expected"], "10.000")
        self.entry("count", [(self.rice, 8)])
        self.assertEqual(Move.objects.filter(kind="count").count(), 1)  # nothing different, nothing written

    def test_a_count_of_one_place(self):
        self.goods({"item_id": self.rice.id, "amount": 6, "place_id": self.cold.id}, (self.rice, 4))
        self.entry("count", [(self.rice, 8)], place_id=self.cold.id)  # 2 of the 4 without a place were here
        self.assertEqual((self.on_hand(self.rice), self.left_of(self.rice, self.cold)), (10, 8))
        self.entry("count", [(self.rice, 11)], place_id=self.cold.id)  # the other 2, and 1 that nobody knew of
        self.assertEqual((self.on_hand(self.rice), self.left_of(self.rice, self.cold)), (11, 11))
        self.entry("count", [(self.rice, 3)], place_id=self.cold.id)
        self.assertEqual((self.on_hand(self.rice), self.left_of(self.rice, self.cold)), (3, 3))
        self.entry("count", [(self.rice, 0)], place_id=self.cold.id)
        self.assertEqual(self.on_hand(self.rice), 0)

    def test_a_count_after_more_was_sold_than_was_there(self):
        self.recipe(self.dal, (self.rice, 3))
        self.paid((self.dal, 1))
        self.assertEqual(self.on_hand(self.rice), -3)
        self.entry("count", [(self.rice, 5)], place_id=self.cold.id)
        self.assertEqual((self.on_hand(self.rice), self.left_of(self.rice, self.cold)), (5, 5))

    def test_the_kitchen_counts_and_the_manager_posts(self):
        body = self.entry_body("count", [(self.rice, 8)])
        self.no("manager_posts", self.chef, "post", "stock/entries", body)
        draft = self.ok(self.chef, "post", "stock/entries", {**body, "post": False})
        self.assertEqual(self.on_hand(self.rice), 0)
        self.assertIn(f"draft-{draft['id']}", [a["key"] for a in self.ok(self.manager, "get", "alerts")["alerts"]])
        self.ok(self.manager, "post", f"stock/entries/{draft['id']}/post")
        self.assertEqual(self.on_hand(self.rice), 8)
        self.no("manager_posts", self.chef, "post", "stock/entries", self.entry_body("correction", [(self.rice, 1)], note="Found some"))

    def test_a_count_that_is_posted_later_knows_what_was_sold_since(self):
        self.goods((self.rice, 10, 100), (self.cream, 5, 400))
        self.recipe(self.dal, (self.rice, 3))
        wrong = self.entry("waste", [(self.rice, 1)], why="spoiled")
        draft = self.ok(self.chef, "post", "stock/entries", {**self.entry_body("count", [(self.rice, 8), (self.cream, 5)]), "post": False})
        self.paid((self.dal, 1))
        self.ok(self.manager, "post", f"stock/entries/{wrong['id']}/undo", {"reason": "It was fine"})  # that was written wrongly before the count
        posted = self.ok(self.manager, "post", f"stock/entries/{draft['id']}/post")
        self.assertEqual((self.on_hand(self.rice), self.on_hand(self.cream)), (5, 5))
        self.assertEqual(posted["lines"][0]["expected"], "10.000")
        # Two counts of the same moment say the same, in whatever order they are posted.
        first, second = (self.ok(self.chef, "post", "stock/entries", {**self.entry_body("count", [(self.rice, 4)]), "post": False}) for _ in range(2))
        self.paid((self.dal, 1), table=self.t1)
        for one in (second, first):
            self.ok(self.manager, "post", f"stock/entries/{one['id']}/post")
        self.assertEqual(self.on_hand(self.rice), 1)

    def test_a_count_of_one_place_that_is_posted_later(self):
        self.goods({"item_id": self.rice.id, "amount": 6, "place_id": self.cold.id}, (self.rice, 4))
        draft = self.ok(self.chef, "post", "stock/entries", {**self.entry_body("count", [(self.rice, 5)], place_id=self.cold.id), "post": False})
        self.entry("waste", [(self.rice, 2)], why="spoiled", place_id=self.cold.id)
        self.entry("waste", [(self.rice, 1)], why="spoiled")
        self.ok(self.manager, "post", f"stock/entries/{draft['id']}/post")
        self.assertEqual((self.on_hand(self.rice), self.left_of(self.rice, self.cold)), (6, 3))

    def test_the_list_of_one_day_ends_with_the_working_day(self):
        self.goods((self.cream, 5, 400))
        entry = self.ok(self.manager, "post", "stock/entries", {**self.entry_body("waste", [(self.cream, 1)], why="spoiled"), "post": False})
        day = date(2026, 3, 10)
        for clock, there in (((10, 3), False), ((10, 5), True), ((11, 3), True), ((11, 5), False)):
            Entry.objects.filter(pk=entry["id"]).update(happened_at=timezone.make_aware(datetime(2026, 3, *clock)))
            found = self.ok(self.manager, "get", "stock/entries", {"since": str(day), "until": str(day)})["rows"]
            self.assertEqual(bool(found), there, clock)

    def test_a_correction_needs_a_reason(self):
        self.no("check_fields", self.manager, "post", "stock/entries", self.entry_body("correction", [(self.rice, 2)]))
        self.entry("correction", [(self.rice, 2), (self.cream, 1)], note="Found some")
        self.entry("correction", [(self.rice, "-0.5")], note="Spilled")
        self.assertEqual(self.on_hand(self.rice), Decimal("1.5"))


class ProductionTests(StockTestCase):
    def setUp(self):
        super().setUp()
        self.goods((self.rice, 10, 10000), (self.cream, 5, 40000))
        self.recipe(self.gravy, (self.rice, 1), (self.cream, 500, "ml"), kind="item", makes=5)

    def lines(self, rice="1", cream="0.5", good="4.5", rejected="0.5", planned="5", **more):
        return [
            {"item_id": self.rice.id, "amount": rice}, {"item_id": self.cream.id, "amount": cream},
            {"item_id": self.gravy.id, "amount": good, "rejected": rejected, "expected": planned, "is_made": True, **more},
        ]  # fmt: skip

    def test_a_draft_changes_nothing_and_posting_moves_everything(self):
        draft = self.entry("production", self.lines(place_id=self.cold.id), client=self.chef, post=False)
        self.assertEqual((self.on_hand(self.rice), draft["status"], draft["number"]), (10, "draft", 1))
        self.assertEqual([line["expected"] for line in draft["lines"]], ["1.000", "0.500", "5.000"])
        body = self.entry_body("production", self.lines(rice="2"), post=False)
        self.no("not_allowed", self.kitchen_staff, "put", f"stock/entries/{draft['id']}", body)
        self.ok(self.chef, "put", f"stock/entries/{draft['id']}", self.entry_body("production", self.lines(rice="1.2", place_id=self.cold.id)))
        self.assertEqual((self.on_hand(self.rice), self.on_hand(self.cream), self.on_hand(self.gravy)), (Decimal("8.8"), Decimal("4.5"), Decimal("4.5")))
        self.assertEqual(self.left_of(self.gravy, self.cold), Decimal("4.5"))
        batch = Batch.objects.get(item=self.gravy)
        self.assertEqual((batch.use_by - Restaurant.current().day_of()).days, 2)  # it keeps two days
        self.no("posted", self.chef, "put", f"stock/entries/{draft['id']}", body)
        # 1.2 kg at ₹100 and 0.5 l at ₹400 over 4.5 good kg
        self.assertEqual(Item.objects.get(pk=self.gravy.pk).cost, Decimal("7111.1111"))
        seen = self.ok(self.manager, "get", f"stock/entries/{draft['id']}")
        self.assertEqual(Decimal(seen["cost"]), 32000)
        self.assertEqual([r["item"] for r in seen["recipe_copy"]], ["Rice", "Cream"])

    def test_a_lot_typed_by_hand_is_taken_first(self):
        lot = Batch.objects.create(item=self.cream, number="C-7", came_in=Restaurant.current().day_of(), left=1)
        lines = self.lines()
        next(line for line in lines if line["item_id"] == self.cream.id)["batch_number"] = "c-7"
        self.entry("production", lines)
        lot.refresh_from_db()
        self.assertEqual(lot.left, Decimal("0.5"))

    def test_not_enough_of_one_thing_moves_nothing(self):
        self.no("not_enough", self.chef, "post", "stock/entries", self.entry_body("production", self.lines(cream="6")))
        self.assertEqual((self.on_hand(self.rice), self.on_hand(self.gravy)), (10, 0))

    def test_undo_brings_everything_back_unless_it_was_sold(self):
        made = self.entry("production", self.lines(), client=self.chef)
        self.assertEqual(self.call(self.chef, "post", f"stock/entries/{made['id']}/undo", {"reason": "Wrong"}).status_code, 403)
        undone = self.ok(self.manager, "post", f"stock/entries/{made['id']}/undo", {"reason": "Wrong amounts"})
        self.assertEqual((undone["status"], self.on_hand(self.rice), self.on_hand(self.cream), self.on_hand(self.gravy)), ("undone", 10, 5, 0))
        self.no("not_posted", self.manager, "post", f"stock/entries/{made['id']}/undo", {"reason": "Again"})
        self.recipe(self.dal, (self.gravy, 200, "g"))
        made = self.entry("production", self.lines(), client=self.chef)
        self.paid((self.dal, 1))
        self.assertIn("sold or used", self.no("used_already", self.manager, "post", f"stock/entries/{made['id']}/undo", {"reason": "Too late"})["message"])

    def test_a_wrong_entry_is_replaced_by_the_right_one_and_both_stay_linked(self):
        wrong = self.entry("production", self.lines(good="45"), client=self.chef)
        right = self.entry_body("production", self.lines())
        new = self.ok(self.manager, "post", f"stock/entries/{wrong['id']}/undo", {"reason": "One digit too many", "instead": right})
        self.assertEqual((new["replaces"], self.on_hand(self.gravy), self.on_hand(self.rice)), (wrong["id"], Decimal("4.5"), 9))
        old = self.ok(self.manager, "get", f"stock/entries/{wrong['id']}")
        self.assertEqual((old["status"], old["replaced_by"]), ("undone", new["id"]))
        # If the right one cannot be posted, the wrong one stays
        bad = self.entry_body("production", self.lines(cream="50"))
        self.no("not_enough", self.manager, "post", f"stock/entries/{new['id']}/undo", {"reason": "Another try", "instead": bad})
        self.assertEqual(Entry.objects.get(pk=new["id"]).status, "posted")

    def test_what_a_batch_costs(self):
        Restaurant.objects.update(batch_costs=True)
        costs = {"labour": 9000, "energy": 2000, "packing": 1000, "recovered": 3000}
        entry = self.entry("production", self.lines(good="5", rejected="0"), costs=costs)
        self.assertEqual(Decimal(entry["each"][0]["cost"]), 7800)  # ₹300 of food and ₹90 on top, over 5 kg
        salt = Item.objects.create(name="Salt", unit="kg")
        self.entry("correction", [(salt, 1)], note="Found some")
        lines = [*self.lines(), {"item_id": salt.id, "amount": "0.1"}]
        self.assertIn("cost of Salt", self.no("unknown_cost", self.manager, "post", "stock/entries", self.entry_body("production", lines))["message"])
        Restaurant.objects.update(batch_costs=False)
        self.assertEqual(self.entry("production", lines, costs=costs)["status"], "posted")

    def test_a_new_menu_price_next_to_what_a_batch_cost(self):
        self.recipe(self.dal, (self.gravy, 250, "g"), way="item")
        entry = self.entry("production", self.lines(good="5", rejected="0"))
        [sold] = self.ok(self.manager, "get", f"stock/entries/{entry['id']}")["sold_as"]
        self.assertEqual((sold["dish"], sold["price"], sold["cost"]), ("Dal", 20000, 1500))  # a quarter of a kilo at ₹60
        self.assertNotIn("sold_as", self.ok(self.chef, "get", f"stock/entries/{entry['id']}"))
        path = f"menu/dishes/{self.dal.id}/price"
        self.no("not_allowed", self.chef, "put", path, {"price": 1})
        self.assertEqual(self.ok(self.manager, "put", path, {"price": 22000}), {"price": 22000, "price_asked": None})
        self.assertEqual(AuditEntry.objects.get(action="dish_changed").details["price"], [20000, 22000])  # old and new are kept
        Restaurant.objects.update(owner_approves_prices=True)
        waits = self.ok(self.manager, "put", path, {"price": 25000})
        self.assertEqual((waits["price"], waits["price_asked"]), (22000, "New price for Dal: ₹220 to ₹250"))
        self.dal.refresh_from_db()
        self.assertEqual(self.dal.price, 22000)

    def test_two_products_share_the_cost(self):
        curd = Item.objects.create(name="Curd", unit="kg", is_made=True)
        used = [{"item_id": self.rice.id, "amount": 1}]
        made = lambda *shares: [
            {"item_id": i.id, "amount": a, "is_made": True, "share": s} for (i, a), s in zip(((self.gravy, 3), (curd, 1)), shares, strict=True)
        ]  # noqa: E731
        self.no("check_fields", self.manager, "post", "stock/entries", self.entry_body("production", used + made(60, 30)))
        self.entry("production", used + made(None, None))
        self.assertEqual(Item.objects.get(pk=curd.pk).cost, 2500)  # a quarter of ₹100, for 1 kg
        self.entry("production", used + made(40, 60))
        self.assertEqual(Item.objects.get(pk=curd.pk).cost, 4250)  # ₹60 for the second kilo

    def test_quality_is_never_taken_for_granted(self):
        made = self.entry("production", self.lines(), client=self.chef)
        self.assertEqual(made["quality_name"], "Not checked")
        path = f"stock/entries/{made['id']}/quality"
        self.no("check_fields", self.chef, "post", path, {"quality": "failed"})
        self.assertEqual(self.ok(self.chef, "post", path, {"quality": "failed", "note": "Too salty", "grade": "C"})["quality"], "failed")
        self.assertEqual(self.on_hand(self.gravy), Decimal("4.5"))
        today = Restaurant.current().day_of()
        product = production(today, today)["products"][0]
        self.assertEqual((product["yield"], product["failed"], product["planned"]), (90, 1, 5))
        self.assertEqual(
            [(r["item"], Decimal(r["used"]), Decimal(r["recipe"])) for r in product["per_100"]],
            [("Rice", Decimal("22.222"), 20), ("Cream", Decimal("11.111"), 10)],
        )

    def test_without_a_plan_the_report_shows_a_gap(self):
        self.entry("production", self.lines(planned=None))
        today = Restaurant.current().day_of()
        self.assertEqual({r["expected"] for r in production(today, today)["ingredients"]}, {None})

    def test_unsound_entries_are_refused(self):
        gravy = {"item_id": self.gravy.id, "amount": 1, "is_made": True}
        for lines in (
            [gravy], [(self.rice, 1)], [gravy, {"item_id": self.gravy.id, "amount": 1}], [gravy, (self.rice, -1)], [gravy, (self.rice, 0)],
            [gravy, (self.rice, 1), (self.rice, 1)],
        ):  # fmt: skip
            self.no("check_fields", self.manager, "post", "stock/entries", self.entry_body("production", lines))
        self.no("check_fields", self.manager, "post", "stock/entries", self.entry_body("waste", [gravy], why="spoiled"))

    def test_the_same_entry_sent_twice_is_one_entry(self):
        body = self.entry_body("production", self.lines())
        self.assertEqual(self.ok(self.chef, "post", "stock/entries", body)["id"], self.ok(self.chef, "post", "stock/entries", body)["id"])
        self.assertEqual(self.on_hand(self.gravy), Decimal("4.5"))

    def test_drafts_can_be_dropped_and_lists_filtered(self):
        draft = self.entry("production", self.lines(), client=self.chef, post=False)
        self.entry("waste", [(self.rice, 1)], why="spoiled", client=self.kitchen_staff)
        self.assertEqual(len(self.ok(self.chef, "get", "stock/entries?status=draft")["rows"]), 1)
        self.assertEqual([r["kind"] for r in self.ok(self.chef, "get", "stock/entries?text=rice")["rows"]], ["waste", "production"])
        self.no("not_allowed", self.kitchen_staff, "post", f"stock/entries/{draft['id']}/drop")
        self.ok(self.chef, "post", f"stock/entries/{draft['id']}/drop")
        self.assertEqual(self.ok(self.chef, "get", "stock/entries?kind=production")["rows"], [])

    def test_the_stock_report_fits(self):
        self.recipe(self.dal, (self.rice, 100, "g"))
        self.entry("production", self.lines())
        self.paid((self.dal, 2))
        self.entry("waste", [(self.rice, 1)], why="spoiled")
        self.entry("count", [(self.rice, 7)])
        rows = {r["item"]: r for r in self.ok(self.manager, "get", "stock/report")["rows"]}
        rice = {key: Decimal(rows["Rice"][key]) for key in ("opening", "received", "made", "used", "sold", "wasted", "corrected", "closing")}
        self.assertEqual(
            rice, {"opening": 0, "received": 10, "made": 0, "used": -1, "sold": Decimal("-0.2"), "wasted": -1, "corrected": Decimal("-0.8"), "closing": 7}
        )
        for row in rows.values():
            parts = sum(Decimal(row[key]) for key in ("opening", "received", "made", "used", "sold", "wasted", "corrected"))
            self.assertEqual(parts, Decimal(row["closing"]))
            self.assertEqual(parts, self.on_hand(Item(pk=row["item_id"])))
        self.assertEqual({r["closing"] for r in self.ok(self.manager, "get", "stock/report?since=2021-01-01&until=2021-01-31")["rows"]}, {"0"})

    def test_the_kitchen_sees_amounts_and_no_costs_in_reports(self):
        self.entry("waste", [(self.rice, 1)], why="spoiled")
        found = self.ok(self.chef, "get", "stock/report")
        self.assertNotIn("value", found["rows"][0])
        self.assertEqual(found["waste"], {"items": [{"item_id": self.rice.id, "item": "Rice", "unit": "kg", "amount": "1.000"}]})
        self.assertIn("total", self.ok(self.manager, "get", "stock/report")["waste"])

    def test_what_was_cooked_and_what_to_prepare(self):
        self.recipe(self.dal, (self.rice, 100, "g"), (self.gravy, 200, "g"))
        self.paid((self.dal, 3))
        found = self.ok(self.chef, "get", "kitchen/report")
        self.assertEqual([(d["dish"], d["plates"], d["tickets"]) for d in found["dishes"]], [("Dal", 3, 1)])
        self.assertEqual((found["days"][0]["plates"], found["hours"][0]["plates"], found["refused"]), (3, 3, 0))
        today = Restaurant.current().day_of()
        # The same weekday two weeks ago had 3 portions, and one week ago 6: 4.5 on average, so 5.
        Ticket.objects.update(day=today - timedelta(days=14))
        self.paid((self.dal, 6), table=self.t1)
        Ticket.objects.filter(day=today).update(day=today - timedelta(days=7))
        found = self.ok(self.chef, "get", f"kitchen/prep-list?day={today}")
        self.assertEqual((found["days"], found["dishes"][0]["portions"]), (2, 5))
        self.assertEqual({(i["item"], i["needed"], Decimal(i["short"]) > 0) for i in found["items"]}, {("Gravy", "1.000", True), ("Rice", "0.500", False)})
        self.assertEqual(self.ok(self.chef, "get", f"kitchen/prep-list?day={today + timedelta(days=1)}")["dishes"], [])
        self.no("bad_dates", self.chef, "get", f"kitchen/prep-list?day={today - timedelta(days=1)}")

    def test_everything_is_in_the_audit_log(self):
        made = self.entry("production", self.lines(), client=self.chef)
        self.ok(self.manager, "post", f"stock/entries/{made['id']}/undo", {"reason": "Wrong amounts"})
        self.assertEqual(
            {"stock_entry_posted", "stock_entry_undone", "goods_received", "recipe_changed"} - set(AuditEntry.objects.values_list("action", flat=True)), set()
        )

    def test_batches_near_their_date_are_listed(self):
        self.entry("production", self.lines())
        self.assertEqual([(b["item"], b["is_past"]) for b in self.ok(self.chef, "get", "stock/expiring")["batches"]], [("Gravy", False)])
        self.goods({"item_id": self.cream.id, "amount": 1, "use_by": "2024-01-01"})
        self.assertEqual([(b["item"], b["is_past"]) for b in self.ok(self.chef, "get", "stock/expiring")["batches"]], [("Cream", True), ("Gravy", False)])
        self.assertTrue(any(a["key"].startswith("past-") for a in self.ok(self.chef, "get", "alerts")["alerts"]))
        self.ok(self.manager, "put", "stock/rules", {"use_soon_days": 0, "price_rise_percent": 5, "batch_costs": False})
        self.assertEqual(len(self.ok(self.chef, "get", "stock/expiring")["batches"]), 1)


class JournalTests(StockTestCase):
    """The extra things a journal entry says: when it happened, its number, a reason for each line, and what only one product took."""

    def test_when_it_happened_gives_the_number(self):
        self.goods((self.rice, 50, 5000))
        self.recipe(self.gravy, (self.rice, 1), kind="item", makes=2, name="Small pot")
        kept = self.ok(self.manager, "get", "stock/recipes/made")[0]
        self.assertEqual((kept["name"], kept["lines"][0]["item"]), ("Small pot", "Rice"))
        made = [{"item_id": self.rice.id, "amount": "3"}, {"item_id": self.gravy.id, "amount": "4", "expected": "4", "is_made": True, "rejected": "1"}]
        more = {"batch": "G-7", "happened_at": "2026-02-03T19:00:00+05:30", "recipe_id": kept["id"]}
        draft = self.entry("production", made, post=False, **more)
        self.assertEqual((draft["code"], draft["status"]), ("PR-20260203-001", "draft"))
        found = self.ok(self.manager, "post", f"stock/entries/{draft['id']}/post")
        self.assertEqual((found["code"], found["batch"], found["recipe"]), ("PR-20260203-001", "G-7", "Small pot v1"))
        self.assertEqual(Batch.objects.get(item=self.gravy).number, "G-7")
        self.assertEqual(self.entry("waste", [(self.rice, 1)], why="spoiled", happened_at=more["happened_at"])["code"], "SJ-20260203-002")
        for text, n in (("PR-20260203-001", 1), ("SJ-20260203", 2), ("g-7", 1), ("PR-", 1), ("nothing", 0)):
            self.assertEqual(len(self.ok(self.manager, "get", f"stock/entries?text={text}")["rows"]), n, text)
        body = self.entry_body("waste", [(self.rice, 1)], why="spoiled", happened_at="2199-01-01T00:00:00Z")
        self.no("check_fields", self.manager, "post", "stock/entries", body)

        query = "since=2026-02-01&until=2026-02-28"
        day = self.ok(self.manager, "get", f"stock/made/days?{query}&batch=G-7")["days"][0]
        self.assertEqual(
            (day["day"], day["total"], day["made"][0]["good"], day["vouchers"][0]["inputs"][0]["expected"]), ("2026-02-03", "15000.00", "4.000", "2.000")
        )
        batch = self.ok(self.manager, "get", f"stock/made/yields?{query}")["products"][0]["batches"][0]
        self.assertEqual((batch["yield"], batch["used"][0]["per_100"], batch["used"][0]["expected"]), ("100.00", "75.000", "50.000"))
        report = self.ok(self.manager, "get", f"stock/made/report?{query}")
        self.assertEqual((report["counts"], report["days"][0]["batches"]), ({"draft": 0, "posted": 1, "undone": 0}, "1"))
        unpriced = self.ok(self.kitchen_staff, "get", f"stock/made/report?{query}")
        self.assertIsNone(unpriced["batches"][0]["total"])
        self.assertEqual(unpriced["products"][0]["good"], "4.000")
        for what in ("days", "yields", "batches-by-day", "products", "ingredients", "extras", "batches"):
            self.assertEqual(self.manager.get(f"/api/stock/made/{what}.csv?{query}").status_code, 200, what)
        self.assertEqual(self.kitchen_staff.get(f"/api/stock/made/days.csv?{query}").status_code, 403)
        # Taken back, it costs nothing in the reports, and the entry itself still says what it had moved.
        self.ok(self.manager, "post", f"stock/entries/{found['id']}/undo", {"reason": "Wrong pot"})
        self.assertEqual(self.ok(self.manager, "get", f"stock/made/days?{query}")["days"], [])
        self.assertEqual(Decimal(self.ok(self.manager, "get", f"stock/entries/{found['id']}")["cost"]), 15000)

    def test_each_line_of_waste_has_its_reason(self):
        self.goods((self.rice, 50, 5000), (self.cream, 5, 20000))
        lines = [{"item_id": self.rice.id, "amount": "2", "why": "expired"}, {"item_id": self.cream.id, "amount": "1", "why": "other"}]
        self.no("check_fields", self.manager, "post", "stock/entries", self.entry_body("waste", lines))  # other says nothing
        lines[1]["note"] = "Fell down"
        self.entry("waste", lines)
        found = self.ok(self.manager, "get", "stock/waste")
        self.assertEqual({(r["why"], r["unit"], r["amount"]) for r in found["reasons"]}, {("expired", "kg", "2.000"), ("other", "l", "1.000")})
        self.assertEqual(len(self.ok(self.manager, "get", "stock/waste?why=expired")["items"]), 1)
        self.assertEqual(len(self.ok(self.manager, "get", "stock/entries?kind=waste&why=trimmings")["rows"]), 0)
        self.assertEqual(self.ok(self.manager, "get", "stock/report")["waste"]["reasons"][0]["name"], "Other")
        self.assertEqual(Decimal(self.ok(self.manager, "get", "stock/entries?kind=waste")["rows"][0]["value"]), -30000)

    def test_a_batch_that_made_less_is_not_taken_twice(self):
        self.goods((self.rice, 50, 5000))
        batch = self.entry("production", [{"item_id": self.rice.id, "amount": "3"}, {"item_id": self.gravy.id, "amount": "4", "is_made": True}])
        waste = self.entry("waste", [(self.gravy, 1)], why="mistake", in_batch=True, of_entry_id=batch["id"])
        self.assertEqual((waste["of_entry"]["code"], self.on_hand(self.gravy)), (batch["code"], 4))
        self.assertEqual(self.ok(self.manager, "get", "stock/waste")["in_batch"], 1)
        body = self.entry_body("waste", [(self.rice, 1)], why="mistake", in_batch=True, of_entry_id=waste["id"])
        self.no("check_fields", self.manager, "post", "stock/entries", body)

    def test_what_only_one_product_took(self):
        self.goods((self.rice, 50, 5000), (self.cola, 10, 3000))
        sauce = Item.objects.create(name="Sauce", unit="kg", is_made=True)
        used = [{"item_id": self.rice.id, "amount": "4"}, {"item_id": self.cola.id, "amount": "2", "only_for_id": sauce.id}]
        made = [{"item_id": item.id, "amount": "2", "is_made": True} for item in (self.gravy, sauce)]
        self.entry("production", used + made)
        self.assertEqual([Item.objects.get(pk=item.pk).cost for item in (self.gravy, sauce)], [5000, 8000])
        used[1]["only_for_id"] = self.rice.id
        self.no("check_fields", self.manager, "post", "stock/entries", self.entry_body("production", used + made))
