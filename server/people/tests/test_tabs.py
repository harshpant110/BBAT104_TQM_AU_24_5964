import time
from unittest.mock import patch

from django.conf import settings
from django.contrib.sessions.models import Session
from django.test import Client

from people.permissions import Role

from .helpers import PASSWORD, ApiTestCase

A, B = "a" * 32, "b" * 32


class TabTests(ApiTestCase):
    """One browser, so one jar of cookies, with somebody else in each tab."""

    def setUp(self):
        super().setUp()
        self.browser = Client(enforce_csrf_checks=True)
        self.people = self.staff
        self.sign_in(A, Role.OWNER)
        self.sign_in(B, Role.CASHIER)

    def cookies(self, tab):
        """What a browser sends along: only what belongs to this path. The one of Django sends everything."""
        return {name: one.value for name, one in self.browser.cookies.items() if f"/api/t/{tab}/x".startswith(one["path"]) and one.value}

    def ask(self, method, tab, path, data=None, cookies=None, token=None):
        client = Client(enforce_csrf_checks=True)
        client.cookies.load(self.cookies(tab) if cookies is None else cookies)
        headers = {} if token is None else {"X-CSRFToken": token}
        response = getattr(client, method)(
            f"/api/t/{tab}/{path}" if tab else f"/api/{path}",
            *([data or {}] if method != "get" else []),
            **({"content_type": "application/json"} if method != "get" else {}),
            headers=headers,
        )
        self.browser.cookies.update(response.cookies)
        return response

    def token(self, tab):
        return self.ask("get", tab, "session").json()["csrf"]

    def sign_in(self, tab, role):
        response = self.ask("post", tab, "sign-in", {"username": self.people[role].username, "password": PASSWORD}, token=self.token(tab))
        self.assertEqual(response.status_code, 200, response.content)
        return response

    def who(self, tab, **more):
        me = self.ask("get", tab, "session", **more).json()["me"]
        return me and me["username"]

    def both(self):
        return self.who(A), self.who(B)

    def test_each_tab_has_its_own_person_and_rights(self):
        self.assertEqual(self.both(), (self.people[Role.OWNER].username, self.people[Role.CASHIER].username))
        self.assertEqual([self.ask("get", tab, "audit").status_code for tab in (A, B)], [200, 403])
        self.assertIsNone(self.who("c" * 32))
        self.assertIsNone(self.who(None))

    def test_the_cookie_is_closed_to_scripts_and_valid_in_its_tab_only(self):
        cookie = self.browser.cookies[f"rf_session_{A}"]
        self.assertEqual((cookie["path"], cookie["httponly"], cookie["samesite"]), (f"/api/t/{A}/", True, "Lax"))
        self.assertNotIn("rf_session", self.browser.cookies)
        # Not even when it is sent along with another tab, under its own name or the shared one.
        self.assertIsNone(self.who("c" * 32, cookies={name: one.value for name, one in self.browser.cookies.items()}))
        self.assertIsNone(self.who("c" * 32, cookies={"rf_session": cookie.value}))
        for wrong in ("A" * 32, "a" * 31, f"{A}/t/{B}"):
            answer = self.ask("get", wrong, "session", cookies=self.cookies(A))
            self.assertIn(answer.status_code, (404, 503), wrong)  # 503 while the website is not built, as on GitHub
            self.assertNotIn(self.people[Role.OWNER].username.encode(), answer.content)

    def test_signing_out_ends_that_tab_only_and_for_good(self):
        old = self.cookies(B)
        self.assertEqual(self.ask("post", B, "sign-out", token=self.token(B)).status_code, 200)
        self.assertEqual(self.both(), (self.people[Role.OWNER].username, None))
        self.assertIsNone(self.who(B, cookies=old))

    def test_signing_in_gives_a_new_key(self):
        planted = self.cookies(B)
        self.sign_in(B, Role.OWNER)
        self.assertNotEqual(self.cookies(B)[f"rf_session_{B}"], planted[f"rf_session_{B}"])
        self.assertIsNone(self.who(B, cookies=planted))

    def test_a_write_needs_the_token_of_its_own_tab(self):
        for token in (None, "", self.token(A)):
            self.assertEqual(self.ask("post", B, "sign-out", token=token).status_code, 403)
        self.assertEqual(self.who(B), self.people[Role.CASHIER].username)

    def test_a_copy_of_a_tab_stands_on_its_own(self):
        self.assertEqual(self.ask("post", A, "session/tab").status_code, 403)
        self.assertEqual(self.ask("post", "c" * 32, "session/tab", token=self.token("c" * 32)).status_code, 401)
        before = self.ask("get", B, "pulse").json()
        tab = self.ask("post", A, "session/tab", token=self.token(A)).json()["tab"]
        self.assertEqual(self.ask("get", B, "pulse").json(), before)  # nothing changed that another screen shows
        self.assertEqual(self.who(tab), self.who(A))
        self.assertNotEqual(self.cookies(tab)[f"rf_session_{tab}"], self.cookies(A)[f"rf_session_{A}"])
        self.ask("post", A, "sign-out", token=self.token(A))
        self.assertIsNone(self.who(A))
        self.assertIsNotNone(self.who(tab))

    def test_each_ends_by_itself_and_a_copy_never_lasts_longer(self):
        tab, now = self.ask("post", A, "session/tab", token=self.token(A)).json()["tab"], time.time()
        quiet = self.cookies(B)[f"rf_session_{B}"]
        for minutes in range(25, 12 * 60, 25):  # somebody works in it all day
            with patch("people.middleware.time.time", return_value=now + minutes * 60):
                self.assertIsNotNone(self.who(tab))
        with patch("people.middleware.time.time", return_value=now + settings.SESSION_COOKIE_AGE + 5):
            self.assertIsNone(self.who(tab))
            self.assertIsNone(self.who(B))  # quiet for too long
        self.assertFalse(Session.objects.filter(session_key=quiet).exists())

    def test_a_new_password_ends_the_other_tabs_of_that_person(self):
        tab = self.ask("post", A, "session/tab", token=self.token(A)).json()["tab"]
        done = self.ask("post", A, "me/password", {"current": PASSWORD, "new": "Lantern-over-water-7"}, token=self.token(A))
        self.assertEqual(done.status_code, 200, done.content)
        self.assertIsNotNone(self.who(A))
        self.assertIsNone(self.who(tab))
        self.assertIsNotNone(self.who(B))
