import base64
import json
import ssl
import tempfile
import threading
import time
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from django.test import Client, SimpleTestCase
from django.utils import timezone

from connections.messages import NotFound, NotThere, collect, deliver, number_of, parts, send_messages, signature
from connections.models import Address, Key, Message, NotTaken, Platform
from guests.tests.base import GuestTestCase, at, key
from money.models import Bill
from people.models import AuditEntry
from service.models import Booking, Dish, Order

REAL = ssl.create_default_context
EVERY = ["order.created", "order.paid", "order.cancelled", "reservation.created", "campaign.message"]


class Software(GuestTestCase):
    def key(self, *rights, **more):
        body = {"name": "Phone robot", "rights": rights, "ends_on": str(timezone.localdate() + timedelta(days=30)), **more}
        return self.ok(self.owner, "post", "connections/keys", body)["secret"]

    def ask(self, secret, method, path, body=None):
        return self.call(Client(), method, f"connect/{path}", body, headers={"Authorization": f"Bearer {secret}"})

    def wanted(self, number="A-1", **more):
        return {"number": number, "items": [{"dish_id": self.dal.id, "quantity": 2}], "name": "Asha", "phone": "9876543210", **more}


class KeyTests(Software):
    def test_a_key_opens_only_what_it_was_made_for(self):
        calls = {
            "menu": ("get", "menu"), "read_orders": ("get", "orders"), "make_orders": ("post", "orders"), "book": ("get", "booking-times"),
        }  # fmt: skip
        for right in calls:
            secret = self.key(right)
            for other, (method, path) in calls.items():
                with self.subTest(right=right, call=path):
                    self.assertEqual(self.ask(secret, method, path).status_code == 403, right != other)
        self.assertEqual(self.call(Client(), "get", "connect/menu").json()["code"], "wrong_key")
        self.assertEqual(self.call(self.owner, "get", "connect/menu").json()["code"], "wrong_key")  # being signed in is not a key
        self.assertEqual(self.call(Client(), "get", "orders", headers={"Authorization": f"Bearer {secret}"}).status_code, 401)  # and a key is not a person

    def test_a_key_ends(self):
        secret = self.key("menu")
        self.assertEqual(self.ask(secret, "get", "menu").status_code, 200)
        key = Key.objects.get()
        self.assertIsNotNone(key.used_at)
        self.assertNotIn(secret, str(self.ok(self.owner, "get", "connections")))  # shown once
        self.assertNotIn(secret, key.secret_hash)
        body = {"name": "Phone robot", "rights": ["menu"], "ends_on": str(key.ends_on)}
        self.ok(self.owner, "put", f"connections/keys/{key.id}", {**body, "is_on": False})
        self.assertEqual(self.ask(secret, "get", "menu").status_code, 401)
        self.ok(self.owner, "put", f"connections/keys/{key.id}", body)
        fresh = self.ok(self.owner, "post", f"connections/keys/{key.id}/new")["secret"]
        self.assertEqual((self.ask(secret, "get", "menu").status_code, self.ask(fresh, "get", "menu").status_code), (401, 200))
        Key.objects.update(ends_on=timezone.localdate())
        self.assertEqual(self.ask(fresh, "get", "menu").status_code, 200)
        Key.objects.update(ends_on=timezone.localdate() - timedelta(days=1))
        self.assertEqual(self.ask(fresh, "get", "menu").status_code, 401)
        self.ok(self.owner, "delete", f"connections/keys/{key.id}")
        self.assertEqual(
            set(AuditEntry.objects.values_list("action", flat=True)) & {"key_added", "key_changed", "key_removed"}, {"key_added", "key_changed", "key_removed"}
        )

    def test_limits(self):
        today = timezone.localdate()
        for day in (today - timedelta(days=1), today + timedelta(days=800)):
            self.no("check_fields", self.owner, "post", "connections/keys", {"name": "Robot", "rights": ["menu"], "ends_on": str(day)})
        self.no("check_fields", self.owner, "post", "connections/keys", {"name": "Robot", "rights": ["everything"], "ends_on": str(today)})
        self.no("not_allowed", self.manager, "get", "connections")
        secret = self.key("menu")
        with mock.patch("connections.keys.A_MINUTE", 2):
            self.assertEqual([self.ask(secret, "get", "menu").status_code for _ in range(3)], [200, 200, 429])
        for _ in range(19):
            self.key("menu")
        self.no("too_many", self.owner, "post", "connections/keys", {"name": "Robot", "rights": ["menu"], "ends_on": str(today)})

    def test_an_order_is_made_once_and_at_our_prices(self):
        secret = self.key("make_orders", "read_orders")
        body = self.wanted(total=1, items=[{"dish_id": self.dal.id, "quantity": 2, "price": 1}])
        made = self.ask(secret, "post", "orders", body).json()
        self.assertEqual((made["total"], made["came_from"], made["their_number"], made["stage"]), (42000, "Phone robot", "A-1", "received"))
        self.assertEqual(self.ask(secret, "post", "orders", body).json()["id"], made["id"])
        self.assertNotEqual(self.ask(self.key("make_orders"), "post", "orders", body).json()["id"], made["id"])  # another key has its own numbers
        self.assertEqual(Order.objects.count(), 2)
        self.assertNotIn("name", made)
        self.assertNotIn("phone", self.ask(secret, "get", f"orders/{made['id']}").json())
        self.assertEqual(self.ask(self.key("read_orders", "personal"), "get", f"orders/{made['id']}").json()["phone"], "+919876543210")
        listed = self.ask(secret, "get", "orders").json()["orders"]
        self.assertEqual(len(self.ask(secret, "get", f"orders?after={listed[0]['id']}").json()["orders"]), 1)

    def test_an_order_follows_the_rules_of_takeaway(self):
        secret = self.key("make_orders")
        self.rules(takeaway_waits=True)
        self.assertEqual(self.ask(secret, "post", "orders", self.wanted()).json()["stage"], "waiting")
        self.assertEqual(self.ask(secret, "post", "orders", self.wanted("A-2", items=[{"code": "none"}])).json()["code"], "unknown_dish")
        self.rules(is_paused=True)
        self.assertEqual(self.ask(secret, "post", "orders", self.wanted("A-3")).json()["code"], "paused")
        self.rules(is_paused=False, opening_hours=[[]] * 7)
        self.assertEqual(self.ask(secret, "post", "orders", self.wanted("A-3")).json()["code"], "closed_now")
        Dish.objects.update(is_available=False)
        self.assertEqual(Order.objects.count(), 1)

    def test_the_menu_and_a_booking(self):
        Dish.objects.filter(pk=self.dal.pk).update(code="D1")
        dish = self.ask(self.key("menu"), "get", "menu").json()["categories"][0]["dishes"][0]
        self.assertEqual((dish["name"], dish["price"], dish["code"]), ("Dal", 20000, "D1"))
        secret = self.key("book")
        times = self.ask(secret, "get", f"booking-times?day={self.day}&guests=2").json()["times"]
        self.assertTrue(times)
        body = {"number": "B-1", "starts_at": at(self.day, "19:00").isoformat(), "guests": 2, "name": "Asha", "phone": "9876543210"}
        first = self.ask(secret, "post", "bookings", body).json()
        self.assertEqual(self.ask(secret, "post", "bookings", body).json()["id"], first["id"])
        self.assertEqual(Booking.objects.get().status, "confirmed")
        self.assertEqual(self.ask(secret, "post", "bookings", {**body, "number": "B-2", "phone": ""}).status_code, 422)


class AddressTests(SimpleTestCase):
    def test_only_addresses_on_the_internet(self):
        for url in (
            "http://example.com/x",
            "https://",
            "ftp://example.com",
            "https://me:pass@example.com",
            "https://exa mple.com",
            "https://example.com:99999",
            "file:///etc/passwd",
            "https://example.com/\nX: y",
        ):
            with self.subTest(url), self.assertRaises(NotThere):
                parts(url)
        self.assertEqual(parts("https://example.com:8443/a?b=1"), ("example.com", 8443, "/a?b=1"))
        inside = ["127.0.0.1", "10.1.2.3", "172.20.0.2", "192.168.1.5", "169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1"]
        for ip in inside:
            with self.subTest(ip), self.assertRaisesMessage(NotThere, "inside your own network"):
                number_of(ip, 443)
        rows = lambda *ips: [(None, None, None, "", (ip, 443)) for ip in ips]  # noqa: E731
        with mock.patch("socket.getaddrinfo", return_value=rows("93.184.216.34", "10.0.0.1")), self.assertRaises(NotThere):
            number_of("mixed.example", 443)
        with mock.patch("socket.getaddrinfo", return_value=rows("93.184.216.34")):
            self.assertEqual(number_of("fine.example", 443), "93.184.216.34")
        with mock.patch("socket.getaddrinfo", side_effect=OSError), self.assertRaises(NotFound):
            number_of("gone.example", 443)

    def test_the_example_of_the_standard(self):
        """From the page of Standard Webhooks and its libraries."""
        body = b'{"test": 2432232314}'
        made = signature("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", "1614265330", body)
        self.assertEqual(made, "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=")


class Receiver:
    """A real server with a real certificate, for the name example.com."""

    def __init__(self):
        self.answer, self.got = 200, []
        receiver = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                receiver.got.append((dict(self.headers), self.rfile.read(int(self.headers["Content-Length"]))))
                self.send_response(receiver.answer)
                self.send_header("Location", "https://example.com/elsewhere")
                self.end_headers()

            def log_message(self, *args):
                pass

        key, name = ec.generate_private_key(ec.SECP256R1()), x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "example.com")])
        now = datetime.now(UTC)
        made = (
            x509.CertificateBuilder()
            .subject_name(name)
            .issuer_name(name)
            .public_key(key.public_key())
            .serial_number(1)
            .not_valid_before(now - timedelta(days=1))
            .not_valid_after(now + timedelta(days=1))
        )
        made = (
            made.add_extension(x509.SubjectAlternativeName([x509.DNSName("example.com")]), False)
            .add_extension(x509.BasicConstraints(True, None), True)
            .sign(key, hashes.SHA256())
        )
        self.file = tempfile.NamedTemporaryFile(suffix=".pem")
        self.file.write(
            made.public_bytes(serialization.Encoding.PEM)
            + key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        )
        self.file.flush()
        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(self.file.name)
        self.server.socket = context.wrap_socket(self.server.socket, server_side=True)
        self.port = self.server.server_port
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.file.close()

    def bodies(self):
        return [json.loads(body) for _, body in self.got]


class ToldTests(Software):
    def setUp(self):
        super().setUp()
        self.there = Receiver()
        self.addCleanup(self.there.close)
        for patch in (
            mock.patch("connections.messages.number_of", return_value="127.0.0.1"),
            mock.patch("connections.messages.ssl.create_default_context", side_effect=lambda: REAL(cafile=self.there.file.name)),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def add(self, *events, host="example.com", **more):
        body = {"name": "Accounts", "url": f"https://{host}:{self.there.port}/in", "events": events or EVERY, **more}
        self.secret = self.ok(self.owner, "post", "connections/addresses", body)["secret"]
        return Address.objects.latest("id")

    def test_what_happens_is_told_once_and_signed(self):
        self.send(self.open(), (self.dal, 1))
        self.add()
        send_messages()
        self.assertEqual(self.there.got, [])  # nothing from before it was added
        self.paid((self.dal, 1))
        self.book()
        send_messages()
        send_messages()
        told = self.there.bodies()
        self.assertEqual(sorted(one["event"] for one in told), ["order.created", "order.paid", "reservation.created"])
        self.assertNotIn("Asha", str(told))
        self.assertNotIn("98765", str(told))
        paid = next(one for one in told if one["event"] == "order.paid")
        self.assertEqual(paid["order"]["total"], Bill.objects.get().total)
        headers, body = self.there.got[0]
        headers = {name.lower(): value for name, value in headers.items()}
        self.assertEqual(headers["webhook-signature"], signature(self.secret, headers["webhook-id"], headers["webhook-timestamp"], body))
        self.assertEqual(json.loads(body)["id"], headers["webhook-id"])

    def test_only_what_was_chosen_and_nothing_while_it_is_off(self):
        address = self.add("order.cancelled")
        order = self.open()
        self.send(order, (self.dal, 1))
        send_messages()
        self.assertEqual(self.there.got, [])
        self.ok(self.manager, "post", f"orders/{order['id']}/cancel", {"reason": "They left"})
        send_messages()
        self.assertEqual([one["event"] for one in self.there.bodies()], ["order.cancelled"])
        body = {"name": "Accounts", "url": address.url, "events": EVERY}
        self.ok(self.owner, "put", f"connections/addresses/{address.id}", {**body, "is_on": False})
        self.open()
        send_messages()
        self.ok(self.owner, "put", f"connections/addresses/{address.id}", body)
        send_messages()
        self.assertEqual(len(self.there.got), 1)  # what happened while it was off stays untold

    def test_a_campaign_is_handed_to_another_program(self):
        self.ok(self.manager, "post", "customers", {"name": "Nila Bose", "phone": "98765 43210"})
        self.ok(self.manager, "post", "customers", {"name": "Said no", "phone": "90000 00002", "no_adverts": True})
        campaign = self.ok(self.manager, "post", "campaigns", {"name": "Diwali", "way": "whatsapp", "text": "Come and try our new menu."})["campaigns"][0]
        self.no("no_sender", self.manager, "post", f"campaigns/{campaign['id']}/send")
        self.add("campaign.message")
        self.assertEqual(self.ok(self.manager, "post", f"campaigns/{campaign['id']}/send"), {"people": 1})
        send_messages()
        send_messages()
        wanted = {"id": campaign["id"], "channel": "whatsapp", "to": "+919876543210", "name": "Nila Bose", "message": "Come and try our new menu."}
        self.assertEqual([one["campaign"] for one in self.there.bodies()], [wanted])
        self.assertEqual(self.ok(self.manager, "get", "campaigns")["campaigns"][0]["last"]["sent"], 1)

    def test_it_is_tried_again_and_then_given_up(self):
        self.add("order.created")
        self.there.answer = 500
        self.open()
        send_messages()
        message = Message.objects.get()
        self.assertEqual((message.tries, message.answer, message.arrived_at), (1, "Answered with 500", None))
        send_messages()
        self.assertEqual(len(self.there.got), 1)  # not before its time
        for _ in range(9):
            Message.objects.filter(next_at__isnull=False).update(next_at=timezone.now())
            send_messages()
        message.refresh_from_db()
        self.assertEqual((message.tries, message.next_at), (6, None))
        self.assertEqual(len({headers.get("webhook-id") or headers["Webhook-Id"] for headers, _ in self.there.got}), 1)  # the same message each time
        self.assertIn("Accounts does not get our messages", str(self.ok(self.owner, "get", "alerts")))
        self.assertNotIn("Accounts", str(self.ok(self.manager, "get", "alerts")))
        self.there.answer = 204
        self.ok(self.owner, "post", f"connections/messages/{message.id}/again")
        message.refresh_from_db()
        self.assertIsNotNone(message.arrived_at)
        self.assertNotIn("Accounts", str(self.ok(self.owner, "get", "alerts")))

    def test_one_message_that_cannot_be_sent_does_not_hold_up_the_others(self):
        broken, fine = self.add("order.created"), self.add("reservation.created")
        self.open()
        self.book()
        real = deliver
        with mock.patch("connections.messages.deliver", side_effect=lambda message: 1 / 0 if message.address_id == broken.id else real(message)):
            with self.assertLogs("restroflow.clock", "ERROR"):
                send_messages()
        self.assertEqual([one["event"] for one in self.there.bodies()], ["reservation.created"])
        real = collect
        self.book()
        with mock.patch("connections.messages.collect", side_effect=lambda address: 1 / 0 if address == broken else real(address)):
            with self.assertLogs("restroflow.clock", "ERROR"):
                send_messages()
        self.assertEqual(Message.objects.filter(address=fine, arrived_at__isnull=False).count(), 2)

    def test_it_does_not_follow_and_checks_the_certificate(self):
        address = self.add("order.created")
        self.there.answer = 302
        found = self.ok(self.owner, "post", f"connections/addresses/{address.id}/test")["addresses"][0]["messages"][0]
        self.assertEqual((found["answer"], found["arrived_at"], len(self.there.got)), ("Answered with 302", None, 1))
        other = self.add("order.created", host="other.example")
        found = self.ok(self.owner, "post", f"connections/addresses/{other.id}/test")["addresses"][1]["messages"][0]
        self.assertEqual(found["answer"], "Its certificate is not valid.")
        self.assertEqual(len(self.there.got), 1)

    def test_splitting_and_joining_are_not_told_as_new_or_cancelled(self):
        self.add()
        order = self.open()
        self.send(order, (self.dal, 1), (self.roti, 1))
        lines = Order.objects.get().lines.order_by("id")
        second = self.ok(self.manager, "post", f"orders/{order['id']}/split", {"key": key(), "items": [{"line_id": lines[0].id, "quantity": 1}]})
        self.ok(self.manager, "post", f"orders/{second['id']}/join", {"to": order["id"]})
        send_messages()
        self.assertEqual([one["event"] for one in self.there.bodies()], ["order.created"])


class InsideTests(Software):
    def test_an_address_in_our_own_network_is_refused(self):
        for url in ("https://127.0.0.1/x", "https://192.168.1.5/x", "https://169.254.169.254/latest", "http://example.com"):
            self.no("check_fields", self.owner, "post", "connections/addresses", {"name": "Inside", "url": url, "events": ["order.created"]})
        with mock.patch("socket.getaddrinfo", side_effect=OSError):
            self.ok(self.owner, "post", "connections/addresses", {"name": "Later", "url": "https://later.example/x", "events": ["order.created"]})
        # A name that pointed to the internet when it was saved, and points inside now
        address = Address.objects.get()
        collect(address)
        with mock.patch("socket.getaddrinfo", return_value=[(None, None, None, "", ("10.0.0.7", 443))]), mock.patch("socket.create_connection") as goes:
            found = self.ok(self.owner, "post", f"connections/addresses/{address.id}/test")["addresses"][0]["messages"][0]
        self.assertIn("inside your own network", found["answer"])
        goes.assert_not_called()


class AppTests(Software):
    def setUp(self):
        super().setUp()
        self.secret = self.ok(self.owner, "post", "connections/platforms", {"name": "Zomato"})["secret"]
        self.platform = Platform.objects.get()
        Dish.objects.filter(pk=self.dal.pk).update(code="D1")

    def brings(self, body, secret=None, at=None, code=None):
        raw, now = json.dumps(body).encode(), str(int(at or time.time()))
        headers = {"webhook-id": "m1", "webhook-timestamp": now, "webhook-signature": signature(secret or self.secret, "m1", now, raw)}
        return Client(enforce_csrf_checks=True).post(f"/api/orders-from/{code or self.platform.code}", raw, content_type="application/json", headers=headers)

    def order(self, number="Z-9", **more):
        return {"number": number, "items": [{"code": "d1", "quantity": 2}], "name": "Asha", **more}

    def test_a_signed_order_waits_for_staff(self):
        made = self.brings(self.order(total=5, items=[{"code": "d1", "quantity": 2, "price": 1}]))
        self.assertEqual(made.status_code, 200, made.content)
        self.assertEqual(self.brings(self.order()).json()["order"], made.json()["order"])
        order = Order.objects.get()
        self.assertEqual((order.source, order.place, order.lines.get().unit_price), ("platform", "Zomato Z-9", 20000))
        self.assertIn("New order from Zomato", str(self.ok(self.cashier, "get", "alerts")))
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"], [])
        waiting = self.ok(self.cashier, "get", "guest-orders")["orders"][0]
        self.ok(self.cashier, "post", f"tickets/{waiting['ticket_id']}/answer", {"accept": True})
        self.assertEqual(len(self.ok(self.chef, "get", "kitchen")["tickets"]), 1)

    def test_a_wrong_signature_opens_nothing(self):
        old = time.time() - 600
        for response in (
            self.brings(self.order(), secret="whsec_" + base64.b64encode(b"x" * 32).decode()),
            self.brings(self.order(), at=old),
            self.brings(self.order(), code="elsewhere"),
            self.call(Client(), "post", f"orders-from/{self.platform.code}", self.order()),
            self.call(self.owner, "post", f"orders-from/{self.platform.code}", self.order()),
        ):
            self.assertEqual((response.status_code, response.json()["code"]), (403, "wrong_signature"))
        for moment in ("²", "9" * 5000, ""):
            headers = {"webhook-id": "m1", "webhook-timestamp": moment, "webhook-signature": "v1,x"}
            self.assertEqual(Client().post(f"/api/orders-from/{self.platform.code}", {}, content_type="application/json", headers=headers).status_code, 403)
        self.platform.is_on = False
        self.platform.save()
        self.assertEqual(self.brings(self.order()).status_code, 403)
        self.assertEqual((Order.objects.count(), NotTaken.objects.count()), (0, 0))

    def test_an_unknown_dish_stops_the_whole_order_and_staff_hear_of_it(self):
        response = self.brings(self.order(items=[{"code": "D1"}, {"code": "D7"}, {"dish_id": 99999}]))
        self.assertEqual((response.status_code, response.json()["message"]), (422, "Not on our menu: D7, 99999. The whole order was not taken."))
        self.assertFalse(Order.objects.exists())
        self.assertIn("Order Z-9 from Zomato was not taken", str(self.ok(self.cashier, "get", "alerts")))
        row = self.ok(self.cashier, "get", "guest-orders")["not_taken"][0]
        self.ok(self.cashier, "post", f"orders-from/not-taken/{row['id']}/seen")
        self.assertNotIn("Z-9", str(self.ok(self.cashier, "get", "alerts")))
        self.assertEqual(self.brings(self.order(items=[])).json()["code"], "check_fields")
        Dish.objects.filter(pk=self.roti.pk).update(code="D7")
        self.assertEqual(self.brings(self.order(items=[{"code": "D1"}, {"code": "D7"}])).status_code, 200)
        self.assertFalse(NotTaken.objects.exists())

    def test_staff_also_hear_of_an_order_that_nobody_can_read(self):
        self.assertEqual(self.brings(self.order(phone="+91 80XXXX1234")).json()["code"], "check_fields")
        self.assertEqual(self.brings(["half an order"]).json()["code"], "check_fields")
        self.assertEqual(set(NotTaken.objects.values_list("number", flat=True)), {"Z-9", "?"})
        self.assertIn("Order Z-9 from Zomato was not taken", str(self.ok(self.cashier, "get", "alerts")))
        self.assertEqual(self.brings(self.order()).status_code, 200)
        self.assertEqual(NotTaken.objects.get().number, "?")

    def test_the_app_pays_the_gst_on_food_but_not_on_goods(self):
        Dish.objects.filter(pk=self.roti.pk).update(hsn="2202", gst_rate=18)
        self.brings(self.order(items=[{"code": "d1", "quantity": 2}, {"dish_id": self.roti.id}]))
        order = Order.objects.get()
        self.ok(self.cashier, "post", f"tickets/{order.tickets.get().id}/answer", {"accept": True})
        bill = self.issue(self.ok(self.cashier, "post", f"orders/{order.id}/bill"))
        kept = Bill.objects.get()
        # 2 dal at 200.00 without GST, 1 bottle at 30.00 with 18%
        self.assertEqual((kept.taxable, kept.cgst, kept.sgst), (43000, 270, 270))
        self.assertEqual({line.name: line.supply for line in kept.lines.all()}, {"Dal": "app", "Roti": "taxable"})
        self.pay(bill, method="other")
        report = self.ok(self.owner, "get", "reports/view/gst")
        self.assertEqual({row[0]: row[3] for row in report["rows"]}, {"GST 18%": 3000, "GST paid by the delivery app": 40000})

    def test_when_the_restaurant_pays_the_gst_itself(self):
        self.ok(self.owner, "put", f"connections/platforms/{self.platform.id}", {"name": "Zomato", "pays_gst": False})
        self.brings(self.order())
        order = Order.objects.get()
        self.ok(self.cashier, "post", f"tickets/{order.tickets.get().id}/answer", {"accept": True})
        self.issue(self.ok(self.cashier, "post", f"orders/{order.id}/bill"))
        self.assertEqual(Bill.objects.get().cgst, 1000)

    def test_an_app_order_stays_as_the_app_sold_it(self):
        self.brings(self.order())
        order = Order.objects.get()
        self.ok(self.cashier, "post", f"tickets/{order.tickets.get().id}/answer", {"accept": True})
        body = {"key": "11111111-1111-4111-8111-111111111111", "items": self.items((self.roti, 1))}
        self.no("app_order", self.manager, "post", f"orders/{order.id}/send", body)
        self.no("app_order", self.manager, "post", f"orders/{self.open()['id']}/join", {"to": order.id})

    def test_a_new_secret_stops_the_old_one(self):
        fresh = self.ok(self.owner, "post", f"connections/platforms/{self.platform.id}/new")["secret"]
        self.assertEqual(self.brings(self.order()).status_code, 403)
        self.assertEqual(self.brings(self.order(), secret=fresh).status_code, 200)
        self.no("check_fields", self.owner, "post", "connections/platforms", {"name": "zomato"})
