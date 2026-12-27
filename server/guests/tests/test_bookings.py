"""Booking a table, online and by staff (CUS-015 to CUS-024, MGR and CSH bookings)."""

from datetime import date, timedelta
from smtplib import SMTPRecipientsRefused
from unittest import mock

from django.core import mail
from django.test import Client, override_settings
from django.utils import timezone

from guests.mail import send_booking_mails
from guests.management.commands.housekeeping import run_once
from people.models import AuditEntry
from restaurant.hours import at
from restaurant.models import Closure
from service import bookings
from service.bookings import STAY, end_missed, end_one
from service.models import Booking, Order, Table

from .base import ALWAYS, GuestTestCase, key


class OnlineBookingTests(GuestTestCase):
    def times(self, guests=2, day=None):
        found = self.ok(self.guest, "get", "site/booking-times", {"day": str(day or self.day), "guests": guests})
        return [timezone.localtime(timezone.datetime.fromisoformat(t)).strftime("%H:%M") for t in found["times"]], found["reason"]

    def test_a_guest_books_looks_and_cancels(self):
        booked = self.book(note="Window please").json()
        booking = Booking.objects.get()
        # The smallest table that is big enough, and the number written one way
        self.assertEqual((booking.table, booking.phone, booked["status"]), (self.t2, "+919876543210", "confirmed"))
        elsewhere = Client()  # the link is all it takes, on any phone
        self.assertEqual(self.ok(elsewhere, "get", f"site/bookings/{booked['code']}")["guests"], 2)
        self.assertTrue(Booking.objects.filter(status="confirmed").exists())  # looking never cancels
        self.assertEqual(self.ok(elsewhere, "post", f"site/bookings/{booked['code']}/cancel")["status"], "cancelled")
        self.no("not_found", elsewhere, "get", "site/bookings/wrong")

    def test_an_hour_stays_free_before_and_after_every_booking(self):
        for table in (self.t1, self.t3):
            Table.objects.filter(pk=table.pk).update(hold="blocked", hold_note="Painting")
        self.assertEqual(self.book("19:00").status_code, 200)
        times, _ = self.times()
        # 90 minutes at the table, and an hour on both sides: 16:30 to 19:00 and 19:00 to 21:30 are gone.
        self.assertIn("16:30", times)
        self.assertIn("21:30", times)
        for clock in ("17:00", "18:30", "19:00", "20:30", "21:00"):
            self.assertNotIn(clock, times)
            self.assertEqual(self.book(clock).json()["code"], "time_gone")

    def test_times_follow_the_opening_hours(self):
        self.rules(opening_hours=[[["11:00", "15:00"], ["18:00", "01:00"]]] * 7)
        times, _ = self.times()
        self.assertEqual([t for t in times if t < "16:00"], ["00:00", "11:00", "11:30", "12:00", "12:30", "13:00", "13:30", "14:00"])
        self.assertEqual(times[-1], "23:30")
        self.assertEqual(self.book("14:30").json()["code"], "time_gone")
        self.assertEqual(self.book("12:15").json()["code"], "time_gone")

    def test_a_page_without_times_says_why(self):
        self.assertEqual(self.times(guests=7)[1], "too_many")
        self.assertEqual(self.times(day=self.day + timedelta(days=80))[1], "out_of_range")
        self.assertEqual(self.times(day=self.day - timedelta(days=10))[1], "out_of_range")
        Closure.objects.create(first=self.day, last=self.day)
        self.assertEqual(self.times()[1], "closed")
        self.rules(opening_hours=[[]] * 7)
        self.assertEqual(self.times(day=self.day + timedelta(days=1))[1], "no_hours")
        self.rules(opening_hours=ALWAYS, online_bookings=False)
        self.assertEqual(self.times()[1], "off")
        self.assertEqual(self.book(day=self.day + timedelta(days=1)).json()["code"], "no_bookings")

    def test_only_at_least_an_hour_ahead(self):
        now = timezone.localtime()
        times, _ = self.times(day=now.date())
        soonest = now + timedelta(hours=1)
        self.assertTrue(all(t >= soonest.strftime("%H:%M") for t in times) or soonest.date() != now.date())

    def test_a_full_evening_and_the_same_tap_twice(self):
        body = {"key": key()}
        first, again = self.book(**body).json(), self.book(**body).json()
        self.assertEqual((first["code"], Booking.objects.count()), (again["code"], 1))
        self.assertEqual(self.book().status_code, 200)
        self.assertEqual(self.book().status_code, 200)
        self.assertEqual(Booking.objects.values("table").distinct().count(), 3)
        self.assertEqual(self.book().json()["code"], "time_gone")
        for n in range(24):
            Booking.objects.bulk_create(
                Booking(key=key(), code=key()[:32], table=t, starts_at=at(self.day, "00:00") + timedelta(hours=n), guests=2, status="confirmed", name="X")
                for t in (self.t1, self.t2, self.t3)
            )
        self.assertEqual(self.times(), ([], "full"))

    def test_a_phone_number_is_needed(self):
        for wrong in ("", "call me", "123"):
            self.assertEqual(self.book(phone=wrong).status_code, 422, wrong)

    def test_guests_never_see_other_guests(self):
        code = self.book(name="Somebody Private").json()["code"]
        site = self.guest.get("/api/site").content + self.guest.get(f"/api/site/booking-times?day={self.day}&guests=2").content
        self.assertNotIn(b"Private", site)
        self.assertNotIn("table", self.ok(self.guest, "get", f"site/bookings/{code}"))

    def test_too_many_bookings_from_one_address_have_to_wait(self):
        for _ in range(12):
            self.book("03:00")
        self.assertEqual(self.book().status_code, 429)


class StaffBookingTests(GuestTestCase):
    def body(self, clock="19:00", guests=2, **more):
        return {"key": key(), "starts_at": at(self.day, clock).isoformat(), "guests": guests, "name": "Ravi", "phone": "", **more}

    def soon(self, table, minutes=20, **more):
        start = timezone.now() + timedelta(minutes=minutes)
        return Booking.objects.create(key=key(), table=table, starts_at=start, guests=2, status="confirmed", name="Ravi", phone="+911", **more)

    def test_staff_and_website_agree(self):
        made = self.ok(self.cashier, "post", "bookings", self.body(table_id=self.t2.id))
        self.assertEqual((made["table"]["name"], made["made_by"]), ("2", "Cashier Person"))
        self.no("table_taken", self.cashier, "post", "bookings", self.body("20:00", table_id=self.t2.id))
        free = self.ok(self.cashier, "get", "bookings/free-tables", {"starts_at": at(self.day, "20:00").isoformat()})["tables"]
        self.assertEqual({t["name"]: t["taken"] for t in free}, {"1": False, "2": True, "3": False})
        self.book("20:00")
        self.assertEqual(Booking.objects.last().table, self.t1)  # the website knows about the booking staff made
        later = self.ok(self.cashier, "post", "bookings", self.body(guests=20))  # staff may choose the table later
        self.assertEqual((later["table"], later["status"], later["status_name"]), (None, "asked", "Reserved"))
        big = self.ok(self.cashier, "post", "bookings", self.body("12:00", guests=20, table_id=self.t3.id))  # staff may push tables together
        self.assertEqual(big["guests"], 20)

    def test_changing_a_booking(self):
        made = self.ok(self.manager, "post", "bookings", self.body(table_id=self.t2.id))
        moved = self.ok(self.manager, "put", f"bookings/{made['id']}", self.body("20:00", table_id=made["table"]["id"]))
        self.assertIn("T20:00", moved["starts_at"])
        self.assertEqual(AuditEntry.objects.get(action="booking_changed").details["at"][1][-8:], "08:00 PM")
        self.assertIsNone(self.ok(self.manager, "put", f"bookings/{made['id']}", self.body("20:00", guests=5))["table"])
        self.ok(self.manager, "post", f"bookings/{made['id']}/status", {"status": "cancelled", "reason": "They called"})
        self.no("wrong_state", self.manager, "put", f"bookings/{made['id']}", self.body())

    def test_requests_wait_for_an_answer_when_the_owner_wants_that(self):
        self.rules(bookings_wait=True)
        one, two = self.book().json(), self.book().json()
        self.assertEqual(one["status"], "asked")
        self.assertEqual([a["kind"] for a in self.ok(self.cashier, "get", "alerts")["alerts"]], ["booking", "booking"])
        first, second = Booking.objects.order_by("id")
        self.ok(self.cashier, "post", f"bookings/{first.id}/status", {"status": "confirmed"})
        self.ok(self.cashier, "post", f"bookings/{second.id}/status", {"status": "cancelled", "reason": "Private party"})
        self.assertEqual(self.ok(self.guest, "get", f"site/bookings/{one['code']}")["status"], "confirmed")
        self.assertEqual(self.ok(self.guest, "get", f"site/bookings/{two['code']}")["reason"], "Private party")

    def step(self, booking, status, client=None):
        return self.ok(client or self.cashier, "post", f"bookings/{booking.id}/status", {"status": status})

    def test_the_guests_arrive_and_leave(self):
        booking = self.soon(self.t1)
        state = lambda: next(t["state"] for t in self.ok(self.waiter, "get", "tables")["tables"] if t["name"] == "1")  # noqa: E731
        self.assertEqual(state(), "booked")
        self.no("not_allowed", self.waiter, "post", f"bookings/{booking.id}/status", {"status": "seated"})
        came = self.step(booking, "seated")
        self.assertEqual((came["status_name"], state(), self.step(booking, "seated")["order_id"]), ("Arrived", "busy", came["order_id"]))
        order = Order.objects.get()
        self.assertEqual((order.guests, order.guest_name, order.guest_phone), (2, "Ravi", "+911"))
        self.assertEqual(self.guest.get(f"/api/site/bookings/{booking.code}").json()["can_cancel"], False)
        self.no("wrong_state", self.guest, "post", f"site/bookings/{booking.code}/cancel")
        self.no("wrong_state", self.cashier, "post", f"bookings/{booking.id}/status", {"status": "no_show"})
        self.assertEqual((self.step(booking, "completed")["status"], state()), ("completed", "free"))  # nobody ordered
        self.no("wrong_state", self.cashier, "post", f"bookings/{booking.id}/status", {"status": "cancelled"})

    def test_a_table_with_dishes_stays_occupied_when_the_booking_is_completed(self):
        booking = self.soon(self.t1)
        Table.objects.update(waiter=self.staff["waiter"])
        order = self.ok(self.waiter, "get", f"orders/{self.step(booking, 'seated')['order_id']}")
        self.send(order, (self.dal, 1))
        self.step(booking, "completed")
        self.assertEqual(Order.objects.get().status, "open")

    def test_guests_without_a_table_and_at_a_table_where_others_sit(self):
        nowhere, there = self.soon(None), self.soon(self.t1)
        self.assertIsNone(self.step(nowhere, "seated")["order_id"])
        order = self.open(table=self.t1)  # staff may use a table that is kept
        self.assertEqual(self.step(there, "seated")["order_id"], order["id"])

    def test_somebody_from_the_waiting_list_never_gets_a_kept_table(self):
        self.soon(self.t1)
        party = self.ok(self.cashier, "post", "waiting", {"name": "Mina", "guests": 2, "phone": ""})["waiting"][-1]
        self.no("table_booked", self.waiter, "post", f"waiting/{party['id']}/seat", {"key": key(), "table_id": self.t1.id})

    def test_a_booked_table_cannot_be_removed(self):
        self.soon(self.t3)
        self.no("table_in_use", self.manager, "post", f"tables/{self.t3.id}/remove")

    def test_a_month_counts_who_comes_on_each_day(self):
        def made(day, clock, table=self.t2, status="confirmed"):
            Booking.objects.create(key=key(), table=table, starts_at=at(date(2030, *day), clock), guests=2, name="Ravi", status=status)

        made((5, 10), "12:00"), made((5, 10), "19:00", status="asked"), made((5, 10), "20:00", self.t1), made((5, 10), "21:00", status="cancelled")
        made((4, 30), "23:59"), made((5, 1), "00:00"), made((5, 31), "23:59"), made((6, 1), "00:00")
        days = lambda client: self.ok(client, "get", "bookings/month", {"month": "2030-05-17"})["days"]  # noqa: E731
        self.assertEqual([(d["day"], d["count"], d["active"], d["guests"]) for d in days(self.cashier)], [
            ("2030-05-01", 1, 1, 2), ("2030-05-10", 4, 3, 6), ("2030-05-31", 1, 1, 2)])  # fmt: skip
        self.assertEqual(days(self.chef), days(self.cashier))  # all staff read how many come
        month = lambda client: self.ok(client, "get", "bookings/month", {"month": "2030-05-01"})  # noqa: E731
        self.assertEqual([(month(c)["access"], len(month(c)["bookings"])) for c in (self.manager, self.waiter, self.owner, self.chef)],
            [("full", 6), ("operational", 6), ("operational", 6), ("summary", 0)])  # fmt: skip
        self.assertEqual({(b["phone"], b["deposit"]) for b in month(self.waiter)["bookings"]}, {("", None)})
        self.assertEqual(len(self.ok(self.cashier, "get", "bookings", {"since": "2030-05-31"})["bookings"]), 1)  # midnight belongs to the next day

    def test_guests_who_do_not_come(self):
        booking = self.soon(self.t1)
        Booking.objects.update(starts_at=timezone.now() - timedelta(minutes=20))
        self.assertEqual(end_missed(), 0)
        self.assertEqual(self.ok(self.cashier, "post", f"bookings/{booking.id}/status", {"status": "no_show"})["status"], "no_show")
        late = self.soon(self.t1)
        Booking.objects.filter(pk=late.pk).update(starts_at=timezone.now() - STAY - timedelta(minutes=1))
        self.assertGreaterEqual(run_once(), 1)
        late.refresh_from_db()
        self.assertEqual(late.status, "no_show")

    def test_the_clock_never_closes_a_booking_that_was_seated_just_now(self):
        booking = self.soon(self.t1)
        self.step(booking, "seated")
        Booking.objects.update(starts_at=timezone.now() - STAY - timedelta(minutes=1))
        self.assertFalse(end_one(booking.id))  # the clock had it on its list a moment before
        booking.refresh_from_db()
        self.assertEqual(booking.status, "seated")

    def test_one_booking_that_goes_wrong_does_not_keep_the_others_open(self):
        for table in (self.t1, self.t3):
            self.soon(table)
        Booking.objects.update(starts_at=timezone.now() - STAY - timedelta(minutes=1))
        first, real = Booking.objects.order_by("id").first().pk, bookings.end_booking

        def end(booking, *values):
            if booking.pk == first:
                raise RuntimeError("test")
            real(booking, *values)

        with mock.patch("service.bookings.end_booking", end), self.assertLogs("restroflow.clock", "ERROR"):
            self.assertEqual(end_missed(), 1)

    def test_who_sees_the_guests(self):
        self.soon(self.t1), self.soon(self.t2)
        Booking.objects.update(starts_at=timezone.localtime().replace(hour=23, minute=59, second=59))  # today, also when it is almost midnight
        seen = lambda client: self.ok(client, "get", "bookings")["bookings"]  # noqa: E731
        self.assertEqual(len(seen(self.cashier)), 2)
        for client in (self.waiter, self.owner):  # who comes and when, but not how to reach them
            self.assertEqual(
                [(b["table"]["name"], b["name"], b["phone"], b["email"], b["deposit"]) for b in seen(client)],
                [("1", "Ravi", "", "", None), ("2", "Ravi", "", "", None)],
            )
        self.assertEqual(self.call(self.chef, "get", "bookings").status_code, 403)
        self.no("not_allowed", self.waiter, "post", "bookings", self.body())
        # The kitchen and the Owner read how many come, never who.
        for client, path in ((self.chef, f"bookings/month?month={timezone.localdate()}"), (self.owner, "today")):
            self.assertNotIn("Ravi", str(self.ok(client, "get", path)))
        self.assertEqual(self.ok(self.owner, "get", "today")["booked"]["count"], 2)


@override_settings(EMAIL_HOST="mail.example.com", EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class BookingMailTests(GuestTestCase):
    def test_confirmation_change_and_reminder(self):
        code = self.book(email="Asha@Example.com").json()["code"]
        self.assertEqual((send_booking_mails(), send_booking_mails()), (1, 0))
        self.assertEqual(mail.outbox[0].to, ["asha@example.com"])
        self.assertIn(f"/booking/{code}", mail.outbox[0].body)
        self.assertIn("7:00 PM", mail.outbox[0].body)
        booking = Booking.objects.get()
        body = {"starts_at": at(self.day, "20:00").isoformat(), "guests": 2, "name": "Asha", "phone": "", "email": "asha@example.com"}
        self.ok(self.manager, "put", f"bookings/{booking.id}", body)
        self.assertEqual(send_booking_mails(), 1)
        self.assertIn("new time", mail.outbox[1].subject)
        # Within 24 hours of the visit: one reminder, once
        Booking.objects.update(made_at=timezone.now() - timedelta(days=9), starts_at=timezone.now() + timedelta(hours=20))
        Booking.objects.update(mailed_for=Booking.objects.get().starts_at)
        self.assertEqual((send_booking_mails(), send_booking_mails()), (1, 0))
        self.assertIn("See you soon", mail.outbox[2].subject)
        self.ok(self.guest, "post", f"site/bookings/{code}/cancel")
        self.assertEqual(send_booking_mails(), 1)
        self.assertIn("cancelled", mail.outbox[3].subject)

    def test_a_booking_of_the_staff_is_a_promise(self):
        body = {"key": key(), "starts_at": at(self.day, "20:00").isoformat(), "guests": 2, "name": "Asha", "phone": "", "email": "asha@example.com"}
        made = self.ok(self.manager, "post", "bookings", body)
        self.assertEqual((send_booking_mails(), send_booking_mails()), (1, 0))
        self.assertIn("Your table is booked", mail.outbox[0].subject)
        self.ok(self.manager, "post", f"bookings/{made['id']}/status", {"status": "confirmed"})
        self.assertEqual(send_booking_mails(), 0)  # they read it already
        self.assertEqual(self.ok(self.guest, "get", f"site/bookings/{Booking.objects.get().code}")["status"], "confirmed")

    def test_the_owner_can_switch_emails_off_and_a_broken_mail_server_changes_nothing(self):
        self.book(email="asha@example.com")
        self.rules(booking_emails=False, booking_reminders=False)
        self.assertEqual(send_booking_mails(), 0)
        self.rules(booking_emails=True)
        with override_settings(EMAIL_BACKEND="no.such.Backend"), self.assertLogs("housekeeping", "ERROR"):
            self.assertEqual(run_once([send_booking_mails]), 0)
        self.assertEqual(Booking.objects.get().status, "confirmed")
        self.assertEqual(send_booking_mails(), 1)  # and it is tried again

    def test_a_server_that_cannot_be_reached_is_asked_once_and_a_wrong_address_too(self):
        for clock in ("12:00", "19:00"):
            self.book(clock, email="asha@example.com")
        with mock.patch("guests.mail.send_mail", side_effect=TimeoutError) as asked, self.assertLogs("guests.mail", "ERROR"):
            with self.assertRaises(TimeoutError):
                send_booking_mails()
        self.assertEqual(asked.call_count, 1)
        for code, calls in ((450, 4), (550, 2)):  # "later, please" is tried again, "nobody has this address" is not
            refused = SMTPRecipientsRefused({"asha@example.com": (code, b"No")})
            with mock.patch("guests.mail.send_mail", side_effect=refused) as again, self.assertLogs("guests.mail", "ERROR"):
                send_booking_mails(), send_booking_mails()
            self.assertEqual(again.call_count, calls)
