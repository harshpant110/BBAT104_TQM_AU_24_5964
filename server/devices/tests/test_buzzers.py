import hashlib
import hmac
import json
import threading
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer

from django.test import Client
from django.utils import timezone

from devices.models import Buzzer
from money.tests.base import MoneyTestCase
from people.models import AuditEntry


class FakeStation:
    """A base station that keeps what it gets."""

    def __init__(self):
        station = self
        self.got, self.answer = [], 200

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                station.got.append((self.path, dict(self.headers), self.rfile.read(int(self.headers["Content-Length"])).decode()))
                self.send_response(station.answer)
                self.end_headers()

            def log_message(self, *_):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.address = f"127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class BuzzerCase(MoneyTestCase):
    def buzzer(self, table=None, **fields):
        return Buzzer.objects.create(table=table or self.t1, **{"way": "asks", "seen_at": timezone.now(), **fields})

    def ready(self, table=None):
        """An order whose one ticket is ready: (order, ticket id)."""
        order = self.send(self.open(client=self.manager, table=table), (self.dal, 2), client=self.manager)
        self.kitchen("ready")
        return order, self.ok(self.chef, "get", "kitchen")["tickets"][-1]["id"]

    def asks(self, buzzer, path="ask", status=200):
        response = Client(enforce_csrf_checks=True).post(f"/api/buzzer/{path}", content_type="application/json", headers={"X-Buzzer": buzzer.code})
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def ago(self, buzzer, **time):
        """As if the call came this much earlier."""
        buzzer.refresh_from_db()
        Buzzer.objects.filter(pk=buzzer.pk).update(called_at=buzzer.called_at - timedelta(**time), ring_until=buzzer.ring_until - timedelta(**time))

    def states(self):
        return {row["table_id"]: row["state"] for row in self.ok(self.chef, "get", "kitchen")["buzzers"]}


class CallTests(BuzzerCase):
    def test_a_call_from_the_ticket_until_it_is_pressed(self):
        buzzer = self.buzzer()
        _, ticket = self.ready()
        self.assertFalse(self.asks(buzzer)["ring"])
        self.ok(self.chef, "post", f"kitchen/tickets/{ticket}/call")
        told = self.asks(buzzer)
        self.assertEqual((told["table"], told["ring"], told["call"]), ("1", True, 1))
        self.assertTrue(595 <= told["seconds"] <= 600)
        self.assertEqual(self.states(), {self.t1.id: "ringing"})
        self.assertFalse(self.asks(buzzer, "pressed")["ring"])
        self.assertFalse(self.asks(buzzer)["ring"])
        self.assertEqual(self.states(), {self.t1.id: "ready"})

    def test_a_second_tap_is_the_same_call_for_twenty_seconds(self):
        buzzer = self.buzzer()
        _, ticket = self.ready()
        for _ in range(2):
            self.ok(self.chef, "post", f"kitchen/tickets/{ticket}/call")
        self.assertEqual(self.asks(buzzer)["call"], 1)
        self.ago(buzzer, seconds=21)
        self.ok(self.chef, "post", f"kitchen/tickets/{ticket}/call")
        self.assertEqual(self.asks(buzzer)["call"], 2)
        # Pressed, and called again at once: the guests did not come.
        self.asks(buzzer, "pressed")
        self.ok(self.chef, "post", f"kitchen/tickets/{ticket}/call")
        self.assertEqual((self.asks(buzzer)["ring"], self.asks(buzzer)["call"]), (True, 3))

    def test_it_ends_by_itself(self):
        buzzer = self.buzzer()
        order, ticket = self.ready()
        self.ok(self.chef, "post", f"kitchen/tickets/{ticket}/call")
        self.ago(buzzer, minutes=9, seconds=55)
        self.assertTrue(self.asks(buzzer)["ring"])
        self.ago(buzzer, seconds=6)
        self.assertFalse(self.asks(buzzer)["ring"])
        self.ok(self.chef, "post", f"kitchen/tickets/{ticket}/call")
        self.ok(self.manager, "post", f"orders/{order['id']}/serve", {"line_ids": None})
        self.assertFalse(self.asks(buzzer)["ring"])  # the food is on the table

    def test_staff_end_a_call(self):
        buzzer = self.buzzer()
        _, ticket = self.ready()
        for one in (self.chef, self.waiter, self.manager):
            self.ok(self.chef, "post", f"kitchen/tickets/{ticket}/call")
            self.ok(one, "post", f"buzzers/{buzzer.id}/stop")
            self.assertFalse(self.asks(buzzer)["ring"])

    def test_what_cannot_be_called(self):
        buzzer = self.buzzer(seen_at=timezone.now() - timedelta(seconds=46))
        order, ticket = self.ready()
        self.assertEqual(self.states(), {self.t1.id: "lost"})
        self.assertIn("Call the guests yourself", self.no("buzzer_lost", self.chef, "post", f"kitchen/tickets/{ticket}/call")["message"])
        self.asks(buzzer)
        self.assertEqual(self.states(), {self.t1.id: "ready"})
        self.ok(self.manager, "post", f"orders/{order['id']}/cancel", {"reason": "The guests left"})
        self.no("nothing_ready", self.chef, "post", f"kitchen/tickets/{ticket}/call")
        _, other = self.ready(self.t2)
        self.no("no_buzzer", self.chef, "post", f"kitchen/tickets/{other}/call")
        still = self.send(self.open(client=self.manager, table=self.t3), (self.dal, 1), client=self.manager)["tickets"][0]["id"]
        self.no("nothing_ready", self.chef, "post", f"kitchen/tickets/{still}/call")

    def test_a_wrong_code_learns_nothing(self):
        buzzer = self.buzzer()
        old = Buzzer(code=buzzer.code)
        self.asks(Buzzer(code="x"), status=403)
        self.asks(Buzzer(code=""), status=403)
        self.ok(self.manager, "post", f"buzzers/{buzzer.id}/new-code")
        self.asks(old, status=403)
        self.asks(old, "pressed", status=403)
        Buzzer.objects.update(is_on=False)
        buzzer.refresh_from_db()
        self.asks(buzzer, status=403)


class StationTests(BuzzerCase):
    def setUp(self):
        super().setUp()
        self.station = FakeStation()
        self.addCleanup(self.station.close)
        self.one = self.buzzer(way="station", address=self.station.address, seen_at=None)

    def test_the_station_gets_signed_messages(self):
        _, ticket = self.ready()
        self.ok(self.chef, "post", f"kitchen/tickets/{ticket}/call")
        self.ok(self.chef, "post", f"buzzers/{self.one.id}/stop")
        rings = []
        for path, headers, body in self.station.got:
            signature = hmac.new(self.one.code.encode(), f"{headers['X-Time']}.{body}".encode(), hashlib.sha256).hexdigest()
            self.assertEqual((path, headers["X-Signature"]), ("/ring", signature))
            self.assertNotIn(self.one.code, body)
            rings.append((json.loads(body)["table"], json.loads(body)["ring"]))
        self.assertEqual(rings, [("1", True), ("1", False)])

    def test_the_button_on_a_station(self):
        _, ticket = self.ready()
        self.ok(self.chef, "post", f"kitchen/tickets/{ticket}/call")
        self.assertFalse(self.asks(self.one, "pressed")["ring"])

    def test_a_station_that_does_not_answer(self):
        _, ticket = self.ready()
        self.station.answer = 500
        self.no("buzzer_lost", self.chef, "post", f"kitchen/tickets/{ticket}/call")
        self.one.refresh_from_db()
        self.assertEqual((self.one.calls, self.one.ring_until), (0, None))
        Buzzer.objects.update(address="127.0.0.1:9")
        self.no("buzzer_lost", self.chef, "post", f"kitchen/tickets/{ticket}/call")


class SetupTests(BuzzerCase):
    def body(self, **more):
        return {"table_id": self.t1.id, "name": "One", "way": "asks", **more}

    def test_a_manager_sets_them_up(self):
        for nobody in (self.cashier, self.waiter, self.chef):
            self.no("not_allowed", nobody, "post", "buzzers", self.body())
        found = self.ok(self.manager, "post", "buzzers", self.body(name="Window", number="17"))["buzzers"][0]
        self.assertIn(f"/buzzer/{found['code']}", found["link"])
        self.assertEqual((found["name"], found["number"]), ("Window", "17"))
        self.no("check_fields", self.manager, "post", "buzzers", self.body())  # one for each table
        self.no("buzzer_lost", self.manager, "post", f"buzzers/{found['id']}/test")
        buzzer = Buzzer.objects.get()
        self.asks(buzzer)
        self.ok(self.manager, "post", f"buzzers/{found['id']}/test")
        self.assertTrue(8 <= self.asks(buzzer)["seconds"] <= 10)
        self.ok(self.manager, "put", f"buzzers/{found['id']}", self.body(table_id=self.t2.id, is_on=False))
        self.assertEqual(self.states(), {})
        self.assertEqual(self.ok(self.manager, "delete", f"buzzers/{found['id']}")["buzzers"], [])
        self.assertEqual(AuditEntry.objects.filter(action="buzzers_changed").count(), 3)

    def test_only_base_stations_inside_the_building(self):
        for wrong in (
            "",
            "example.com",
            "8.8.8.8",
            "127.0.0.1",
            "169.254.169.254",
            "192.168.1.60:5432",
            "192.168.1.60:²",
            "http://a@192.168.1.60/x",
            "http://192.168.1.60/x y",
            "https://192.168.1.60",
        ):
            self.no("check_fields", self.manager, "post", "buzzers", self.body(way="station", address=wrong))
        for table, typed, kept in ((self.t1, "192.168.1.60", "192.168.1.60:80/ring"), (self.t2, "http://192.168.1.50:8080/page", "192.168.1.50:8080/page")):
            self.ok(self.manager, "post", "buzzers", self.body(table_id=table.id, way="station", address=typed))
            self.assertEqual(Buzzer.objects.get(table=table).address, kept)

    def test_a_table_can_come_later_and_a_station_has_its_own_secret(self):
        self.no("check_fields", self.manager, "post", "buzzers", self.body(name=""))
        found = self.ok(self.manager, "post", "buzzers", self.body(table_id=None))["buzzers"][0]
        self.assertEqual((found["table_id"], found["table"], self.states()), (None, "", {}))
        self.ok(self.manager, "post", "buzzers", self.body(table_id=None, name="Two"))
        self.no("buzzer_lost", self.manager, "post", f"buzzers/{found['id']}/test")
        self.asks(Buzzer.objects.get(pk=found["id"]))
        self.ok(self.manager, "post", f"buzzers/{found['id']}/test")
        self.assertEqual(self.asks(Buzzer.objects.get(pk=found["id"]))["table"], "")
        station = self.body(way="station", address="192.168.1.60", secret="open sesame")
        self.no("check_fields", self.manager, "post", "buzzers", station | {"secret": "short"})
        self.ok(self.manager, "post", "buzzers", station)
        self.assertEqual(Buzzer.objects.get(table=self.t1).code, "open sesame")
        self.assertEqual(set(self.no("check_fields", self.manager, "post", "buzzers", station | {"table_id": self.t2.id})["fields"]), {"secret"})


class KitchenHomeTests(MoneyTestCase):
    def test_the_kitchen_at_a_glance(self):
        from service.models import Dish, Station

        tandoor = Station.objects.create(name="Tandoor")
        Dish.objects.filter(pk=self.roti.pk).update(station=tandoor)
        order = self.send(self.open(), (self.dal, 2), (self.roti, 3))
        home = self.ok(self.chef, "get", "kitchen/home")
        rows = {row["name"]: (row["new"], row["cooking"], row["ready"], row["late"]) for row in home["stations"]}
        self.assertEqual((rows, home["waiting"]), ({"Tandoor": (3, 0, 0, 0), "Other": (2, 0, 0, 0)}, []))
        ticket = next(t for t in self.ok(self.chef, "get", "kitchen")["tickets"] if t["station"] == "Tandoor")
        self.ok(self.chef, "post", f"kitchen/tickets/{ticket['id']}/move", {"to": "ready"})
        home = self.ok(self.chef, "get", "kitchen/home")
        self.assertEqual([(row["place"], row["dishes"]) for row in home["waiting"]], [("Table 1", ["3 × Roti"])])
        self.ok(self.waiter, "post", f"orders/{order['id']}/serve", {"line_ids": None})
        self.assertEqual(self.ok(self.chef, "get", "kitchen/home")["waiting"], [])
        self.assertEqual((home["items"], home["waste"]), ([], []))
        self.assertNotIn("price", json.dumps(home))
