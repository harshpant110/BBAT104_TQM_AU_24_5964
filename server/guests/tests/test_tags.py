import json
import secrets
from datetime import timedelta
from unittest import mock

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from django.test import Client, SimpleTestCase
from django.utils import timezone

from guests.models import Tag, Tap, Touch
from guests.tags import read_tap, signed
from people.models import AuditEntry
from restroflow.secret import opened
from service.models import Order, Table

from .base import GuestTestCase, key


class ProofTests(SimpleTestCase):
    def test_the_example_printed_by_the_maker_of_the_tags(self):
        """From NXP's note AN12196: both keys are zero, the tag is 04DE5F1EACC040 and was read 61 times."""
        zero = bytes(16)
        self.assertEqual(read_tap("EF963FF7828658A599F3041510671E88", "94EED9EE65337086", zero, zero), ("04de5f1eacc040", 61))
        self.assertIsNone(read_tap("EF963FF7828658A599F3041510671E88", "94EED9EE65337087", zero, zero))
        self.assertIsNone(read_tap("EF963FF7828658A599F3041510671E88", "94EED9EE65337086", zero, bytes([1] * 16)))
        for broken in ("", "xyz", "00" * 16, "EF96"):
            self.assertIsNone(read_tap(broken, "94EED9EE65337086", zero, zero))


class TagTests(GuestTestCase):
    def setUp(self):
        super().setUp()
        self.ok(self.manager, "put", "table-tags/rules", {"tag_ordering": True, "tags_open_tables": True})
        self.tag = self.make(self.t1)

    def make(self, table):
        return Tag.objects.get(pk=self.ok(self.manager, "post", "table-tags", {"table_id": table.id})["id"])

    def touch(self, count, tag=None, number="04a1b2c3d4e5f6"):
        """What a real tag puts into its address."""
        tag = tag or self.tag
        _, first, second = (bytes.fromhex(k) for k in json.loads(opened("table tag", tag.keys)))
        who = bytes.fromhex(number) + count.to_bytes(3, "little")
        lock = Cipher(algorithms.AES(first), modes.CBC(bytes(16))).encryptor()
        proof = signed(signed(second, bytes.fromhex("3cc300010080") + who), b"")[1::2]
        return {"who": (lock.update(b"\xc7" + who + secrets.token_bytes(5)) + lock.finalize()).hex(), "proof": proof.hex()}

    def tap(self, count, client=None, tag=None, **more):
        return self.call(client or self.guest, "post", f"site/tags/{(tag or self.tag).code}/tap", self.touch(count, tag, **more))

    def first_order(self, client=None, name="Asha", table=None, **more):
        body = {"key": key(), "name": name, "items": self.items((self.dal, 1)), **more}
        return self.call(client or self.guest, "post", f"site/tables/{(table or self.t1).code}/order", body)

    def test_each_tap_is_good_once(self):
        proof = self.touch(5)
        path = f"site/tags/{self.tag.code}/tap"
        self.assertEqual(self.ok(self.guest, "post", path, proof)["table_code"], self.t1.code)
        self.no("tap_again", self.guest, "post", path, proof)  # repeated
        self.no("tap_again", Client(), "post", path, proof)  # copied
        self.no("tap_again", Client(), "post", path, self.touch(4))  # an older one
        self.no("tap_again", Client(), "post", path, {**self.touch(6), "proof": "00" * 8})  # forged
        self.no("tap_again", Client(), "post", path, self.touch(7, number="04ffffffffffff"))  # another tag with the same keys
        other = self.make(self.t2)
        self.no("tap_again", Client(), "post", path, self.touch(8, tag=other))
        self.assertEqual(self.tap(9).status_code, 200)

    def test_a_tag_that_is_off_and_one_with_new_keys(self):
        path = f"table-tags/{self.tag.id}"
        self.tap(1)
        self.no("say_why", self.manager, "put", path, {"is_on": False})
        found = self.ok(self.manager, "put", path, {"name": "Window side", "is_on": False, "off_reason": "Taken away"})["tags"][0]
        self.assertEqual((found["name"], found["is_on"], found["off_reason"]), ("Window side", False, "Taken away"))
        self.assertEqual(self.first_order().json()["code"], "tap_again")  # the tap from before counts no more
        self.assertEqual(self.tap(2, Client()).json()["code"], "tag_off")
        self.assertEqual(self.ok(self.manager, "put", path, {"is_on": True})["tags"][0]["off_reason"], "")
        old = self.touch(3)
        self.ok(self.manager, "post", f"{path}/new-keys")
        self.tag.refresh_from_db()
        self.no("tap_again", Client(), "post", f"site/tags/{self.tag.code}/tap", old)
        self.assertEqual(self.tap(1, Client()).status_code, 200)  # the new tag counts from the start
        touches = self.ok(self.manager, "get", f"{path}/touches")["touches"]
        self.assertEqual([one["problem"] for one in touches], ["", "The keys do not fit", "Switched off", ""])

    def test_checking_an_address_uses_nothing_up(self):
        proof = self.touch(5)
        address = f"https://example.com/tag/{self.tag.code}?e={proof['who']}&c={proof['proof']}"
        for _ in range(2):
            self.assertEqual(
                self.ok(self.manager, "post", "table-tags/check", {"address": address}), {"table": "1", "problem": "", "number": "04A1B2C3D4E5F6", "count": 5}
            )
        self.ok(self.guest, "post", f"site/tags/{self.tag.code}/tap", proof)
        said = lambda address: self.ok(self.manager, "post", "table-tags/check", {"address": address})["problem"]  # noqa: E731
        self.assertEqual(said(address), "Used before, or a copied address")
        self.assertEqual(said(address.replace("&c=", "&c=0")), "The keys do not fit")
        self.assertEqual(said("https://example.com/menu"), "This is not the address of a tag here")
        self.assertEqual(Touch.objects.count(), 1)

    def test_the_first_good_check_ties_the_tag_to_its_chip(self):
        proof = self.touch(5)
        self.ok(self.manager, "post", "table-tags/check", {"address": f"https://example.com/tag/{self.tag.code}?e={proof['who']}&c={proof['proof'][::-1]}"})
        self.assertEqual(self.ok(self.manager, "get", "table-tags")["tags"][0]["number"], "")
        self.ok(self.manager, "post", "table-tags/check", {"address": f"https://example.com/tag/{self.tag.code}?e={proof['who']}&c={proof['proof']}"})
        self.assertEqual(self.ok(self.manager, "get", "table-tags")["tags"][0]["number"], "04A1B2C3D4E5F6")

    def test_replacing_a_tag_and_ordinary_cards(self):
        tags = self.ok(self.manager, "post", f"table-tags/{self.tag.id}/replace")["tags"]
        self.assertEqual([(tag["is_on"], tag["replaces"]) for tag in tags], [(False, False), (True, True)])
        self.assertEqual(self.tap(1).json()["code"], "tag_off")
        self.assertEqual(self.tap(1, tag=Tag.objects.last()).status_code, 200)
        card = self.ok(self.manager, "post", "table-tags", {"table_id": self.t1.id, "is_secure": False})["id"]
        shown = self.ok(self.manager, "post", f"table-tags/{card}/keys")
        self.assertEqual((shown["address"].endswith(f"/t/{self.t1.code}"), shown["keys"]), (True, []))
        self.no("no_keys", self.manager, "post", f"table-tags/{card}/new-keys")
        # Without keys it proves nothing, so it never opens a table.
        forged = {"who": "00" * 16, "proof": "00" * 8}
        self.no("tap_again", self.guest, "post", f"site/tags/{Tag.objects.get(pk=card).code}/tap", forged)

    def test_a_tap_joins_without_the_code(self):
        order = self.at_table()
        friend = Client()
        self.assertEqual(self.join(client=friend, name="Ravi").json()["code"], "needs_code")
        self.tap(1, friend)
        self.assertFalse(self.ok(friend, "get", f"site/tables/{self.t1.code}")["needs_code"])
        self.assertEqual(self.join(client=friend, name="Ravi").json()["order_id"], order["id"])
        self.assertFalse(Tap.objects.exists())  # one tap, one visit

    def test_a_tap_ends_after_half_an_hour(self):
        self.at_table()
        friend = Client()
        self.tap(1, friend)
        with mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(minutes=31)):
            self.assertEqual(self.join(client=friend, name="Ravi").json()["code"], "needs_code")

    def test_the_first_order_opens_the_table_and_paying_closes_it(self):
        self.tap(1)
        self.assertFalse(Order.objects.exists())  # a tap alone opens nothing
        self.assertEqual(self.ok(self.guest, "get", "site/orders")["tapped"], {"code": self.t1.code, "place": "Table 1"})
        self.assertTrue(self.ok(self.guest, "get", f"site/tables/{self.t1.code}")["opens"])
        body = {"key": key()}
        made = self.first_order(**body).json()
        self.assertEqual(self.first_order(**body).json()["id"], made["id"])  # a double tap on the button
        order = Order.objects.get()
        self.assertEqual((order.table, order.waiter.username, order.opened_by, order.source), (self.t1, "waiter", None, "staff"))
        self.assertTrue(AuditEntry.objects.filter(action="table_opened_by_guest").exists())
        self.assertEqual(self.ok(self.guest, "get", "site/orders")["tapped"], None)
        self.more(made, (self.roti, 1))
        self.kitchen("ready")
        bill = self.ok(self.cashier, "post", f"orders/{order.id}/bill")
        self.pay(self.issue(bill))
        order.refresh_from_db()
        self.assertEqual(order.status, "closed")
        self.no("tap_again", self.guest, "post", f"site/tables/{self.t1.code}/order", {"key": key(), "name": "Asha", "items": self.items((self.dal, 1))})

    def test_what_staff_decided_about_a_table_stays(self):
        for hold in ("blocked", "cleaning", "reserved"):
            Table.objects.filter(pk=self.t1.pk).update(hold=hold)
            self.guest = Client()
            self.tap(Tag.objects.get(pk=self.tag.pk).count + 1)
            self.assertEqual(self.first_order().json()["code"], "table_closed")
        Table.objects.filter(pk=self.t1.pk).update(hold="")
        self.ok(self.manager, "put", "table-tags/rules", {"tag_ordering": True, "tags_open_tables": False})
        self.assertIsNone(self.ok(self.guest, "get", "site/orders")["tapped"])
        self.assertEqual(self.first_order().json()["code"], "table_closed")
        self.assertFalse(Order.objects.exists())

    def test_no_tap_no_order_and_a_table_nobody_looks_after(self):
        self.assertEqual(self.first_order().json()["code"], "tap_again")
        self.tap(1)
        self.assertEqual(self.first_order(table=self.t2).json()["code"], "tap_again")  # only the table that was tapped
        third = self.make(self.t3)
        self.tap(1, tag=third)
        self.assertEqual(self.first_order(table=self.t3).status_code, 200)
        self.assertEqual(Order.objects.get().waiter.username, "manager")

    def test_somebody_else_opened_it_in_the_meantime(self):
        self.tap(1)
        order = self.open()
        self.assertEqual(self.first_order().json()["id"], order["id"])
        self.assertEqual(Order.objects.count(), 1)

    def test_the_first_order_can_wait_for_staff(self):
        self.rules(first_table_order_waits=True)
        self.tap(1)
        self.assertEqual(self.first_order().json()["stage"], "waiting")

    def test_switched_off_a_tag_is_only_the_printed_code(self):
        self.ok(self.manager, "put", "table-tags/rules", {"tag_ordering": False, "tags_open_tables": True})
        self.assertEqual(self.tap(1).json()["table_code"], self.t1.code)
        self.assertFalse(Tap.objects.exists())
        self.assertEqual(self.first_order().json()["code"], "tap_again")

    def test_setting_up_is_for_the_manager_and_looking_at_keys_is_written_down(self):
        self.no("not_allowed", self.waiter, "get", "table-tags")
        self.assertNotIn("keys", str(self.ok(self.manager, "get", "table-tags")))
        shown = self.ok(self.manager, "post", f"table-tags/{self.tag.id}/keys")
        self.assertIn(f"/tag/{self.tag.code}?e=", shown["address"])
        self.assertEqual([len(k) for k in shown["keys"]], [32, 32, 32])
        self.assertNotIn(shown["keys"][0].lower(), self.tag.keys)
        self.assertTrue(AuditEntry.objects.filter(action="tag_keys_shown").exists())
        self.assertEqual(self.ok(self.manager, "delete", f"table-tags/{self.tag.id}")["tags"], [])
