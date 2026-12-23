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

    def test_states_set_by_hand(self):
        hold = f"tables/{self.t1.id}/hold"
        self.ok(self.waiter, "post", hold, {"hold": "cleaning"})
        self.assertEqual(self.table()["state"], "cleaning")
        self.assertIsNotNone(self.table()["since"])
        self.no("table_blocked", self.waiter, "post", "orders", {"key": key(), "kind": "dine_in", "table_id": self.t1.id})
        self.no("not_allowed", self.waiter, "post", hold, {"hold": "blocked", "note": "Broken"})
        self.ok(self.waiter, "post", hold, {"hold": ""})
        self.no("no_reason", self.manager, "post", hold, {"hold": "blocked"})
        self.ok(self.manager, "post", hold, {"hold": "reserved", "note": "Family of the owner"})
        self.no("not_allowed", self.waiter, "post", hold, {"hold": ""})  # who keeps a table also lets it go
        self.no("not_allowed", self.waiter, "post", hold, {"hold": "cleaning"})
        self.ok(self.manager, "post", hold, {"hold": ""})
        self.open()
        self.no("table_busy", self.waiter, "post", hold, {"hold": "cleaning"})
        self.assertEqual(self.table()["state"], "busy")

    def test_many_tables_at_once(self):
        many = {"prefix": "G", "first": 9, "count": 4, "section": "Garden", "seats": 4}
        names = [t["name"] for t in self.ok(self.manager, "post", "tables/many", many)["tables"]]
        self.assertEqual(names, ["1", "2", "3", "G9", "G10", "G11", "G12"])
        self.no("name_taken", self.manager, "post", "tables/many", {**many, "first": 12})
        self.no("check_fields", self.manager, "post", "tables/many", {**many, "count": 101})
        ids = list(Table.objects.filter(section="Garden").values_list("id", flat=True))
        self.ok(self.manager, "put", "tables/many", {"ids": ids, "seats": 6})
        self.assertEqual(set(Table.objects.filter(section="Garden").values_list("seats", flat=True)), {6})
        self.open(table=self.t1)
        self.no("table_busy", self.manager, "post", "tables/many/remove", {"ids": [*ids, self.t1.id]})
        self.assertEqual(Table.objects.filter(is_active=True).count(), 7)  # all or nothing
        self.ok(self.manager, "post", "tables/many/remove", {"ids": ids})
        self.assertEqual(Table.objects.filter(is_active=True).count(), 3)

    def test_floor_plans(self):
        places = {str(self.t1.id): {"x": 10, "y": 20, "shape": "round"}, "99999": {"x": 1, "y": 1}}
        lunch = self.ok(self.manager, "post", "layouts", {"name": "Lunch", "places": places})["layouts"][0]
        self.assertTrue(lunch["is_current"])  # the only one
        self.assertEqual(list(lunch["places"]), [str(self.t1.id)])  # tables that do not exist are left out
        self.no("name_taken", self.manager, "post", "layouts", {"name": "lunch", "places": {}})
        self.no("check_fields", self.manager, "post", "layouts", {"name": "Odd", "places": {str(self.t1.id): {"x": 500, "y": 0}}})
        both = self.ok(self.manager, "post", "layouts", {"name": "Event", "places": {}, "use_now": True})["layouts"]
        self.assertEqual([(p["name"], p["is_current"]) for p in both], [("Lunch", False), ("Event", True)])
        self.no("in_use", self.manager, "post", f"layouts/{both[1]['id']}/remove")
        self.ok(self.manager, "post", f"layouts/{lunch['id']}/use")
        self.assertEqual(self.ok(self.waiter, "get", "tables")["plans"][""]["name"], "Lunch")
        self.ok(self.manager, "post", f"layouts/{both[1]['id']}/remove")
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
