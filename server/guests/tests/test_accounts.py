"""Customer accounts, complaints and the photos of the website (CUS-001 to CUS-006, CUS-040 to CUS-052)."""

import io
import re
from datetime import timedelta

from django.core import mail
from django.test import Client, override_settings
from django.utils import timezone
from PIL import Image

from guests.models import Customer, Issue, SignIn, SitePhoto
from people.models import AuditEntry
from service.models import Booking, Order, Photo

from .base import GuestTestCase

PASSWORD = "Tamarind-river-41"


class AccountTests(GuestTestCase):
    def sign_up(self, client=None, **more):
        body = {"name": "Asha", "phone": "98765 43210", "email": "", "password": PASSWORD, "agree": True, **more}
        return self.call(client or self.guest, "post", "site/account", body)

    def sign_in(self, login, password=PASSWORD, client=None, **more):
        return self.call(client or Client(), "post", "site/account/sign-in", {"login": login, "password": password, **more})

    def test_visitors_start_signed_out(self):
        self.assertFalse(self.ok(self.guest, "get", "site")["signed_in"])
        self.no("customer_signed_out", self.guest, "get", "site/account")
        # A member of staff is not a customer, and the website says nothing about them.
        self.assertFalse(self.ok(self.manager, "get", "site")["signed_in"])

    def test_sign_up_sign_in_and_sign_out(self):
        self.assertEqual(self.sign_up().status_code, 200)
        customer = Customer.objects.get()
        self.assertEqual((customer.phone, PASSWORD in customer.password), ("+919876543210", False))
        for typed in ("9876543210", "+91 98765 43210", "09876543210"):
            self.assertEqual(self.sign_in(typed).status_code, 200, typed)
        self.ok(self.guest, "post", "site/account/sign-out")
        self.no("customer_signed_out", self.guest, "get", "site/account")
        kept = self.sign_in("9876543210", keep=True).cookies["rf_customer"]
        short = self.sign_in("9876543210").cookies["rf_customer"]
        self.assertEqual((kept["max-age"], short["max-age"], kept["httponly"], kept["samesite"]), (14 * 86400, "", True, "Lax"))
        SignIn.objects.update(until=timezone.now() - timedelta(seconds=1))
        self.no("customer_signed_out", self.guest, "get", "site/account")

    def test_mistakes_at_sign_up(self):
        self.assertEqual(self.sign_up(phone="").json()["code"], "no_contact")
        self.assertEqual(self.sign_up(agree=False).json()["code"], "not_agreed")
        for weak in ("short", "password1", "12345678901"):
            self.assertEqual(self.sign_up(password=weak).json()["code"], "weak_password", weak)
        self.sign_up(email="Asha@Example.com")
        self.assertEqual(set(self.sign_up(client=Client()).json()["fields"]), {"phone"})
        self.assertEqual(set(self.sign_up(client=Client(), phone="9000000001", email="asha@example.com").json()["fields"]), {"email"})

    def test_a_wrong_sign_in_says_nothing_about_the_account(self):
        self.sign_up()
        wrong, unknown = self.sign_in("9876543210", "nope").json(), self.sign_in("9000000000", "nope").json()
        self.assertEqual(wrong, unknown)
        for _ in range(9):
            self.sign_in("9876543210", "nope")
        self.assertEqual(self.sign_in("9876543210").status_code, 429)

    def test_a_customer_sees_their_own_things_only(self):
        self.sign_up()
        self.takeaway()
        self.book()
        other = Client()
        self.sign_up(client=other, phone="9000000001", name="Ravi")
        self.takeaway(client=other)
        mine = self.ok(self.guest, "get", "site/account")
        self.assertEqual((len(mine["orders"]), len(mine["bookings"]), mine["name"]), (1, 1, "Asha"))
        self.no("not_found", other, "get", f"site/orders/{mine['orders'][0]['id']}")
        phone = Client()  # the same account on another phone
        self.sign_in("9876543210", client=phone)
        self.assertEqual(self.ok(phone, "get", f"site/orders/{mine['orders'][0]['id']}")["id"], mine["orders"][0]["id"])

    def test_orders_made_before_signing_in_come_along(self):
        self.takeaway()
        self.sign_up()
        self.assertEqual(len(self.ok(self.guest, "get", "site/account")["orders"]), 1)

    def test_changing_details_and_password(self):
        self.sign_up()
        second = Client()
        self.sign_in("9876543210", client=second)
        body = {"name": "Asha K", "phone": "+919876543210", "email": ""}
        self.ok(self.guest, "put", "site/account", body)  # the name alone needs no password
        self.no("wrong_password", self.guest, "put", "site/account", {**body, "phone": "9000000002"})
        self.ok(self.guest, "put", "site/account", {**body, "phone": "9000000002", "password": PASSWORD})
        self.no("wrong_password", self.guest, "post", "site/account/password", {"current": "x", "new": "Saffron-hill-77"})
        self.ok(self.guest, "post", "site/account/password", {"current": PASSWORD, "new": "Saffron-hill-77"})
        self.no("customer_signed_out", second, "get", "site/account")  # other phones are signed out
        self.ok(self.guest, "get", "site/account")

    @override_settings(EMAIL_HOST="mail.example.com", EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_a_forgotten_password(self):
        from unittest import mock

        self.sign_up(email="asha@example.com")
        with mock.patch("guests.mail.in_background", side_effect=lambda f, *values: f(*values)):
            unknown = self.ok(Client(), "post", "site/account/forgot", {"email": "nobody@example.com"})
            self.assertEqual((unknown, len(mail.outbox)), ({"sent": True}, 0))
            self.assertEqual(self.ok(Client(), "post", "site/account/forgot", {"email": "ASHA@example.com"}), unknown)
        from urllib.parse import unquote

        token = unquote(re.search(r"/account/reset/(\S+)", mail.outbox[0].body)[1])
        fresh = Client()
        self.no("bad_link", fresh, "post", "site/account/reset", {"token": token + "x", "new": "Saffron-hill-77"})
        self.ok(fresh, "post", "site/account/reset", {"token": token, "new": "Saffron-hill-77"})
        self.no("customer_signed_out", self.guest, "get", "site/account")
        self.no("bad_link", fresh, "post", "site/account/reset", {"token": token, "new": "Another-hill-78"})  # once only
        self.assertEqual(self.sign_in("asha@example.com", "Saffron-hill-77").status_code, 200)

    def test_deleting_the_account_takes_the_person_out(self):
        self.sign_up()
        code = self.book().json()["code"]
        order = self.takeaway(note="Asha here").json()
        self.no("order_open", self.guest, "post", "site/account/delete", {"password": PASSWORD})
        self.ok(self.guest, "post", f"site/orders/{order['id']}/cancel")
        self.no("wrong_password", self.guest, "post", "site/account/delete", {"password": "x"})
        self.ok(self.guest, "post", "site/account/delete", {"password": PASSWORD})
        booking = Booking.objects.get(code=code)
        self.assertEqual((booking.status, booking.name, booking.phone), ("cancelled", "Deleted", ""))
        self.assertEqual((Order.objects.get().guest_name, Order.objects.get().guest_phone), ("", ""))
        self.assertEqual(self.sign_in("9876543210").status_code, 400)
        self.no("customer_signed_out", self.guest, "get", "site/account")
        self.assertEqual(self.sign_up(client=Client()).status_code, 200)  # the number is free again


class IssueTests(GuestTestCase):
    def test_from_complaint_to_answer(self):
        order = self.takeaway().json()
        body = {"kind": "food", "text": "The dal was cold", "order_id": order["id"], "contact": "9876543210"}
        self.ok(self.guest, "post", "site/issues", body)
        self.no("not_found", Client(), "post", "site/issues", body)  # not about somebody else's order
        self.no("not_allowed", self.waiter, "get", "issues")
        issue = self.ok(self.manager, "get", "issues")["issues"][0]
        self.assertEqual((issue["text"], issue["contact"], issue["from"]), ("The dal was cold", "9876543210", "Website"))
        self.assertEqual(self.ok(self.owner, "get", "issues")["issues"][0]["contact"], "")
        self.ok(self.manager, "post", f"issues/{issue['id']}/solve", {"answer": "We are sorry. The next dal is on us."})
        self.no("already_decided", self.manager, "post", f"issues/{issue['id']}/solve", {"answer": "Again"})
        self.assertEqual(self.ok(self.guest, "get", "site/issues")["issues"][0]["answer"], "We are sorry. The next dal is on us.")
        self.assertEqual(self.ok(Client(), "get", "site/issues"), {"issues": []})
        self.ok(self.waiter, "post", "issues", {"kind": "service", "text": "Waited half an hour"})
        self.assertEqual(Issue.objects.filter(made_by__isnull=False).count(), 1)
        self.assertEqual(AuditEntry.objects.filter(action__startswith="issue_").count(), 2)


class SitePhotoTests(GuestTestCase):
    def add(self, place, client=None, colour="orange", size=(2400, 1200)):
        out = io.BytesIO()
        Image.new("RGB", size, colour).save(out, "JPEG")
        return (client or self.manager).post(f"/api/site-photos/add/{place}", out.getvalue(), content_type="image/jpeg")

    def test_the_photos_of_the_website(self):
        self.assertEqual(self.add("logo").status_code, 403)  # the Owner's
        self.assertEqual(self.add("logo", self.owner).status_code, 200)
        self.assertEqual(self.add("opening").status_code, 403)
        self.add("opening", self.owner)
        self.add("opening", self.owner, colour="green")
        self.assertEqual(self.add("food", size=(400, 199)).json()["code"], "too_small")
        self.assertEqual(Photo.objects.count(), 2)  # the first opening photo is gone, not hidden
        photos = self.add("food", colour="red").json()["photos"]
        photo = next(p for p in photos if p["place"] == "food")
        self.assertEqual(Image.open(io.BytesIO(self.guest.get(photo["url"]).content)).size, (1800, 900))
        self.ok(self.manager, "put", f"site-photos/{photo['id']}", {"caption": "Thali", "description": "A thali on a plate"})
        site = self.ok(self.guest, "get", "site")
        self.assertEqual((site["photos"][0]["caption"], bool(site["logo"]), bool(site["opening"])), ("Thali", True, True))
        self.ok(self.manager, "put", f"site-photos/{photo['id']}", {"is_shown": False})
        self.assertEqual(self.ok(self.guest, "get", "site")["photos"], [])
        self.assertEqual(self.call(self.manager, "delete", f"site-photos/{photo['id']}").status_code, 200)
        self.assertEqual(self.guest.get(photo["url"]).status_code, 404)
        self.assertEqual(self.add("food", self.waiter).status_code, 403)
        SitePhoto.objects.bulk_create(SitePhoto(place="food", photo=Photo.objects.first()) for _ in range(60))
        self.assertEqual(self.add("food").json()["code"], "enough_photos")
