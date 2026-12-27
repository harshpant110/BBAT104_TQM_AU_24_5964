"""Table states, many tables at once, floor plans and the waiting list."""

import uuid

from money.tests.base import RaceCase
from service.models import Layout, Order, Table, Waiting

from .base import ServiceTestCase


def key():
    return str(uuid.uuid4())


class FloorTests(ServiceTestCase):
    def table(self, number=0, client=None):
        return self.ok(client or self.waiter, "get", "tables")["tables"][number]

    def state(self, table, state, client=None):
        return self.call(client or self.waiter, "post", f"tables/{table.id}/state", {"state": state})

    def test_states_set_by_hand(self):
        self.assertEqual(self.state(self.t1, "cleaning").status_code, 200)
        self.assertEqual(self.table()["state"], "cleaning")
        self.assertIsNotNone(self.table()["since"])
        self.no("table_blocked", self.waiter, "post", "orders", {"key": key(), "kind": "dine_in", "table_id": self.t1.id})
        for state in ("blocked", "reserved", "free"):
            self.state(self.t1, state)
            self.assertEqual(self.table()["state"], state)
        self.assertEqual(self.state(self.t1, "blocked", self.chef).status_code, 403)

    def test_occupied_by_hand_is_an_order_without_dishes(self):
        self.state(self.t2, "busy")  # somebody else looks after it
        table = self.table(1, self.manager)
        self.assertEqual((table["state"], table["order"]["total"], Order.objects.get().waiter), ("busy", 0, self.t2.waiter))
        self.state(self.t2, "busy")  # a double tap
        self.assertEqual(Order.objects.count(), 1)
        self.assertEqual(self.state(self.t2, "free").status_code, 200)
        self.assertEqual((self.table(1)["state"], Order.objects.get().status), ("free", "cancelled"))

    def test_a_table_with_an_open_bill_stays_occupied(self):
        order = self.open()
        self.send(order, (self.dal, 1))
        for state in ("free", "reserved", "cleaning", "blocked"):
            answer = self.state(self.t1, state)
            self.assertEqual((answer.status_code, answer.json()["code"]), (409, "table_busy"))
            self.assertIn(Order.objects.get().number, answer.json()["message"])
        self.assertEqual(self.table()["state"], "busy")

    def test_many_tables_at_once(self):
        many = {"prefix": "G", "first": 9, "count": 4, "digits": 2, "section": "Garden", "seats": 4, "shape": "long", "per_row": 2}
        answer = self.ok(self.manager, "post", "tables/many", many)
        made = [t for t in answer["tables"] if t["section"] == "Garden"]
        self.assertEqual([t["name"] for t in made], ["G09", "G10", "G11", "G12"])
        self.assertEqual(
            [(t["place"]["x"], t["place"]["y"], t["place"]["width"]) for t in made], [(20, 20, 120), (160, 20, 120), (20, 110, 120), (160, 110, 120)]
        )
        self.assertIn("Garden", [floor["name"] for floor in answer["floors"]])
        self.no("name_taken", self.manager, "post", "tables/many", {**many, "first": 12})
        self.no("check_fields", self.manager, "post", "tables/many", {**many, "count": 101})
        ids = list(Table.objects.filter(section="Garden").values_list("id", flat=True))
        self.ok(self.manager, "put", "tables/many", {"ids": ids, "seats": 6, "shape": "round"})
        self.assertEqual(set(Table.objects.filter(section="Garden").values_list("seats", "shape")), {(6, "round")})
        self.open(table=self.t1)
        self.no("table_in_use", self.manager, "post", "tables/many/remove", {"ids": [*ids, self.t1.id]})
        self.assertEqual(Table.objects.filter(is_active=True).count(), 7)  # all or nothing
        self.ok(self.manager, "post", "tables/many/remove", {"ids": ids})
        self.assertEqual(Table.objects.filter(is_active=True).count(), 3)

    def test_floors_and_places(self):
        self.no("not_allowed", self.waiter, "post", "floors", {"name": "Rooftop"})
        self.ok(self.manager, "post", "floors", {"name": "Rooftop"})  # before it has a table
        self.no("name_taken", self.manager, "post", "floors", {"name": "rooftop"})
        table = {"section": "Rooftop", "seats": 4, "label": "Window booth"}
        first, second = (self.made(name, table) for name in ("R1", "R2"))
        self.assertEqual([(t["place"]["x"], t["place"]["y"]) for t in (first, second)], [(20, 20), (120, 20)])  # beside, not on top
        self.ok(self.manager, "put", f"tables/{second['id']}/place", {"x": 400, "y": 1300})
        self.no("not_allowed", self.waiter, "put", f"tables/{second['id']}/place", {"x": 1, "y": 1})
        self.no("check_fields", self.manager, "put", f"tables/{second['id']}/place", {"x": -1, "y": 1})
        floors = self.ok(self.manager, "put", "floors", {"name": "Rooftop", "to": "Sky"})["floors"]
        self.assertEqual([floor["name"] for floor in floors if floor["name"]], ["Sky"])
        self.assertEqual(Table.objects.get(name="R2").section, "Sky")
        # Changing one thing leaves the rest as it is.
        self.ok(self.manager, "put", f"tables/{second['id']}", {"name": "R2", "seats": 5})
        self.assertEqual(Table.objects.values_list("seats", "label", "x", "section").get(name="R2"), (5, "Window booth", 400, "Sky"))

    def made(self, name, body):
        return next(t for t in self.ok(self.manager, "post", "tables", {**body, "name": name})["tables"] if t["name"] == name)

    def layouts(self, answer):
        return [(layout["name"], layout["is_current"]) for layout in answer["floors"][0]["layouts"]]

    def test_saved_layouts(self):
        place = f"tables/{self.t1.id}/place"
        self.ok(self.manager, "put", place, {"x": 100, "y": 100})
        self.assertEqual(self.layouts(self.ok(self.manager, "post", "layouts", {"name": "Lunch"})), [("Lunch", True)])  # the only one
        self.no("name_taken", self.manager, "post", "layouts", {"name": "lunch"})
        self.ok(self.manager, "put", place, {"x": 500, "y": 100})
        self.ok(self.manager, "post", f"tables/{self.t3.id}/remove")
        self.assertEqual(self.layouts(self.ok(self.manager, "post", "layouts", {"name": "Event"})), [("Lunch", True), ("Event", False)])
        lunch, event = Layout.objects.order_by("id")
        extra = self.made("X", {"seats": 2})
        self.no("in_use", self.manager, "post", f"layouts/{lunch.id}/remove")
        self.ok(self.manager, "post", f"layouts/{lunch.id}/use")
        self.assertEqual(Table.objects.get(pk=self.t1.id).x, 100)
        self.assertNotIn("X", [t["name"] for t in self.ok(self.waiter, "get", "tables")["tables"]])  # the layout does not know it
        self.assertIn("X", [t["name"] for t in self.ok(self.manager, "get", "tables?hidden=true")["tables"]])
        # A table with guests never disappears from the floor.
        Table.objects.filter(pk=extra["id"]).update(is_hidden=False)
        self.state(Table.objects.get(pk=extra["id"]), "busy", self.manager)
        self.no("table_in_use", self.manager, "post", f"layouts/{event.id}/use")
        self.ok(self.manager, "post", f"layouts/{event.id}/save")
        self.ok(self.manager, "post", f"layouts/{event.id}/use")
        self.ok(self.manager, "post", f"layouts/{lunch.id}/remove")
        self.assertEqual(Layout.objects.count(), 1)

    def test_the_waiting_list(self):
        body = {"name": "Asha", "phone": "98765 43210", "guests": 2, "promised_minutes": 20}
        party = self.ok(self.waiter, "post", "waiting", body)["waiting"][0]
        self.ok(self.waiter, "put", f"waiting/{party['id']}", {**body, "guests": 3})
        self.no("not_your_table", self.waiter, "post", f"waiting/{party['id']}/seat", {"key": key(), "table_id": self.t2.id})
        same = {"key": key(), "table_id": self.t1.id}
        order = self.ok(self.waiter, "post", f"waiting/{party['id']}/seat", same)
        self.assertEqual(self.ok(self.waiter, "post", f"waiting/{party['id']}/seat", same), order)  # a double tap
        self.no("already_seated", self.waiter, "post", f"waiting/{party['id']}/seat", {"key": key(), "table_id": self.t3.id})
        opened = Order.objects.get(pk=order["order_id"])
        self.assertEqual((opened.guests, opened.guest_name, opened.table_id), (3, "Asha", self.t1.id))
        other = self.ok(self.waiter, "post", "waiting", {"name": "Ravi", "guests": 2})["waiting"][0]
        self.assertEqual(self.ok(self.waiter, "post", f"waiting/{other['id']}/left")["waiting"], [])


class SeatingAtOnce(RaceCase):
    def test_two_parties_never_get_the_same_table(self):
        h = self.helper
        one, two = (Waiting.objects.create(name=n, guests=2, added_by=h.staff["manager"]) for n in ("Asha", "Ravi"))
        calls = [
            lambda w=w: h.call(h.manager, "post", f"waiting/{w.id}/seat", {"key": key(), "table_id": h.t3.id}) for w in (one, two)
        ]  # fmt: skip
        self.assertEqual(self.together(*calls), [200, 409])
        self.assertEqual(Waiting.objects.filter(status="waiting").count(), 1)
