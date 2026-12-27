import logging
import sys
from datetime import timedelta
from unittest import mock

from django.db import OperationalError
from django.utils import timezone

from guests.management.commands.housekeeping import run_once
from money.alerts import alerts_for
from office.models import Note
from office.notes import write_notes
from people.permissions import Role
from restroflow.faults import TellOwner, tell_owner
from service.tests.base import ServiceTestCase


class NoteTests(ServiceTestCase):
    def notes(self, client):
        return self.ok(client, "get", "notes")

    def ready(self):
        order = self.send(self.open(), (self.dal, 2))
        self.kitchen("ready")
        return order

    def test_the_owner_hears_of_a_fault_once_a_day(self):
        for number in (17, 18):
            tell_owner(f"Internal Server Error: /api/orders/{number}")
        note = self.notes(self.owner)["notes"][0]
        self.assertEqual((len(self.notes(self.owner)["notes"]), note["kind"]), (1, "unusual"))
        self.assertIn("/api/orders/#", note["text"])
        self.assertFalse(Note.objects.exclude(person__role=Role.OWNER).exists())
        for number in range(30):
            tell_owner("x" * (number + 1))
        self.assertEqual(Note.objects.count(), 20)

    def test_only_real_faults_are_told(self):
        def told(error):
            with mock.patch("restroflow.faults.threading.Thread") as thread:
                try:
                    raise error
                except Exception:
                    TellOwner().emit(logging.LogRecord("x", logging.ERROR, "", 0, "It broke", (), sys.exc_info()))
            return thread.called

        self.assertEqual((told(ValueError()), told(OperationalError())), (True, False))

    def test_food_is_ready_for_the_waiter_of_the_table_only(self):
        order = self.ready()
        self.assertEqual(self.ok(self.waiter, "get", "alerts")["unread"], 1)
        note = self.notes(self.waiter)["notes"][0]
        self.assertEqual((note["kind"], note["to"], note["is_read"]), ("ready", f"/orders/{order['id']}", False))
        self.assertIn("2 × Dal", note["text"])
        self.ok(self.manager, "get", "alerts")
        self.assertNotIn("ready", [n["kind"] for n in self.notes(self.manager)["notes"]])

    def test_it_stays_after_the_food_is_served_and_is_read_once(self):
        order = self.ready()
        run_once()  # the clock writes it, although no screen of the waiter is open
        self.ok(self.waiter, "post", f"orders/{order['id']}/serve")
        found = self.notes(self.waiter)
        self.assertEqual((found["unread"], len(found["notes"])), (1, 1))
        key = found["notes"][0]["key"]
        self.assertEqual(self.ok(self.manager, "post", "notes/read", {"keys": [key]})["unread"], self.notes(self.manager)["unread"])
        self.assertEqual(self.notes(self.waiter)["unread"], 1)  # nobody reads for somebody else
        self.assertEqual(self.ok(self.waiter, "post", "notes/read", {"keys": [key]})["unread"], 0)
        self.assertEqual(self.ok(self.waiter, "post", "notes/read", {"keys": [key], "is_read": False})["unread"], 1)
        self.assertEqual(self.ok(self.waiter, "post", "notes/read")["unread"], 0)
        run_once()
        self.assertEqual(self.notes(self.waiter)["unread"], 0)

    def test_the_kitchen_is_not_told_about_every_ticket_and_old_notes_go(self):
        self.ready()
        self.ok(self.chef, "get", "alerts")
        self.assertEqual(self.notes(self.chef)["notes"], [])
        run_once()
        self.assertTrue(Note.objects.exists())
        with mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(days=15)):
            run_once()
        self.assertEqual(set(Note.objects.values_list("person__role", flat=True)) - {Role.MANAGER, Role.OWNER}, set())

    def test_one_person_whose_news_fails_does_not_silence_the_others(self):
        self.ready()
        real = alerts_for
        with mock.patch("office.notes.alerts_for", side_effect=lambda person: 1 / 0 if person.role == Role.OWNER else real(person)):
            with self.assertLogs("restroflow.clock", "ERROR"):
                write_notes()
        self.assertTrue(Note.objects.filter(person__role=Role.WAITER, kind="ready").exists())

    def test_a_planned_order_that_is_due(self):
        order = self.open()
        at = timezone.now() + timedelta(minutes=20)
        self.send(order, (self.dal, 1), due_at=at.isoformat())
        with mock.patch("django.utils.timezone.now", return_value=at + timedelta(minutes=1)):
            run_once()
            self.waiter = self.client_for(Role.WAITER)
            self.assertIn("planned", [a["kind"] for a in self.ok(self.waiter, "get", "alerts")["alerts"]])
        self.assertIn("planned", list(Note.objects.filter(person__role=Role.WAITER).values_list("kind", flat=True)))
