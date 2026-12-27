"""Portions, set meals, courses, stations, waiting tickets, allergies, and more than one bill for a table."""

import uuid
from datetime import timedelta
from decimal import Decimal
from unittest import mock

from django.test import Client
from django.utils import timezone

from restaurant.models import Restaurant
from service import kitchen
from service.kitchen import send_due
from service.models import Course, Dish, MealPart, Option, OptionGroup, Order, OrderLine, Station, Ticket

from .base import MoneyTestCase, RaceCase


def key():
    return str(uuid.uuid4())


class PortionTests(MoneyTestCase):
    def setUp(self):
        super().setUp()
        Dish.objects.filter(pk=self.dal.pk).update(half_price=12000)
        self.fish = Dish.objects.create(category=self.dal.category, name="Fish", price=90000, food_type="non_veg", per_kilo=True)

    def one(self, dish, **more):
        return self.send(self.open(table=self.t3), items=[{"dish_id": dish.id, "quantity": 1, **more}])["tickets"][0]["lines"][0]

    def test_half_and_one_off_portions(self):
        half = self.one(self.dal, portion="half")
        self.assertEqual((half["name"], half["unit_price"]), ("Dal, half", 12000))
        self.assertEqual(OrderLine.objects.get(pk=half["id"]).share, Decimal("0.5"))
        Order.objects.update(status="cancelled")
        own = self.one(self.dal, portion="own", portion_name="for the family", portion_price=55000)
        self.assertEqual((own["name"], own["unit_price"]), ("Dal, for the family", 55000))
        order = self.open(table=self.t1)
        for problem, item in (
            ("no_half", {"dish_id": self.roti.id, "portion": "half"}),
            ("no_portion", {"dish_id": self.dal.id, "portion": "own"}),
            ("no_weight", {"dish_id": self.fish.id}),
            ("no_weight", {"dish_id": self.fish.id, "gross_grams": 500, "tare_grams": 500}),
            ("no_weight", {"dish_id": self.fish.id, "gross_grams": 500, "quantity": 2}),
        ):
            self.no(problem, self.waiter, "post", f"orders/{order['id']}/send", {"key": key(), "items": [{"quantity": 1, **item}]})

    def test_the_net_weight_is_charged(self):
        line = self.one(self.fish, gross_grams=1005, tare_grams=150)
        self.assertEqual((line["name"], line["unit_price"], line["grams"]), ("Fish, 0.855 kg", 76950, 855))

    def test_guests_choose_a_weight_but_never_a_price(self):
        Restaurant.objects.update(online_takeaway=True)
        guest = Client()
        self.assertEqual(self.ok(guest, "post", "site/quote", {"items": [{"dish_id": self.fish.id, "quantity": 1, "gross_grams": 500}]})["dishes"], 45000)
        self.no("no_weight", guest, "post", "site/quote", {"items": [{"dish_id": self.fish.id, "quantity": 1}]})
        cheap = {"dish_id": self.dal.id, "quantity": 1, "portion": "own", "portion_name": "tiny", "portion_price": 100}
        self.assertEqual(self.ok(guest, "post", "site/quote", {"items": [cheap]})["dishes"], 20000)
        self.assertEqual(self.ok(guest, "post", "site/quote", {"items": [{"dish_id": self.dal.id, "quantity": 2, "portion": "half"}]})["dishes"], 24000)


class MealTests(MoneyTestCase):
    def setUp(self):
        super().setUp()
        self.thali = Dish.objects.create(category=self.dal.category, name="Thali", price=30000, food_type="veg", is_meal=True)
        for dish, quantity in ((self.dal, 1), (self.roti, 3)):
            MealPart.objects.create(meal=self.thali, dish=dish, quantity=quantity)

    def test_the_kitchen_sees_the_dishes_and_the_guest_pays_one_price(self):
        order = self.send(self.open(table=self.t3), (self.thali, 2))
        lines = self.ok(self.chef, "get", "kitchen")["tickets"][0]["lines"]
        self.assertEqual([(line["name"], line["quantity"], line["meal"]) for line in lines], [("Dal", 2, "Thali"), ("Roti", 6, "Thali")])
        bill = self.ok(self.cashier, "post", f"orders/{order['id']}/bill")
        self.assertEqual([(line["name"], line["amount"]) for line in bill["lines"]], [("Thali", 60000)])
        meal = OrderLine.objects.get(is_meal=True)
        self.assertEqual(meal.status, "new")
        self.ok(self.chef, "post", f"kitchen/lines/{lines[0]['id']}/move", {"to": "ready"})
        meal.refresh_from_db()
        self.assertEqual(meal.status, "new")  # the bread is not done
        self.ok(self.chef, "post", f"kitchen/lines/{lines[1]['id']}/move", {"to": "ready"})
        meal.refresh_from_db()
        self.assertEqual(meal.status, "ready")
        self.assertEqual(self.ok(self.manager, "get", f"orders/{order['id']}")["progress"]["ready"], 8)
        served = self.ok(self.waiter, "post", f"orders/{order['id']}/serve", {"line_ids": [meal.id]})  # the plate with everything on it
        self.assertEqual((served["progress"]["ready"], served["progress"]["served"]), (0, 8))
        self.assertEqual({line["status"] for ticket in served["tickets"] for line in ticket["lines"]}, {"served"})

    def test_taking_one_of_two_meals_off_takes_its_dishes_off(self):
        order = self.send(self.open(table=self.t3), (self.thali, 2))
        meal = OrderLine.objects.get(is_meal=True)
        body = {"items": [{"line_id": meal.id, "quantity": 1}], "reason": "Not wanted"}
        self.ok(self.manager, "post", f"orders/{order['id']}/cancel-dishes", body)
        left = OrderLine.objects.filter(part_of=meal).values_list("name", "quantity")
        self.assertEqual(sorted(left), [("Dal", 1), ("Roti", 3)])
        gone = OrderLine.objects.filter(status="cancelled", part_of__isnull=False).values_list("name", "quantity")
        self.assertEqual(sorted(gone), [("Dal", 1), ("Roti", 3)])
        inside = OrderLine.objects.filter(part_of=meal).first()
        self.no(
            "line_gone", self.manager, "post", f"orders/{order['id']}/cancel-dishes", {"items": [{"line_id": inside.id, "quantity": 1}], "reason": "Not wanted"}
        )

    def test_guests_pick_from_a_meal(self):
        Dish.objects.filter(pk=self.thali.pk).update(picks_min=1, picks_max=2)
        order = self.open(table=self.t3)
        send = f"orders/{order['id']}/send"

        def items(*picks):
            return {"key": key(), "items": [{"dish_id": self.thali.id, "quantity": 1, "picks": [p.id for p in picks]}]}

        self.no("bad_picks", self.waiter, "post", send, items())
        self.no("bad_picks", self.waiter, "post", send, items(self.dal, self.dal, self.roti))
        self.no("bad_picks", self.waiter, "post", send, items(self.lassi))
        done = self.ok(self.waiter, "post", send, items(self.roti, self.roti))
        self.assertEqual(done["tickets"][0]["lines"][0]["options"], [{"name": "2 × Roti", "price": 0}])
        Dish.objects.filter(pk=self.dal.pk).update(is_available=False)
        self.no("sold_out", self.waiter, "post", send, items(self.dal))
        self.ok(self.waiter, "post", send, items(self.roti))

    def test_what_can_be_in_a_meal(self):
        fish = Dish.objects.create(category=self.dal.category, name="Fish", price=90000, food_type="non_veg", per_kilo=True)
        body = {"category_id": self.dal.category_id, "name": "Feast", "price": 50000, "food_type": "veg", "is_meal": True}
        for dish in (fish, self.thali, self.lassi):  # by weight, a meal, and one that asks a question
            self.no("bad_part", self.manager, "post", "menu/dishes", {**body, "parts": [{"dish_id": dish.id}]})
        made = self.ok(self.manager, "post", "menu/dishes", {**body, "parts": [{"dish_id": self.dal.id, "quantity": 2}]})
        self.assertEqual([(p["name"], p["quantity"]) for p in made["parts"]], [("Dal", 2)])
        self.no("in_a_meal", self.manager, "post", f"menu/dishes/{self.dal.id}/remove")
        shown = [d for c in self.ok(self.waiter, "get", "menu")["categories"] for d in c["dishes"]]
        self.assertTrue(next(d for d in shown if d["name"] == "Thali")["is_available"])
        Dish.objects.filter(pk=self.dal.pk).update(is_available=False)
        shown = [d for c in self.ok(self.waiter, "get", "menu")["categories"] for d in c["dishes"]]
        self.assertFalse(next(d for d in shown if d["name"] == "Thali")["is_available"])


class CourseTests(MoneyTestCase):
    def setUp(self):
        super().setUp()
        self.starters, self.mains = (Course.objects.create(name=n, position=i) for i, n in enumerate(("Starters", "Mains"), start=1))
        self.tandoor = Station.objects.create(name="Tandoor", target_minutes=8)
        Dish.objects.filter(pk=self.dal.pk).update(course=self.mains)
        Dish.objects.filter(pk=self.roti.pk).update(course=self.starters, station=self.tandoor)

    def seen(self):
        return [[line["name"] for line in ticket["lines"]] for ticket in self.ok(self.chef, "get", "kitchen")["tickets"] if not ticket["waits"]]

    def test_the_next_course_waits_for_the_waiter(self):
        order = self.send(self.open(), (self.roti, 1), (self.dal, 1))
        self.assertEqual(self.seen(), [["Roti"]])
        waiting = next(t for t in order["tickets"] if t["waits_for"] == "course")
        self.assertEqual((waiting["course"], waiting["number"], waiting["lines"][0]["status"]), ("Mains", None, "waiting"))
        more = self.send(order, (self.dal, 2))  # ordered later, still waits with the other mains
        self.assertEqual(len([t for t in more["tickets"] if t["waits_for"]]), 1)
        self.no("not_found", self.client_for("waiter2"), "post", f"tickets/{waiting['id']}/release")
        self.ok(self.waiter, "post", f"tickets/{waiting['id']}/release")
        self.no("already_sent", self.waiter, "post", f"tickets/{waiting['id']}/release")
        self.assertEqual(self.seen(), [["Roti"], ["Dal", "Dal"]])
        self.send(order, (self.dal, 1))  # mains are out already, so this one goes at once
        self.assertEqual(len(self.seen()), 3)

    def test_every_station_reads_which_course_it_is(self):
        naan = Dish.objects.create(category=self.dal.category, name="Naan", price=4000, food_type="veg", course=self.mains, station=self.tandoor)
        order = self.send(self.open(), (self.roti, 1), (self.dal, 1), (naan, 1))
        waiting = next(t for t in order["tickets"] if t["waits_for"] == "course")
        after = self.ok(self.waiter, "post", f"tickets/{waiting['id']}/release")
        self.assertEqual(sorted((t["station"], t["course"]) for t in after["tickets"]), [("", "Mains"), ("Tandoor", ""), ("Tandoor", "Mains")])

    def test_the_kitchen_can_begin_a_course_by_itself(self):
        order = self.send(self.open(), (self.roti, 1), (self.dal, 1))
        [held] = [t for t in self.ok(self.chef, "get", "kitchen")["tickets"] if t["waits"]]
        self.assertEqual((held["course"], held["number"], held["lines"][0]["name"]), ("Mains", None, "Dal"))
        self.no("not_allowed", self.waiter, "post", f"kitchen/tickets/{held['id']}/move", {"to": "accepted"})
        for _ in range(2):  # a double tap
            fired = self.ok(self.chef, "post", f"kitchen/tickets/{held['id']}/move", {"to": "accepted"})
        self.assertEqual((fired["waits"], fired["number"], fired["lines"][0]["status"]), (False, 2, "accepted"))
        self.no("already_sent", self.waiter, "post", f"tickets/{held['id']}/release")
        held = next(t for t in self.send(self.open(table=self.t3), (self.dal, 1), hold=True)["tickets"] if t["waits_for"] == "hold")
        self.ok(self.chef, "post", f"kitchen/tickets/{held['id']}/refuse", {"reason": "Out of stock"})
        self.assertEqual(OrderLine.objects.get(ticket=held["id"]).status, "cancelled")
        self.assertEqual(len(self.ok(self.chef, "get", "kitchen")["tickets"]), 2)
        self.ok(self.chef, "post", f"kitchen/tickets/{Ticket.objects.get(order=order['id'], number=1).id}/move", {"to": "cooking"})
        self.ok(self.manager, "get", "kitchen")

    def test_what_the_guest_must_pay_first_stays_out_of_the_kitchen(self):
        self.send(self.open(), (self.dal, 1))
        ticket = Ticket.objects.get()
        for wait in ("staff", "payment", "time"):
            Ticket.objects.update(waits_for=wait, number=None)
            OrderLine.objects.update(status="waiting")
            self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"], [])
            self.ok(self.chef, "post", f"kitchen/tickets/{ticket.id}/move", {"to": "cooking"})
            self.assertEqual(OrderLine.objects.get().status, "waiting")

    def test_the_waiter_can_choose_another_course(self):
        items = [{"dish_id": self.roti.id, "quantity": 1}, {"dish_id": self.dal.id, "quantity": 1, "course_id": self.starters.id}]
        self.send(self.open(), items=items)
        self.assertEqual(sorted(self.seen()), [["Dal"], ["Roti"]])  # at two stations

    def test_each_station_gets_its_own_ticket(self):
        Dish.objects.filter(pk=self.dal.pk).update(course=None)
        same = key()
        order = self.open()
        for _ in range(2):  # a double tap
            sent = self.send(order, (self.roti, 1), (self.dal, 1), key=same)
        self.assertEqual(sorted((t["station"], t["number"]) for t in sent["tickets"]), [("", 2), ("Tandoor", 1)])
        self.kitchen("ready")
        found = self.ok(self.chef, "get", "kitchen")["performance"]
        self.assertEqual({s["name"]: (s["tickets"], s["target_minutes"]) for s in found["stations"]}, {"Tandoor": (1, 8), "Other": (1, 15)})

    def test_guests_and_staff_wait_for_different_things(self):
        order = self.open(table=self.t3)
        progress = self.send(order, (self.dal, 1), hold=True)["progress"]
        self.assertEqual((progress["waiting"], progress["later"]), (0, 1))

    def test_holding_and_planning(self):
        order = self.open()
        held = self.send(order, (self.roti, 1), hold=True)["tickets"][0]
        self.assertEqual((self.seen(), held["waits_for"]), ([], "hold"))
        soon = (timezone.now() + timedelta(minutes=2)).isoformat()
        later = (timezone.now() + timedelta(minutes=30)).isoformat()
        self.no("bad_time", self.waiter, "post", f"tickets/{held['id']}/plan", {"due_at": soon})
        self.ok(self.waiter, "post", f"tickets/{held['id']}/plan", {"due_at": later})
        self.assertEqual(send_due(), 0)
        Ticket.objects.update(due_at=timezone.now())
        self.assertEqual((send_due(), send_due()), (1, 0))
        self.assertEqual(self.seen(), [["Roti"]])

    def test_one_planned_ticket_that_goes_wrong_does_not_hold_up_the_others(self):
        for table in (self.t1, self.t3):
            self.send(self.open(table=table), (self.roti, 1), hold=True)
        Ticket.objects.update(waits_for="time", due_at=timezone.now())
        first, real = Ticket.objects.order_by("id").first().pk, kitchen.let_go

        def let_go(ticket):
            if ticket.pk == first:
                raise RuntimeError("test")
            real(ticket)

        with mock.patch("service.kitchen.let_go", let_go), self.assertLogs("restroflow.clock", "ERROR"):
            self.assertEqual(send_due(), 1)

    def test_a_waiter_may_take_off_what_the_kitchen_does_not_have(self):
        order = self.open()
        self.send(order, (self.roti, 1), hold=True)
        self.assertEqual(self.ok(self.waiter, "post", f"orders/{order['id']}/cancel", {"reason": "Guests left"})["status"], "cancelled")

    def test_the_kitchen_refuses_a_ticket(self):
        order = self.send(self.open(), (self.roti, 1), (self.dal, 1))
        first = next(t for t in order["tickets"] if t["number"])
        path = f"kitchen/tickets/{first['id']}/refuse"
        self.no("not_allowed", self.waiter, "post", path, {"reason": "No dough left"})
        self.ok(self.chef, "post", path, {"reason": "No dough left"})
        after = self.ok(self.waiter, "get", f"orders/{order['id']}")
        self.assertEqual((after["status"], after["total"]), ("open", 21000))
        self.assertTrue(any(a["key"].startswith("refused-") for a in self.ok(self.waiter, "get", "alerts")["alerts"]))
        waiting = next(t for t in after["tickets"] if t["waits_for"])
        self.ok(self.waiter, "post", f"tickets/{waiting['id']}/release")
        self.kitchen("cooking")
        path = f"kitchen/tickets/{waiting['id']}/refuse"
        self.no("already_cooking", self.chef, "post", path, {"reason": "Burnt"})
        self.no("food_wasted", self.manager, "post", path, {"reason": "Burnt"})
        self.ok(self.manager, "post", path, {"reason": "Burnt", "sure": True})
        after = self.ok(self.waiter, "get", f"orders/{order['id']}")
        self.assertEqual((after["status"], after["cancel_reason"]), ("cancelled", "Burnt"))

    def test_a_billed_ticket_cannot_be_refused(self):
        bill = self.issue(self.draft((self.roti, 1)))
        ticket = Ticket.objects.get(order_id=bill["order"]["id"])
        self.no("already_billed", self.chef, "post", f"kitchen/tickets/{ticket.id}/refuse", {"reason": "No dough"})

    def test_kitchen_and_waiter_talk(self):
        ticket = self.send(self.open(), (self.roti, 1))["tickets"][0]
        talk = f"tickets/{ticket['id']}/talk"
        asked = self.ok(self.chef, "post", talk, {"kind": "question", "text": "With butter?"})
        self.no("not_allowed", self.chef, "post", talk, {"kind": "change", "text": "More"})
        self.no("not_allowed", self.waiter, "post", talk, {"kind": "question", "text": "When?"})
        self.assertIn("With butter?", str(self.ok(self.waiter, "get", "alerts")))
        self.assertNotIn("With butter?", str(self.ok(self.client_for("waiter2"), "get", "alerts")))
        self.no("not_found", self.client_for("waiter2"), "post", f"talks/{asked['id']}/answer", {"text": "Yes"})
        self.ok(self.waiter, "post", f"talks/{asked['id']}/answer", {"text": "Yes"})
        self.no("already_answered", self.waiter, "post", f"talks/{asked['id']}/answer", {"text": "No"})
        change = self.ok(self.waiter, "post", talk, {"kind": "change", "text": "No salt"})
        self.no("not_allowed", self.waiter, "post", f"talks/{change['id']}/answer", {"text": "OK"})
        self.ok(self.chef, "post", f"talks/{change['id']}/answer", {"text": "Will do"})

    def test_a_counter_without_a_kitchen(self):
        Restaurant.objects.update(no_kitchen=True)
        bill = self.issue(self.draft((self.roti, 1), (self.dal, 1)))
        self.assertEqual(self.seen(), [])
        self.assertEqual(self.pay(bill)["order"]["status"], "closed")


class AllergyTests(MoneyTestCase):
    def test_the_note_stays_with_the_dish(self):
        order = self.open()
        items = [{"dish_id": self.dal.id, "quantity": 2, "seat": 1}, {"dish_id": self.roti.id, "quantity": 1, "seat": 2}]
        order = self.send(order, items=items, allergies={"1": "Peanuts", "": "No MSG"})
        ticket = self.ok(self.chef, "get", "kitchen")["tickets"][0]
        self.assertEqual([line["allergy"] for line in ticket["lines"]], ["Peanuts. No MSG", "No MSG"])
        dal = order["tickets"][0]["lines"][0]
        other = self.ok(self.waiter, "post", f"orders/{order['id']}/split", {"key": key(), "items": [{"line_id": dal["id"], "quantity": 1}]})
        moved = other["tickets"][0]["lines"][0]
        self.assertEqual((moved["allergy"], moved["seat"], other["allergies"]), ("Peanuts. No MSG", 1, {"1": "Peanuts", "": "No MSG"}))
        joined = self.ok(self.waiter, "post", f"orders/{other['id']}/join", {"to": order["id"]})
        self.assertEqual(joined["allergies"], {"1": "Peanuts", "": "No MSG"})
        self.ok(self.manager, "post", f"orders/{order['id']}/table", {"table_id": self.t3.id})
        changed = self.ok(self.manager, "put", f"orders/{order['id']}/allergies", {"allergies": {"2": "Milk"}})
        lines = [line for t in changed["tickets"] for line in t["lines"]]
        self.assertEqual(sorted((line["name"], line["allergy"]) for line in lines), [("Dal", ""), ("Dal", ""), ("Roti", "Milk")])
        self.no("check_fields", self.manager, "put", f"orders/{order['id']}/allergies", {"allergies": {"x": "Milk"}})
        slip = self.manager.get(f"/api/kitchen/tickets/{ticket['id']}/slip.pdf")
        self.assertEqual(slip.status_code, 200)


class SplitTests(MoneyTestCase):
    def split(self, order, *wanted, client=None, key_=None):
        lines = [line for t in order["tickets"] for line in t["lines"]]
        items = [{"line_id": lines[i]["id"], "quantity": quantity} for i, quantity in wanted]
        return self.call(client or self.waiter, "post", f"orders/{order['id']}/split", {"key": key_ or key(), "items": items})

    def total(self, order_id):
        return self.ok(self.manager, "get", f"orders/{order_id}")["total"]

    def test_two_bills_for_one_table(self):
        order = self.send(self.open(), (self.dal, 3), (self.roti, 2))
        self.kitchen("cooking")
        same = key()
        other = self.split(order, (0, 1), (1, 2), key_=same).json()
        self.assertEqual(self.split(order, (0, 1), (1, 2), key_=same).json()["id"], other["id"])  # a double tap
        self.assertEqual((self.total(order["id"]), self.total(other["id"])), (42000, 27300))
        self.assertEqual({line["status"] for t in other["tickets"] for line in t["lines"]}, {"cooking"})
        self.assertEqual(other["related"][0]["id"], order["id"])
        self.kitchen("ready")
        table = self.ok(self.waiter, "get", "tables")["tables"][0]
        self.assertEqual((table["order"]["id"], [o["id"] for o in table["more_orders"]]), (order["id"], [other["id"]]))
        for each in (order, other):  # each is paid on its own
            self.pay(self.issue(self.ok(self.cashier, "post", f"orders/{each['id']}/bill")))
            state = self.ok(self.waiter, "get", "tables")["tables"][0]["state"]
            self.assertEqual(state, "busy" if each is order else "free")
            if each is order:
                self.no("table_busy", self.waiter, "post", "orders", {"key": key(), "kind": "dine_in", "table_id": self.t1.id})

    def test_what_cannot_be_split(self):
        order = self.send(self.open(), (self.dal, 1))
        self.assertEqual(self.split(order, (0, 1)).json()["code"], "nothing_left")
        order = self.send(order, (self.roti, 1))
        order = self.send(order, (self.dal, 9))
        self.assertEqual(self.split(order, (1, 2)).json()["code"], "too_many")
        self.assertEqual(self.split(order, (1, 1), client=self.client_for("waiter2")).status_code, 404)
        self.assertEqual(self.split(order, (1, 1), client=self.chef).status_code, 403)
        bill = self.ok(self.cashier, "post", f"orders/{order['id']}/bill")
        given = self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts", {"percent": "5", "reason": "Regular guest"})
        self.assertEqual(self.split(order, (1, 1)).json()["code"], "has_discount")
        discount = given["bill"]["discounts"][0]["id"] if "bill" in given else given["discounts"][0]["id"]
        self.ok(self.cashier, "post", f"bills/{bill['id']}/discounts/{discount}/remove")
        self.assertEqual(self.split(order, (1, 1), client=self.cashier).status_code, 200)
        self.issue(self.ok(self.cashier, "post", f"orders/{order['id']}/bill"))
        self.assertEqual(self.split(order, (0, 1)).json()["code"], "already_billed")

    def test_waiting_dishes_follow_their_order(self):
        order = self.send(self.open(), (self.dal, 1))
        order = self.send(order, (self.roti, 2), hold=True)
        other = self.split(order, (1, 1)).json()
        self.assertEqual([t["waits_for"] for t in other["tickets"]], ["hold"])
        self.ok(self.waiter, "post", f"tickets/{other['tickets'][0]['id']}/release")
        left = self.ok(self.waiter, "get", f"orders/{order['id']}")
        self.assertEqual([line["status"] for t in left["tickets"] for line in t["lines"]], ["new", "waiting"])

    def test_joining_and_moving(self):
        one = self.send(self.open(), (self.dal, 2))
        two = self.send(self.open(table=self.t3, client=self.manager), (self.roti, 3), client=self.manager)
        roti = two["tickets"][0]["lines"][0]["id"]
        moved = self.ok(self.manager, "post", f"orders/{two['id']}/move-dishes", {"to": one["id"], "items": [{"line_id": roti, "quantity": 1}]})
        self.assertEqual((moved["total"], self.total(two["id"])), (45200, 6300))
        places = {t["number"]: t["place"] for t in self.ok(self.chef, "get", "kitchen")["tickets"]}
        self.assertEqual(places, {1: "Table 1", 2: "Table 3 and Table 1"})
        self.no("same_order", self.manager, "post", f"orders/{one['id']}/join", {"to": one["id"]})
        self.no("not_found", self.waiter, "post", f"orders/{one['id']}/join", {"to": two["id"]})
        joined = self.ok(self.manager, "post", f"orders/{two['id']}/join", {"to": one["id"]})
        self.assertEqual(joined["total"], 51500)
        empty = self.ok(self.manager, "get", f"orders/{two['id']}")
        self.assertEqual((empty["status"], empty["joined_into"], empty["tickets"]), ("cancelled", one["id"], []))
        self.assertEqual(self.ok(self.manager, "get", "tables")["tables"][2]["state"], "free")
        found = self.ok(self.manager, "get", "reports/view/kinds")
        self.assertEqual([row[1:5] for row in found["rows"]], [[1, 0, 0, 1]])

    def test_the_first_order_of_a_table_stays_when_its_split_is_joined(self):
        order = self.send(self.open(), (self.dal, 2))
        other = self.split(order, (0, 1)).json()
        joined = self.ok(self.waiter, "post", f"orders/{order['id']}/join", {"to": other["id"]})
        self.assertEqual((joined["id"], joined["total"]), (order["id"], 42000))

    def test_waiters_move_their_guests_and_ask_to_hand_over(self):
        order = self.send(self.open(), (self.dal, 1))
        self.no("table_busy", self.waiter, "post", f"orders/{order['id']}/table", {"table_id": self.t1.id})
        self.no("not_found", self.client_for("waiter2"), "post", f"orders/{order['id']}/table", {"table_id": self.t3.id})
        self.assertEqual(self.ok(self.waiter, "post", f"orders/{order['id']}/table", {"table_id": self.t3.id})["place"], "Table 3")
        pin = {"approver_id": self.staff["manager"].id, "pin": self.pin(self.manager)}
        self.ok(self.waiter, "post", f"orders/{order['id']}/ask-to-hand-over", {"waiter_id": self.waiter2.id, "reason": "End of my day", **pin})
        self.no("not_found", self.waiter, "get", f"orders/{order['id']}")


class SplittingAtOnce(RaceCase):
    def test_the_same_dish_cannot_be_moved_twice(self):
        h = self.helper
        order = h.send(h.open(), (h.dal, 1), (h.roti, 1))
        dal = order["tickets"][0]["lines"][0]["id"]
        calls = [
            lambda k=key(), c=c: h.call(c, "post", f"orders/{order['id']}/split", {"key": k, "items": [{"line_id": dal, "quantity": 1}]})
            for c in (h.waiter, h.cashier)
        ]
        self.assertEqual(self.together(*calls), [200, 409])
        self.assertEqual(sum(line.amount for line in OrderLine.objects.exclude(status="cancelled")), 23000)

    def test_two_orders_joined_both_ways(self):
        h = self.helper
        one, two = h.send(h.open(), (h.dal, 1)), h.send(h.open(h.manager, h.t3), (h.roti, 1), client=h.manager)
        calls = [lambda a=a, b=b: h.call(h.manager, "post", f"orders/{a['id']}/join", {"to": b["id"]}) for a, b in ((one, two), (two, one))]
        self.assertEqual(self.together(*calls), [200, 409])
        self.assertEqual(Order.objects.filter(status="open").count(), 1)


class SharedChoiceTests(MoneyTestCase):
    def test_one_question_for_many_dishes(self):
        def save(dish, **more):
            return self.ok(
                self.manager,
                "put",
                f"menu/dishes/{dish.id}",
                {"category_id": dish.category_id, "name": dish.name, "price": dish.price, "food_type": "veg", **more},
            )

        body = {"name": "Extras", "pick_max": 2, "options": [{"name": "Butter", "price": 2000}]}
        [group] = save(self.dal, option_groups=[body])["option_groups"]
        self.assertFalse(group["is_shared"])
        [same] = save(self.roti, shared_group_ids=[group["id"]])["option_groups"]  # the question of another dish, from now on for both
        self.assertEqual((same["id"], same["is_shared"]), (group["id"], True))
        self.assertEqual([len(g["dish_ids"]) for g in self.ok(self.manager, "get", "menu/edit")["groups"]], [2])
        butter = group["options"][0]["id"]
        order = self.open()
        sent = self.send(order, items=[{"dish_id": self.dal.id, "quantity": 1, "options": [butter]}])
        self.assertEqual(sent["total"], 23100)
        changed = {**body, "id": group["id"], "options": [{"id": butter, "name": "Butter", "price": 2500}, {"name": "Ghee", "price": 3000}]}
        save(self.roti, shared_group_ids=[group["id"]], option_groups=[changed])
        [after] = save(self.dal)["option_groups"]  # nothing said about shared questions: they stay
        self.assertEqual([(o["id"] == butter, o["price"]) for o in after["options"]], [(True, 2500), (False, 3000)])
        self.assertEqual(save(self.dal, shared_group_ids=[])["option_groups"], [])
        self.no("bad_options", self.waiter, "post", f"orders/{order['id']}/send", {
            "key": key(), "items": [{"dish_id": self.dal.id, "quantity": 1, "options": [butter]}]})  # fmt: skip
        self.assertEqual(self.ok(self.waiter, "get", f"orders/{order['id']}")["tickets"][0]["lines"][0]["options"][0]["name"], "Butter")

    def test_options_keep_what_the_kitchen_declared(self):
        Option.objects.filter(pk=self.large.pk).update(allergens=["milk"])
        body = {
            "category_id": self.lassi.category_id, "name": "Lassi", "price": 9500, "food_type": "veg",
            "option_groups": [{"name": "Size", "pick_min": 1, "options": [{"name": "Large", "price": 4500}, {"name": "Jug", "price": 9000}]}],
        }  # fmt: skip
        self.ok(self.manager, "put", f"menu/dishes/{self.lassi.id}", body)
        large = Option.objects.get(name="Large")
        self.assertEqual((large.id, large.price, large.allergens), (self.large.id, 4500, ["milk"]))
        self.assertFalse(Option.objects.filter(name="Small").exists())
        self.assertEqual(OptionGroup.objects.count(), 1)
