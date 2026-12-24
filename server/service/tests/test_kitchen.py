"""What the kitchen can do on its own screen, and what it is not told."""

import uuid
from datetime import timedelta
from unittest import mock

from django.utils import timezone

from guests.tests.base import GuestTestCase
from restaurant.models import Restaurant
from service.models import Dish, Order, Ticket


class KitchenTests(GuestTestCase):
    def ticket(self, order=0):
        return self.ok(self.chef, "get", "kitchen")["tickets"][order]

    def test_first_or_on_hold_and_work_takes_it_up_again(self):
        order = self.open()
        self.send(order, (self.dal, 1))
        path = f"kitchen/tickets/{self.ticket()['id']}"
        self.assertTrue(self.ok(self.chef, "post", f"{path}/mark", {"is_priority": True})["is_priority"])
        held = self.ok(self.chef, "post", f"{path}/mark", {"on_hold": True})
        self.assertTrue(held["on_hold"] and held["is_priority"])
        self.assertTrue(self.ok(self.waiter, "get", f"orders/{order['id']}")["tickets"][0]["on_hold"])
        Ticket.objects.update(sent_at=timezone.now() - timedelta(hours=1))
        self.assertEqual(self.ok(self.chef, "get", "kitchen/home")["late"], [])  # it waits on purpose
        self.assertEqual(self.ok(self.chef, "get", "kitchen/now")["late"], 0)
        self.assertFalse(self.ok(self.chef, "post", f"{path}/move", {"to": "cooking"})["on_hold"])
        self.assertEqual(self.ok(self.chef, "get", "kitchen/now")["late"], 1)
        self.no("not_allowed", self.waiter, "post", f"{path}/mark", {"on_hold": True})
        self.kitchen("ready")
        self.ok(self.waiter, "post", f"orders/{order['id']}/serve")
        self.no("already_done", self.chef, "post", f"{path}/mark", {"on_hold": True})

    def test_the_kitchen_hands_out_what_is_ready(self):
        order = self.open()
        self.send(order, (self.dal, 1), (self.roti, 2))
        ticket = self.ticket()
        path = f"kitchen/tickets/{ticket['id']}"
        self.no("nothing_ready", self.chef, "post", f"{path}/served")
        self.ok(self.chef, "post", f"kitchen/lines/{ticket['lines'][0]['id']}/move", {"to": "ready"})
        self.assertEqual({line["status"] for line in self.ok(self.chef, "post", f"{path}/served")["lines"]}, {"served", "new"})
        self.no("not_allowed", self.waiter, "post", f"{path}/served")

    def test_a_paid_takeaway_ends_when_the_kitchen_hands_it_over(self):
        order = self.ok(self.cashier, "post", "orders", {"key": str(uuid.uuid4()), "kind": "takeaway"})
        self.send(order, (self.dal, 1), client=self.cashier)
        self.kitchen("ready")
        Order.objects.update(is_paid=True)
        self.ok(self.chef, "post", f"kitchen/tickets/{self.ticket()['id']}/served")
        self.assertEqual(Order.objects.get().status, "closed")

    def test_the_kitchen_answers_guests_but_not_about_the_payment(self):
        self.rules(first_table_order_waits=True)
        self.more(self.at_table(), (self.dal, 2))
        waiting = self.ok(self.chef, "get", "kitchen")["to_answer"][0]
        self.assertEqual((waiting["place"], waiting["dishes"][0]["quantity"]), ("Table 1", 2))
        self.assertNotIn("Asha", str(waiting))
        self.assertIn("New order from Table 1", [row["text"] for row in self.ok(self.chef, "get", "alerts")["alerts"]])
        path = f"kitchen/tickets/{waiting['id']}/answer"
        self.no("no_reason", self.chef, "post", path, {"accept": False})
        self.no("not_allowed", self.waiter, "post", path, {"accept": True})
        Ticket.objects.update(waits_for="payment")
        self.no("already_decided", self.chef, "post", path, {"accept": True})
        Ticket.objects.update(waits_for="staff")
        self.assertEqual(self.ok(self.chef, "post", path, {"accept": True}), {"accepted": True})
        self.no("already_decided", self.chef, "post", path, {"accept": True})

    def test_who_to_call_about_a_ticket(self):
        body = {"key": str(uuid.uuid4()), "kind": "takeaway", "guest_name": "Asha", "guest_phone": "98765 43210", "way": "phone"}
        order = self.ok(self.cashier, "post", "orders", body)
        self.send(order, (self.dal, 1), client=self.cashier)
        ticket = self.ticket()
        self.assertTrue(ticket["has_phone"])
        self.assertNotIn("Asha", str(self.ok(self.chef, "get", "kitchen")))
        found = self.ok(self.chef, "get", f"kitchen/tickets/{ticket['id']}/guest")
        self.assertEqual(found["name"], "Asha")
        self.assertIn(f"Hello%20Asha%2C%20this%20is%20Test%20Kitchen%20about%20your%20order%20{order['id']}.", found["whatsapp"])
        self.kitchen("ready")
        self.assertIn("is%20ready.", self.ok(self.cashier, "get", f"orders/{order['id']}")["whatsapp"])
        self.assertEqual(self.ok(self.owner, "get", f"orders/{order['id']}")["whatsapp"], "")
        self.no("not_allowed", self.waiter, "get", f"kitchen/tickets/{ticket['id']}/guest")

    def test_sold_out_until_a_time_of_the_day(self):
        now = timezone.make_aware(timezone.datetime(2026, 12, 24, 15, 0))
        with mock.patch("service.menu.timezone.now", return_value=now), mock.patch("service.menu.timezone.localdate", return_value=now.date()):
            for clock, day in (("18:30", 24), ("11:00", 25)):
                self.ok(self.manager, "put", f"dishes/{self.dal.id}/availability", {"is_available": False, "until": clock})
                back = timezone.localtime(Dish.objects.get(pk=self.dal.id).returns_at)
                self.assertEqual((back.day, f"{back:%H:%M}"), (day, clock))

    def test_the_kitchen_sees_how_many_come_but_not_who(self):
        Restaurant.objects.update(online_bookings=True)
        self.assertEqual(self.book(note="Asha's birthday").status_code, 200)
        path = f"bookings?since={self.day}"
        [seen] = self.ok(self.chef, "get", path)["bookings"]
        self.assertEqual((seen["guests"], seen["name"], seen["phone"], seen["note"], seen["whatsapp"], seen["deposit"]), (2, "", "", "", "", None))
        self.assertEqual(len(self.ok(self.chef, "get", f"{path}&text=Nobody")["bookings"]), 1)  # a search would tell who comes
        self.assertEqual(self.ok(self.chef, "get", f"bookings/month?month={self.day}")["days"][0]["count"], 1)
        [full] = self.ok(self.manager, "get", path)["bookings"]
        self.assertTrue(full["by_guest"] and "Hello%20Asha" in full["whatsapp"])
        self.assertEqual(self.ok(self.manager, "get", f"{path}&of=staff")["bookings"], [])
        self.assertEqual(len(self.ok(self.manager, "get", f"{path}&of=online")["bookings"]), 1)
