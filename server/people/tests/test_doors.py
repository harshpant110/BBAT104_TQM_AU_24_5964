"""The code app, the PIN, shared devices, and taking the audit log away."""

import time
from datetime import timedelta
from io import StringIO
from unittest.mock import patch

from django.core.management import CommandError, call_command
from django.test import Client, SimpleTestCase
from django.utils import timezone

from people import twostep
from people.models import AuditEntry, SharedDevice, Staff
from people.permissions import Role

from .helpers import PASSWORD, ApiTestCase

PIN = "4826"


class CodeTests(SimpleTestCase):
    def test_the_codes_are_the_ones_of_the_standard(self):
        """The examples printed in RFC 6238, cut to six digits."""
        secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
        for second, code in ((59, "287082"), (1111111109, "081804"), (1234567890, "005924"), (20000000000, "353130")):
            self.assertEqual(twostep.digits(secret, second // 30), code)


class DoorCase(ApiTestCase):
    def ok(self, client, method, path, body=None):
        response = self.call(client, method, path, body)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def no(self, code, client, method, path, body=None):
        response = self.call(client, method, path, body)
        self.assertEqual(response.json().get("code"), code, response.content)
        return response.json()


class TwoStepTests(DoorCase):
    def setUp(self):
        self.client = self.client_for(Role.CASHIER)
        self.now = int(time.time())

    def later(self, seconds):
        """Codes of a later moment, so that none is used twice."""
        self.now += seconds
        return patch("people.twostep.time.time", return_value=self.now)

    def code(self):
        return twostep.digits(self.secret, self.now // 30)

    def switch_on(self):
        shown = self.ok(self.client, "post", "me/two-step/start", {"password": PASSWORD})
        self.secret = shown["secret"].replace(" ", "")
        self.assertIn(self.secret, shown["link"])
        with self.later(0):
            done = self.ok(self.client, "post", "me/two-step", {"code": self.code()})
        self.assertTrue(done["me"]["two_step"])
        self.codes = done["recovery_codes"]

    def sign_in(self, code=""):
        return Client(), "post", "sign-in", {"username": "cashier", "password": PASSWORD, "code": code}

    def test_sign_in_asks_for_the_code_after_the_password(self):
        self.no("wrong_password", self.client, "post", "me/two-step/start", {"password": "not mine"})
        self.no("start_again", self.client, "post", "me/two-step", {"code": "123456"})
        self.switch_on()
        self.assertNotIn(self.secret, Staff.objects.get(username="cashier").two_step)
        self.no("code_needed", *self.sign_in())
        with self.later(60):
            self.no("wrong_code", *self.sign_in("000000" if self.code() != "000000" else "111111"))
            self.assertTrue(self.ok(*self.sign_in(self.code()))["me"])
            self.no("wrong_code", *self.sign_in(self.code()))  # nobody uses the same code again
        wrong = AuditEntry.objects.filter(action="wrong_code")
        self.assertEqual(wrong.count(), 2)

    def test_a_wrong_password_never_asks_for_a_code(self):
        self.switch_on()
        self.no("wrong_sign_in", Client(), "post", "sign-in", {"username": "cashier", "password": "Something-else-1"})

    def test_five_wrong_codes_block_for_a_while_even_the_right_one(self):
        self.switch_on()
        with self.later(60):
            wrong = "000000" if self.code() != "000000" else "111111"
            for _ in range(5):
                self.no("wrong_code", *self.sign_in(wrong))
            self.no("too_many_tries", *self.sign_in(self.code()))

    def test_switching_it_off_needs_a_code(self):
        self.switch_on()
        self.no("wrong_code", self.client, "post", "me/two-step/off", {"code": "000000"})
        with self.later(60):
            self.assertFalse(self.ok(self.client, "post", "me/two-step/off", {"code": self.code()})["me"]["two_step"])
        self.ok(*self.sign_in())

    def test_recovery_codes_work_once_each(self):
        self.switch_on()
        first, second, third, *_ = self.codes
        self.assertEqual(len(set(self.codes)), 10)
        self.assertNotIn(first.replace("-", ""), str(Staff.objects.get(username="cashier").recovery))
        self.assertEqual(self.ok(*self.sign_in(first.upper()))["me"]["recovery_left"], 9)
        self.no("wrong_code", *self.sign_in(first))
        self.assertTrue(AuditEntry.objects.filter(action="recovery_code_used", details__left=9).exists())
        # New codes end the old ones, and one of them also takes the lost app away.
        new = self.ok(self.client, "post", "me/two-step/codes", {"code": second})["recovery_codes"]
        self.no("wrong_code", *self.sign_in(third))
        self.no("wrong_code", self.client, "post", "me/two-step/codes", {"code": "000000"})
        me = self.ok(self.client, "post", "me/two-step/off", {"code": new[0]})["me"]
        self.assertEqual((me["two_step"], me["recovery_left"]), (False, 0))
        self.no("start_again", self.client, "post", "me/two-step/codes", {"code": new[1]})
        self.ok(*self.sign_in())

    def test_someone_who_looks_after_them_can_reset_it(self):
        self.switch_on()
        cashier = Staff.objects.get(username="cashier")
        self.no("not_your_team", self.client_for(Role.OWNER), "post", f"team/{cashier.id}/two-step/reset")
        self.assertFalse(self.ok(self.client_for(Role.MANAGER), "post", f"team/{cashier.id}/two-step/reset")["two_step"])
        self.ok(*self.sign_in())
        self.assertTrue(AuditEntry.objects.filter(action="two_step_reset", subject=str(cashier)).exists())

    def test_an_owner_whose_phone_is_lost_is_helped_on_the_server(self):
        self.switch_on()
        call_command("two_step_off", "Cashier", stdout=StringIO())
        self.ok(*self.sign_in())
        self.assertRaises(CommandError, call_command, "two_step_off", "nobody")


class PinTests(DoorCase):
    def setUp(self):
        for role in (Role.WAITER, Role.OWNER):
            self.ok(self.client_for(role), "post", "me/pin", {"password": PASSWORD, "pin": PIN})
        self.waiter = Staff.objects.get(username="waiter")
        self.tablet = self.client_for(Role.MANAGER)
        self.ok(self.tablet, "post", "shared-devices", {"name": "Tablet at the bar"})
        self.ok(self.tablet, "post", "sign-out")

    def enter(self, pin=PIN, person=None):
        return self.tablet, "post", "sign-in/pin", {"person_id": (person or self.waiter).id, "pin": pin}

    def test_only_on_a_shared_device(self):
        self.no("not_shared", Client(), "post", "sign-in/pin", {"person_id": self.waiter.id, "pin": PIN})
        self.assertIsNone(self.ok(Client(), "get", "session")["shared_device"])
        door = self.ok(self.tablet, "get", "session")["shared_device"]
        self.assertEqual(door["name"], "Tablet at the bar")
        self.assertEqual([one["name"] for one in door["people"]], ["Waiter Person"])  # no Owner, and nobody without a PIN
        self.assertEqual(self.ok(*self.enter())["me"]["username"], "waiter")
        entry = AuditEntry.objects.filter(action="signed_in").first()
        self.assertEqual(entry.details, {"with_pin": True, "device": "Tablet at the bar"})

    def test_the_owner_and_people_with_a_code_app_cannot(self):
        self.no("wrong_pin", *self.enter(person=Staff.objects.get(username="owner")))
        twostep.switch_on(self.waiter, twostep.new_secret(), 1)
        self.no("wrong_pin", *self.enter())

    def test_wrong_pins_lock_longer_each_time(self):
        for _ in range(4):
            self.no("wrong_pin", *self.enter("9173"))
        self.assertIn("1 minute", self.no("pin_locked", *self.enter("9173"))["message"])
        self.no("pin_locked", *self.enter())  # not even the right one
        Staff.objects.filter(pk=self.waiter.pk).update(pin_locked_until=timezone.now() - timedelta(seconds=1))
        self.assertIn("2 minutes", self.no("pin_locked", *self.enter("9173"))["message"])
        Staff.objects.filter(pk=self.waiter.pk).update(pin_locked_until=timezone.now() - timedelta(seconds=1))
        self.ok(*self.enter())
        self.waiter.refresh_from_db()
        self.assertEqual((self.waiter.pin_wrong, self.waiter.pin_locked_until), (0, None))
        self.assertEqual(AuditEntry.objects.filter(action="wrong_pin").count(), 6)

    def test_a_stopped_device_ends_what_was_opened_on_it(self):
        self.ok(*self.enter())
        self.ok(self.client_for(Role.MANAGER), "post", f"shared-devices/{SharedDevice.objects.get().id}/stop")
        self.assertEqual(self.call(self.tablet, "get", "tables").status_code, 401)
        self.no("not_shared", *self.enter())

    def test_a_new_password_from_the_manager_also_ends_the_pin(self):
        self.ok(self.client_for(Role.MANAGER), "post", f"team/{self.waiter.id}/password")
        self.no("wrong_pin", *self.enter())


class AuditFileTests(DoorCase):
    def test_the_owner_takes_the_log_with_the_filters_in_use(self):
        AuditEntry.objects.create(action="dish_added", subject="=cmd()", actor_name="Vikram", actor_role="manager", details={"price": 100})
        owner = self.client_for(Role.OWNER)
        text = self.call(owner, "get", "audit/file.csv", {"action": "dish_added"}).content.decode()
        self.assertIn("Added a dish,'=cmd()", text)
        self.assertEqual(text.count("\r\n"), 2)
        self.assertEqual(self.call(owner, "get", "audit/file.xlsx").status_code, 200)
        self.assertEqual(AuditEntry.objects.filter(action="audit_taken").count(), 2)
        self.assertEqual(self.call(self.client_for(Role.MANAGER), "get", "audit/file.csv").status_code, 403)
