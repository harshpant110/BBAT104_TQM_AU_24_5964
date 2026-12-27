"""Setup, sign-in, sessions and passwords (ALL-001 to ALL-006)."""

import threading
import time
from unittest.mock import patch

from django.contrib.sessions.models import Session
from django.core import mail
from django.db import IntegrityError, connection, transaction
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from guests.management.commands.housekeeping import tidy_up
from people import limits
from people.models import Attempt, AuditEntry, Staff
from people.permissions import Role
from people.setup import setup_code
from restaurant.models import Restaurant

from .helpers import PASSWORD, ApiTestCase, make_staff


def setup_body(**changes):
    return {
        "code": setup_code(),
        "restaurant_name": "Test Kitchen",
        "full_name": "Asha Rao",
        "username": "Asha",
        "password": PASSWORD,
    } | changes


def post(client, path, body):
    return client.post(f"/api/{path}", body, content_type="application/json")


class SetupTests(TestCase):
    def test_makes_the_owner_and_signs_them_in(self):
        client = Client()
        self.assertFalse(client.get("/api/session").json()["set_up"])
        response = post(client, "setup", setup_body())
        self.assertEqual(response.status_code, 200, response.content)
        state = client.get("/api/session").json()
        self.assertEqual((state["me"]["username"], state["me"]["role"]), ("asha", "owner"))
        self.assertEqual(state["restaurant"], "Test Kitchen")

    def test_needs_the_code_from_the_server(self):
        response = post(Client(), "setup", setup_body(code="aaaaa-bbbbb-ccccc-ddddd"))
        self.assertEqual(response.json()["code"], "wrong_code")
        self.assertFalse(Staff.objects.exists())

    def test_an_email_address_is_enough(self):
        body = setup_body(email="asha.rao@example.com")
        del body["username"]
        client = Client()
        self.assertEqual(post(client, "setup", body).status_code, 200)
        self.assertEqual(client.get("/api/session").json()["me"]["username"], "asharao")
        self.assertEqual(post(Client(), "sign-in", {"username": "Asha.Rao@example.com", "password": body["password"]}).status_code, 200)

    def test_without_a_name_to_sign_in_with_nothing_is_made(self):
        body = setup_body()
        del body["username"]
        self.assertEqual(post(Client(), "setup", body).json()["fields"], {"email": "Enter an email address."})
        self.assertFalse(Staff.objects.exists())

    def test_guessing_the_code_is_slowed_down(self):
        for _ in range(10):
            post(Client(), "setup", setup_body(code="nope"))
        self.assertEqual(post(Client(), "setup", setup_body()).status_code, 429)

    def test_works_only_once(self):
        post(Client(), "setup", setup_body())
        self.assertEqual(post(Client(), "setup", setup_body(username="second")).status_code, 409)
        self.assertEqual(Staff.objects.count(), 1)

    def test_weak_passwords_are_refused(self):
        for weak in ["short1", "1234567890123", "password123", "asharao2026"]:
            with self.subTest(weak):
                self.assertEqual(post(Client(), "setup", setup_body(password=weak)).status_code, 422)

    def test_the_database_allows_one_owner_and_one_restaurant(self):
        make_staff(Role.OWNER)
        with self.assertRaises(IntegrityError), transaction.atomic():
            make_staff(Role.OWNER, "another")
        Restaurant.objects.create(name="One")
        with self.assertRaises(IntegrityError), transaction.atomic():
            Restaurant.objects.create(id=2, name="Two")


class SetupRaceTests(TransactionTestCase):
    def test_two_people_setting_up_at_once_cannot_both_win(self):
        start = threading.Barrier(2)
        results = []

        def attempt(username):
            start.wait()
            results.append(post(Client(), "setup", setup_body(username=username)).status_code)
            connection.close()

        threads = [threading.Thread(target=attempt, args=(name,)) for name in ("first", "second")]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(sorted(results), [200, 409])
        self.assertEqual(Staff.objects.count(), 1)


class LimitRaceTests(TransactionTestCase):
    def test_many_wrong_passwords_at_once_get_no_more_than_five_tries(self):
        make_staff(Role.WAITER)
        start, results = threading.Barrier(20), []

        def attempt():
            start.wait()
            results.append(post(Client(), "sign-in", {"username": "waiter", "password": "nope"}).status_code)
            connection.close()

        threads = [threading.Thread(target=attempt) for _ in range(20)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual((results.count(400), results.count(429)), (5, 15))


class SignInTests(ApiTestCase):
    def sign_in(self, client=None, username="waiter", password=PASSWORD):
        return post(client or Client(), "sign-in", {"username": username, "password": password})

    def test_good_and_bad_sign_ins(self):
        self.assertEqual(self.sign_in(username=" WAITER ").json()["me"]["role"], "waiter")
        wrong, unknown = self.sign_in(password="nope"), self.sign_in(username="nobody", password="nope")
        self.assertEqual(wrong.status_code, 400)
        self.assertEqual(wrong.json(), unknown.json())  # does not reveal which usernames exist
        self.assertEqual(self.sign_in(username="a\0b").status_code, 422)

    def test_an_email_address_or_a_phone_number_does_as_well(self):
        person = Staff.objects.get(username="waiter")
        Staff.objects.filter(pk=person.pk).update(email="Ravi@example.com", phone="+91 98765 43210")
        tries = lambda name, password=PASSWORD: self.call(Client(), "post", "sign-in", {"username": name, "password": password}).status_code  # noqa: E731
        for name in ("ravi@Example.com", "+91 98765 43210", "98765-43210", "09876543210"):
            self.assertEqual(tries(name), 200, name)
        for name in ("43210", "ravi@", "98765 43211"):
            self.assertEqual(tries(name), 400, name)
        # All names of a person share one count of wrong tries.
        for name in ("waiter", "ravi@example.com", "9876543210", "waiter", "ravi@example.com"):
            self.assertEqual(tries(name, "Not-the-right-1"), 400, name)
        self.assertEqual(tries("9876543210"), 429)
        limits.forget("signin:waiter|127.0.0.1")
        Staff.objects.filter(username="cashier").update(phone="098765 43210")  # two people with one phone sign in with their usernames
        self.assertEqual((tries("9876543210"), tries("ravi@example.com")), (400, 200))

    def test_five_wrong_tries_lock_that_username_for_that_address(self):
        for _ in range(5):
            self.sign_in(password="nope")
        self.assertEqual(self.sign_in().status_code, 429)
        self.assertEqual(self.sign_in(username="cashier").status_code, 200)

    def test_the_right_password_costs_no_try(self):
        for _ in range(7):
            self.assertEqual(self.sign_in().status_code, 200)
        self.assertFalse(Attempt.objects.exists())

    def test_failed_sign_ins_are_logged_without_what_was_typed(self):
        self.sign_in(username="my-secret-password", password="x")
        entry = AuditEntry.objects.get(action="sign_in_failed")
        self.assertEqual((entry.subject, entry.details), ("Unknown username", {}))

    def test_signing_out_ends_the_session(self):
        client = Client()
        self.sign_in(client)
        old = client.cookies["rf_session"].value
        self.assertIsNone(post(client, "sign-out", {}).json()["me"])
        client.cookies["rf_session"] = old
        self.assertIsNone(client.get("/api/session").json()["me"])

    def test_the_session_ends_after_a_quiet_period(self):
        client = Client()
        self.sign_in(client)
        now = time.time()
        with patch("people.middleware.time.time", return_value=now + 29 * 60):
            self.assertIsNotNone(client.get("/api/session").json()["me"])
        with patch("people.middleware.time.time", return_value=now + 58 * 60):
            self.assertIsNotNone(client.get("/api/session").json()["me"])
        with patch("people.middleware.time.time", return_value=now + 89 * 60):
            self.assertIsNone(client.get("/api/session").json()["me"])

    def test_the_clock_throws_old_sessions_away(self):
        client = Client()
        for _ in range(2):
            self.sign_in(client)
        old = Session.objects.exclude(session_key=client.cookies["rf_session"].value)
        self.sign_in(Client())
        old.update(expire_date=timezone.now())
        tidy_up()
        self.assertEqual(Session.objects.count(), 1)
        self.assertIsNotNone(client.get("/api/session").json()["me"])

    def test_a_screen_refreshing_itself_does_not_keep_the_session_alive(self):
        client = Client()
        self.sign_in(client)
        now = time.time()
        with patch("people.middleware.time.time", return_value=now + 20 * 60):
            self.assertIsNotNone(client.get("/api/session", headers={"X-Background": "1"}).json()["me"])
        with patch("people.middleware.time.time", return_value=now + 31 * 60):
            self.assertIsNone(client.get("/api/session").json()["me"])


class PasswordTests(ApiTestCase):
    new = "Cardamom-sky-77"

    def test_changing_it_ends_every_other_session(self):
        here, elsewhere = self.client_for(Role.CASHIER), self.client_for(Role.CASHIER)
        response = post(here, "me/password", {"current": PASSWORD, "new": self.new})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNotNone(here.get("/api/session").json()["me"])
        self.assertIsNone(elsewhere.get("/api/session").json()["me"])

    def test_refuses_a_wrong_weak_or_repeated_password(self):
        client = self.client_for(Role.CASHIER)
        for current, new in [("wrong", self.new), (PASSWORD, "weak"), (PASSWORD, PASSWORD)]:
            with self.subTest(new=new):
                self.assertIn(post(client, "me/password", {"current": current, "new": new}).status_code, (400, 422))

    def test_a_temporary_password_only_lets_you_choose_your_own(self):
        Staff.objects.filter(role=Role.MANAGER).update(must_change_password=True)
        client = self.client_for(Role.MANAGER)
        self.assertEqual(client.get("/api/team").json()["code"], "change_password_first")
        self.assertEqual(client.get("/api/session").json()["me"]["permissions"], [])
        post(client, "me/password", {"current": PASSWORD, "new": self.new})
        self.assertEqual(client.get("/api/team").status_code, 200)

    def test_reset_by_email_is_off_without_a_mail_server(self):
        self.assertEqual(post(Client(), "password/forgot", {"username": "waiter"}).status_code, 409)

    @override_settings(EMAIL_HOST="mail.test")
    def test_reset_by_email(self):
        Staff.objects.filter(role=Role.WAITER).update(email="w@example.com")
        self.assertEqual(
            post(Client(), "password/forgot", {"username": "waiter"}).json(),
            post(Client(), "password/forgot", {"username": "nobody"}).json(),
        )
        self.assertEqual(post(Client(), "password/forgot", {"username": " "}).status_code, 422)  # never "a link is on its way"
        [t.join() for t in threading.enumerate() if t is not threading.current_thread() and not t.daemon]
        self.assertEqual(len(mail.outbox), 1)
        link = next(line for line in mail.outbox[0].body.splitlines() if "/staff/reset/" in line)
        who, token = link.split("/")[-2:]
        body = {"who": who, "token": token, "new": self.new}
        self.assertEqual(post(Client(), "password/reset", body | {"token": "x-y"}).status_code, 400)
        self.assertEqual(post(Client(), "password/reset", body).status_code, 200)
        self.assertEqual(post(Client(), "password/reset", body | {"new": "Another-good-91"}).status_code, 400)
        self.assertEqual(post(Client(), "sign-in", {"username": "waiter", "password": self.new}).status_code, 200)

    def test_own_profile_cannot_change_role_or_username(self):
        client = self.client_for(Role.WAITER)
        body = {"full_name": "Ravi K", "phone": "+91 98765 43210", "email": "", "role": "owner", "username": "boss"}
        me = client.put("/api/me", body, content_type="application/json").json()["me"]
        self.assertEqual((me["full_name"], me["role"], me["username"]), ("Ravi K", "waiter", "waiter"))
        entry = AuditEntry.objects.get(action="profile_changed")
        self.assertNotIn("98765", str(entry.details))

    def test_everybody_has_their_own_colours(self):
        client = self.client_for(Role.WAITER)
        me = self.call(client, "get", "session").json()["me"]
        self.assertEqual((me["theme"], me["theme_mode"]), ("midnight-dark", ""))
        self.assertEqual(self.call(client, "put", "me/theme", {"theme": "ocean-blue", "theme_mode": "dark"}).status_code, 200)
        me = self.call(client, "get", "session").json()["me"]
        self.assertEqual((me["theme"], me["theme_mode"]), ("ocean-blue", "dark"))
        self.assertEqual(self.call(client, "put", "me/theme", {"theme": "pink"}).status_code, 422)
        self.assertEqual(self.call(self.client_for(Role.CASHIER), "get", "session").json()["me"]["theme"], "midnight-dark")

    def test_deleting_the_own_account_forgets_the_person(self):
        client = self.client_for(Role.WAITER)
        person = Staff.objects.get(role=Role.WAITER)
        self.assertEqual(self.call(client, "post", "me/delete", {"password": "wrong"}).status_code, 400)
        self.assertIsNone(self.call(client, "post", "me/delete", {"password": PASSWORD}).json()["me"])
        person.refresh_from_db()
        self.assertEqual((person.full_name, person.phone, person.email, person.is_active), ("Deleted user", "", "", False))
        self.assertEqual(self.call(client, "get", "alerts").status_code, 401)
        self.assertTrue(AuditEntry.objects.filter(action="account_deleted").exists())
        owner = self.client_for(Role.OWNER)
        self.assertEqual(self.call(owner, "post", "me/delete", {"password": PASSWORD}).status_code, 409)

    def test_everybody_chooses_the_language_of_their_own_screens(self):
        client = self.client_for(Role.WAITER)
        own = {"full_name": "Waiter Person"}
        self.assertEqual(self.call(client, "get", "session").json()["me"]["language"], "")
        self.assertEqual(self.call(client, "put", "me", own | {"language": "hi"}).json()["me"]["language"], "hi")
        self.assertEqual(self.call(client, "put", "me", own).json()["me"]["language"], "hi")  # not named, not changed
        self.assertEqual(self.call(client, "put", "me", own | {"language": "xx"}).status_code, 422)
        self.assertEqual(AuditEntry.objects.get(action="profile_changed").details, {"language": ["", "hi"]})
        self.assertEqual(self.call(self.client_for(Role.CHEF), "get", "session").json()["me"]["language"], "")

    def test_a_field_with_something_else_in_it_says_so_in_plain_words(self):
        fields = self.call(self.client_for(Role.WAITER), "post", "my-leave", {"kind": "longer", "since": "soon", "until": "", "reason": ""}).json()["fields"]
        self.assertEqual((fields["since"], fields["until"], fields["kind"]), ("Choose a day.", "Choose a day.", "Check how this is written."))
