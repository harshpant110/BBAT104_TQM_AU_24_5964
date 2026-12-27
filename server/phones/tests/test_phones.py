"""Phones of the staff: the list, blocking a lost one, and messages on them."""

import io
import json
from datetime import timedelta
from unittest.mock import patch

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from django.test import Client, SimpleTestCase, override_settings
from django.utils import timezone
from PIL import Image

from guests.models import SitePhoto
from office.models import Note
from people.models import AuditEntry, SharedDevice, Staff
from people.permissions import Role
from people.tests.helpers import PASSWORD, ApiTestCase
from phones import push
from phones.gate import describe, forget_phones
from phones.models import Phone, SenderKey
from phones.push import derived, encrypted, point, raw, tell_phones, text
from service.models import Photo
from service.tests.base import ServiceTestCase

CHROME = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36"
SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
PLACE = "https://push.example.com/send/abc"


def key_of(number):
    return ec.derive_private_key(int.from_bytes(raw(number)), push.CURVE)


class Browser:
    """The other end: it opens what we lock."""

    def __init__(self):
        self.key, self.secret = ec.generate_private_key(push.CURVE), bytes(range(16))

    def asks(self, endpoint=PLACE):
        return {"endpoint": endpoint, "p256dh": text(point(self.key)), "auth": text(self.secret)}

    def opens(self, body):
        salt, sender, locked = body[:16], body[21:86], body[86:]
        shared = self.key.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(push.CURVE, sender))
        secret = derived(shared, self.secret, b"WebPush: info\0" + point(self.key) + sender, 32)
        key, nonce = derived(secret, salt, b"Content-Encoding: aes128gcm\0", 16), derived(secret, salt, b"Content-Encoding: nonce\0", 12)
        plain = AESGCM(key).decrypt(nonce, locked, None)
        assert plain[-1:] == b"\x02"
        return json.loads(plain[:-1])


class LockTests(SimpleTestCase):
    def test_the_example_of_the_standard_comes_out_the_same(self):
        """RFC 8291, appendix A."""
        body = encrypted(
            b"When I grow up, I want to be a watermelon",
            "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
            "BTBZMqHH6r4Tts7J_aSIgg",
            own=key_of("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
            salt=raw("DGv6ra1nlYgDCS1FRnbzlw"),
        )
        self.assertEqual(
            text(body),
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT"
            "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
        )

    @override_settings(PUBLIC_URL="https://neemandclay.example")
    def test_our_signature_is_for_one_service_and_half_a_day(self):
        key = ec.generate_private_key(push.CURVE)
        words = push.signed(PLACE, key)
        self.assertEqual(push.signed(PLACE, key), words)  # not a new one for each message
        self.assertNotEqual(push.signed("https://web.push.apple.com/x", key), words)
        token, ours = words.removeprefix("vapid t=").split(", k=")
        head, claims, proof = token.split(".")
        self.assertEqual(json.loads(raw(head)), {"typ": "JWT", "alg": "ES256"})
        said = json.loads(raw(claims))
        self.assertEqual((said["aud"], said["sub"]), ("https://push.example.com", "https://neemandclay.example"))
        self.assertTrue(0 < said["exp"] - timezone.now().timestamp() <= 12 * 60 * 60)
        self.assertEqual(ours, text(point(key)))
        proof = raw(proof)
        self.assertEqual(len(proof), 64)
        key.public_key().verify(
            encode_dss_signature(int.from_bytes(proof[:32]), int.from_bytes(proof[32:])), f"{head}.{claims}".encode(), ec.ECDSA(hashes.SHA256())
        )

    def test_people_can_tell_their_devices_apart(self):
        self.assertEqual(describe(CHROME), "Android phone, Chrome")
        self.assertEqual(describe(SAFARI), "iPhone, Safari")
        self.assertEqual(
            describe("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0"),
            "Windows computer, Edge",
        )
        self.assertEqual(describe(""), "Device")


class BlockTests(ApiTestCase):
    def sign_in(self, role, client=None, agent=CHROME):
        client = client or Client()
        answer = self.call(client, "post", "sign-in", {"username": str(role), "password": PASSWORD}, headers={"User-Agent": agent})
        return client, answer

    def test_signing_in_leaves_a_name_and_a_secret_cookie(self):
        waiter, answer = self.sign_in(Role.WAITER)
        cookie = answer.cookies["rf_phone"]
        self.assertTrue(cookie["httponly"])
        self.assertEqual((cookie["samesite"], cookie["path"]), ("Strict", "/api/"))
        phone = Phone.objects.get()
        self.assertEqual((phone.name, phone.person.role), ("Android phone, Chrome", "waiter"))
        self.assertNotIn(cookie.value, phone.key_hash)
        self.call(waiter, "post", "sign-out")
        self.sign_in(Role.CASHIER, waiter)  # the same phone, somebody else
        self.assertEqual(Phone.objects.get().person.role, "cashier")

    def test_a_phone_tells_what_it_still_has_to_send(self):
        waiter, _ = self.sign_in(Role.WAITER)
        self.assertEqual(self.call(waiter, "post", "me/phone/kept", {"waits": 2, "trouble": "This table is taken."}).status_code, 200)
        found = next(p for p in self.call(self.client_for(Role.MANAGER), "get", "phones").json()["phones"] if p["waits"])
        self.assertEqual((found["waits"], found["trouble"]), (2, "This table is taken."))
        self.assertTrue(found["told_at"])

    def test_guests_and_failed_tries_leave_nothing(self):
        guest = Client()
        for path in ("session", "site", "site/menu"):
            self.assertNotIn("rf_phone", self.call(guest, "get", path).cookies)
        self.call(guest, "post", "sign-in", {"username": "waiter", "password": "not this one"})
        self.assertFalse(Phone.objects.exists())

    def test_a_lost_phone_is_blocked_at_once_and_allowed_again(self):
        waiter, _ = self.sign_in(Role.WAITER)
        manager, _ = self.sign_in(Role.MANAGER)
        lost = Phone.objects.get(person__role="waiter")
        self.assertEqual(self.call(waiter, "get", "pulse").status_code, 200)
        answer = self.call(manager, "post", f"phones/{lost.id}/block").json()
        row = next(p for p in answer["phones"] if p["id"] == lost.id)
        self.assertEqual(row["blocked_by"], "Manager Person")
        self.assertEqual(self.call(waiter, "get", "pulse").status_code, 401)
        state = self.call(waiter, "get", "session").json()
        self.assertEqual((state["me"], state["blocked"]), (None, True))
        for path, body in (("sign-in", {"username": "waiter", "password": PASSWORD}), ("sign-in/pin", {"person_id": 1, "pin": "1234"})):
            answer = self.call(waiter, "post", path, body)
            self.assertEqual((answer.status_code, answer.json()["code"]), (403, "phone_blocked"))
        self.assertEqual(self.sign_in(Role.WAITER)[1].status_code, 200)  # on another phone
        self.call(manager, "post", f"phones/{lost.id}/allow")
        self.assertFalse(self.call(waiter, "get", "session").json()["blocked"])
        self.assertEqual(self.sign_in(Role.WAITER, waiter)[1].status_code, 200)
        entries = AuditEntry.objects.filter(action__startswith="phone_").order_by("id")
        self.assertEqual(
            [(e.action, e.subject, e.details["device"]) for e in entries],
            [(what, "Waiter Person", "Android phone, Chrome") for what in ("phone_blocked", "phone_allowed")],
        )

    def test_throwing_the_cookie_away_does_not_help_an_open_session(self):
        waiter, _ = self.sign_in(Role.WAITER)
        Phone.objects.update(blocked_at=timezone.now())
        del waiter.cookies["rf_phone"]
        self.assertEqual(self.call(waiter, "get", "pulse").status_code, 401)

    def test_nobody_blocks_the_phones_of_who_they_do_not_look_after(self):
        for role in (Role.OWNER, Role.MANAGER, Role.WAITER):
            self.sign_in(role)
        manager, _ = self.sign_in(Role.MANAGER)
        ids = {(p.person.role, p.id) for p in Phone.objects.all()}
        here = Phone.objects.filter(person__role="manager").latest("id").id
        rows = {p["id"]: p for p in self.call(manager, "get", "phones").json()["phones"]}
        self.assertTrue(rows[here]["is_this"])
        for role, phone in ids:
            allowed = phone != here and role != "owner"  # their own other phone and the waiter's
            self.assertEqual(rows[phone]["can_change"], allowed, role)
            self.assertEqual(self.call(manager, "post", f"phones/{phone}/block").status_code, 200 if allowed else 403, role)
        owner, _ = self.sign_in(Role.OWNER)
        for phone in Phone.objects.exclude(person__role="owner"):
            self.assertEqual(self.call(owner, "post", f"phones/{phone.id}/block").status_code, 200)
        self.assertEqual(self.call(owner, "post", f"phones/{here}/explode").status_code, 422)

    def test_old_phones_are_forgotten_but_never_blocked_ones(self):
        waiter = self.staff[Role.WAITER]
        old = timezone.now() - timedelta(days=200)
        for key, at, blocked in (("a", old, None), ("b", old, old), ("c", timezone.now(), None)):
            Phone.objects.create(key_hash=key, name=key, person=waiter, seen_at=at, blocked_at=blocked)
        forget_phones()
        self.assertEqual({p.name for p in Phone.objects.all()}, {"b", "c"})

    def test_a_shared_device_belongs_to_whoever_came_last(self):
        self.assertFalse(SharedDevice.objects.exists())
        till, _ = self.sign_in(Role.CASHIER)
        Phone.objects.update(endpoint=PLACE)
        self.sign_in(Role.WAITER, till)  # without signing out first
        phone = Phone.objects.get()
        self.assertEqual((phone.person.role, phone.endpoint), ("waiter", ""))


class AppTests(ApiTestCase):
    def test_a_phone_can_install_the_staff_screens(self):
        answer = Client().get("/staff/manifest.webmanifest")
        self.assertEqual(answer["Content-Type"], "application/manifest+json")
        app = answer.json()
        self.assertEqual(
            (app["name"], app["short_name"], app["start_url"], app["scope"], app["display"]),
            ("Test Kitchen", "Test Kitchen", "/staff/", "/staff/", "standalone"),
        )
        for icon in app["icons"]:
            picture = Image.open(io.BytesIO(Client().get(icon["src"]).content))
            self.assertEqual((picture.format, "{}x{}".format(*picture.size)), ("PNG", icon["sizes"]))
        self.assertEqual(Client().get("/staff/icon-9999.png").status_code, 404)

    def test_the_icon_is_the_logo_of_the_restaurant(self):
        out = io.BytesIO()
        Image.new("RGB", (400, 100), "#aa0000").save(out, "WEBP", lossless=True)
        SitePhoto.objects.create(place="logo", photo=Photo.objects.create(code="logo", data=out.getvalue()))
        picture = Image.open(io.BytesIO(Client().get("/staff/icon-512.png").content))
        self.assertEqual([picture.getpixel(at) for at in ((256, 256), (256, 60), (2, 2))], [(170, 0, 0), (255, 255, 255), (255, 255, 255)])


class MessageTests(ServiceTestCase):
    """What arrives is opened again here, as a browser would."""

    def setUp(self):
        super().setUp()
        self.arrived, self.answer = [], 201
        fake = patch("phones.push.send", side_effect=self.take)
        fake.start()
        self.addCleanup(fake.stop)

    def take(self, url, headers, body):
        self.arrived.append((url, headers, body))
        return self.answer

    def with_messages(self, role, endpoint=PLACE):
        client, browser = self.client_for(role), Browser()
        self.call(client, "get", "session")
        self.assertEqual(self.call(client, "post", "me/messages", browser.asks(endpoint)).json()["is_on"], True)
        return client, browser

    def test_a_phone_hears_once_that_food_is_ready(self):
        waiter, browser = self.with_messages(Role.WAITER)
        self.assertEqual(tell_phones(), 0)
        order = self.open(waiter)
        self.send(order, (self.dal, 2), client=waiter)
        self.kitchen("cooking")
        self.kitchen("ready")
        self.assertEqual((tell_phones(), tell_phones()), (1, 0))
        url, headers, body = self.arrived[0]
        self.assertEqual(url, PLACE)
        self.assertEqual((headers["Content-Encoding"], headers["Authorization"][:8]), ("aes128gcm", "vapid t="))
        self.assertNotIn(b"Table", body)
        message = browser.opens(body)
        self.assertEqual((message["title"], message["to"]), ("Test Kitchen", f"/orders/{order['id']}"))
        self.assertEqual(message["body"], "Table 1: 2 × Dal")

    def test_one_person_whose_news_fails_does_not_silence_the_others(self):
        self.with_messages(Role.WAITER)
        self.with_messages(Role.CHEF, endpoint=f"{PLACE}d")
        self.send(self.open(), (self.dal, 2))
        self.kitchen("cooking")
        self.kitchen("ready")
        real = push.alerts_for
        with patch("phones.push.alerts_for", side_effect=lambda person: 1 / 0 if person.role == Role.CHEF else real(person)):
            with self.assertLogs("restroflow.clock", "ERROR"):
                self.assertEqual(tell_phones(), 1)
        self.assertEqual(self.arrived[0][0], PLACE)

    def test_the_kitchen_hears_of_tickets_but_its_list_does_not_keep_them(self):
        order = self.open()
        self.send(order, (self.dal, 1))
        chef, browser = self.with_messages(Role.CHEF)
        self.assertEqual(tell_phones(), 0)  # it was on the screen already
        self.send(order, (self.roti, 4))
        self.assertEqual(tell_phones(), 1)
        self.assertRegex(browser.opens(self.arrived[0][2])["body"], r"^KOT \d+, ")
        self.assertEqual(self.call(chef, "get", "notes").json(), {"unread": 0, "notes": []})
        self.assertEqual(self.call(chef, "get", "alerts").json()["unread"], 0)

    def test_what_somebody_read_already_or_long_ago_does_not_ring(self):
        self.with_messages(Role.WAITER)
        waiter, now = self.staff[Role.WAITER], timezone.now()
        Note.objects.create(person=waiter, key="read", kind="call", text="read", to="/", read_at=now)
        Note.objects.create(person=waiter, key="old", kind="call", text="old", to="/", at=now - timedelta(hours=1))
        Note.objects.create(person=waiter, key="new", kind="call", text="new", to="/", at=now)
        self.assertEqual(tell_phones(), 1)

    def test_messages_end_with_signing_out_a_new_password_a_block_or_an_account_that_is_off(self):
        def rings():
            Note.objects.all().delete()
            Note.objects.create(person=waiter, key="call", kind="call", text="Table 5 asks for you", to="/orders")
            return tell_phones()

        waiter = self.staff[Role.WAITER]
        client, _ = self.with_messages(Role.WAITER)
        self.assertEqual(rings(), 1)
        self.call(client, "post", "me/password", {"current": PASSWORD, "new": "Mango-orchard-77"})
        self.assertEqual(rings(), 1)  # their own change on this phone
        manager = self.client_for(Role.MANAGER)
        self.assertEqual(self.call(manager, "post", f"team/{waiter.id}/password").status_code, 200)
        self.assertEqual(rings(), 0)
        for end in ("sign-out", "me/messages/off"):
            Staff.objects.filter(pk=waiter.id).update(must_change_password=False)
            client, _ = self.with_messages(Role.WAITER)
            self.assertEqual(rings(), 1)
            self.assertEqual(self.call(client, "post", end).status_code, 200)
            self.assertEqual(rings(), 0, end)
        self.with_messages(Role.WAITER)
        Staff.objects.filter(pk=waiter.id).update(is_active=False)
        self.assertEqual(rings(), 0)
        Staff.objects.filter(pk=waiter.id).update(is_active=True)
        self.assertEqual(rings(), 1)
        Phone.objects.update(blocked_at=timezone.now())
        self.assertEqual(rings(), 0)

    def test_a_phone_without_the_app_is_not_asked_again(self):
        client, _ = self.with_messages(Role.WAITER)
        self.answer = 500
        self.assertEqual(self.call(client, "post", "me/messages/test").status_code, 409)
        self.assertTrue(self.call(client, "get", "me/messages").json()["is_on"])
        self.answer = 410
        self.assertEqual(self.call(client, "post", "me/messages/test").status_code, 409)
        self.assertFalse(self.call(client, "get", "me/messages").json()["is_on"])
        self.assertEqual(self.call(client, "post", "me/messages/test").json()["code"], "messages_off")

    def test_a_test_message_arrives_but_not_without_end(self):
        client, browser = self.with_messages(Role.WAITER)
        self.assertEqual([self.call(client, "post", "me/messages/test").status_code for _ in range(11)], [200] * 10 + [429])
        self.assertEqual(browser.opens(self.arrived[0][2])["body"], "This is a test. Messages arrive here.")

    def test_only_an_address_on_the_internet_with_real_keys(self):
        client, good = self.client_for(Role.WAITER), Browser().asks()
        self.call(client, "get", "session")
        for wrong in (
            {"endpoint": "http://push.example.com/a"},
            {"endpoint": "file:///etc/passwd"},
            {"p256dh": "AAAA"},
            {"auth": "AAAA"},
            {"p256dh": good["p256dh"][:-4] + "AAAA"},
        ):
            self.assertEqual(self.call(client, "post", "me/messages", {**good, **wrong}).status_code, 422, wrong)
        self.assertFalse(self.call(client, "get", "me/messages").json()["is_on"])

    def test_one_browser_is_one_phone(self):
        self.with_messages(Role.WAITER)
        self.with_messages(Role.CHEF)  # the same browser after its cookies were cleared
        self.assertEqual([p.person.role for p in Phone.objects.exclude(endpoint="")], ["chef"])

    def test_two_people_in_the_tabs_of_one_browser(self):
        waiter, _ = self.with_messages(Role.WAITER)
        chef = self.client_for(Role.CHEF)
        chef.cookies["rf_phone"] = waiter.cookies["rf_phone"].value
        self.call(chef, "get", "session")
        self.assertEqual(Phone.objects.count(), 1)
        self.call(chef, "post", "me/messages", Browser().asks())
        state = [{key: self.call(who, "get", "me/messages").json()[key] for key in ("is_on", "is_mine")} for who in (waiter, chef)]
        self.assertEqual(state, [{"is_on": False, "is_mine": False}, {"is_on": True, "is_mine": True}])  # whoever signed in last
        self.call(waiter, "post", "me/messages/off")
        self.call(waiter, "post", "sign-out")
        self.assertTrue(self.call(chef, "get", "me/messages").json()["is_on"])

    def test_our_key_stays_the_same_and_stands_locked(self):
        first = push.sender_key().private_numbers()
        self.assertEqual(push.sender_key().private_numbers(), first)
        self.assertNotIn(text(first.private_value.to_bytes(32)), SenderKey.objects.get().secret)
        with override_settings(SECRET_KEY="another secret key, long enough for the test"):
            self.assertNotEqual(push.sender_key().private_numbers(), first)
