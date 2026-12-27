"""The customer screen at the till, and the adverts on it."""

import io
from datetime import timedelta
from unittest.mock import patch

from django.utils import timezone
from PIL import Image

from devices.models import Advert, Clip, CustomerScreen
from guests.tests.base import GuestTestCase, key
from restaurant.models import Restaurant
from service.models import Photo

MP4 = b"\0\0\0\x18ftypmp42" + bytes(range(256)) * 8


class ScreenCase(GuestTestCase):
    def setUp(self):
        super().setUp()
        self.rules(upi_address="lotus@okbank")
        self.ok(self.manager, "post", "customer-screens", {"name": "Counter 1"})
        self.screen = CustomerScreen.objects.get()

    def see(self, screen=None):
        return self.ok(self.guest, "get", f"site/screens/{(screen or self.screen).code}")

    def show(self, client=None, **what):
        return self.ok(client or self.cashier, "put", f"customer-screens/{self.screen.id}/show", what)

    def later(self, **time):
        """As if this much time had passed since the till last sent something."""
        self.screen.refresh_from_db()
        CustomerScreen.objects.update(shown_at=self.screen.shown_at - timedelta(**time))

    def upload(self, what, data, code=200):
        response = self.manager.post(f"/api/adverts/{what}", data, content_type="application/octet-stream")
        self.assertEqual(response.status_code, code, response.content)
        return response.json()


class CustomerScreenTests(ScreenCase):
    def test_it_follows_the_order_while_it_is_typed(self):
        self.assertIsNone(self.see()["now"])
        self.show(items=self.items((self.dal, 2)))
        now = self.see()["now"]
        self.assertEqual((now["kind"], now["lines"], now["due"]), ("order", [{"name": "Dal", "options": [], "quantity": 2, "amount": 40000}], 42000))
        self.show(items=self.items((self.dal, 1)), paying=True)
        self.assertIn("am=210.00", self.see()["now"]["upi"]["link"])

    def test_a_second_monitor_opened_from_the_till(self):
        here = self.ok(self.waiter, "post", "customer-screens/here")
        self.assertEqual(self.ok(self.waiter, "post", "customer-screens/here"), here)  # the same one again
        screen = CustomerScreen.objects.get(pk=here["id"])
        self.assertEqual(here["link"], f"/screen/{screen.code}")
        self.ok(self.waiter, "put", f"customer-screens/{screen.id}/show", {"items": [{"dish_id": self.dal.id, "quantity": 1}]})
        self.assertEqual(self.see(screen)["now"]["kind"], "order")
        self.no("not_allowed", self.waiter, "put", f"customer-screens/{screen.id}/show", {"bill_id": 1})

    def test_an_order_without_a_bill(self):
        order = self.ok(self.cashier, "post", "quick-orders", {"key": key(), "kind": "takeaway", "items": [{"dish_id": self.dal.id, "quantity": 2}]})["order"]
        self.show(order_id=order["id"], paying=True)
        now = self.see()["now"]
        self.assertEqual((now["kind"], now["due"], now["upi"]["amount"]), ("pay", 42000, 42000))
        # a booking deposit or a discount at the till leaves less to pay
        self.show(order_id=order["id"], paying=True, amount=12000)
        now = self.see()["now"]
        self.assertEqual((now["due"], now["upi"]["amount"]), (12000, 12000))
        # paid while the screen still shows the code: it says thank you by itself
        self.ok(self.cashier, "post", f"orders/{order['id']}/checkout", {"total": 42000, "payments": [{"method": "upi", "amount": 42000, "key": key()}]})
        self.assertEqual(self.see()["now"], {"kind": "thanks", "paid": 42000})

    def test_the_code_stays_three_minutes_and_an_order_without_one_goes_at_once(self):
        self.show(items=self.items((self.dal, 1)))
        self.assertFalse(self.show()["shown"])
        self.assertIsNone(self.see()["now"])
        self.show(items=self.items((self.dal, 1)), paying=True)
        self.later(minutes=1)
        self.assertTrue(self.show()["shown"])
        self.assertIsNotNone(self.see()["now"])
        self.later(minutes=3)
        self.assertFalse(self.show()["shown"])
        self.assertIsNone(self.see()["now"])

    def test_a_bill_is_shown_until_it_is_paid_then_a_thank_you(self):
        bill = self.issue(self.draft((self.dal, 1)))
        self.show(bill_id=bill["id"], amount=10500)
        now = self.see()["now"]
        self.assertEqual((now["kind"], now["due"], now["upi"]["amount"]), ("pay", 10500, 10500))
        self.pay(bill, 10500)
        self.assertEqual(self.see()["now"]["due"], 10500)
        self.pay(bill, 10500)
        self.assertEqual(self.see()["now"], {"kind": "thanks", "paid": 21000})
        with patch("devices.screens.THANKS", timedelta(0)):
            self.assertIsNone(self.see()["now"])

    def test_an_order_left_alone_makes_room_for_the_adverts(self):
        bill = self.issue(self.draft((self.dal, 1)))
        for seconds in (45, 600):  # a payment code stays three minutes at least, or as long as an order
            self.ok(self.manager, "put", f"customer-screens/{self.screen.id}", {"name": "Counter 1", "idle_seconds": seconds})
            for what, stays in (
                ({"items": self.items((self.dal, 1))}, seconds),
                ({"items": self.items((self.dal, 1)), "paying": True}, max(180, seconds)),
                ({"bill_id": bill["id"]}, max(180, seconds)),
            ):
                self.show(**what)
                self.later(seconds=stays - 2)
                self.assertIsNotNone(self.see()["now"])
                self.later(seconds=3)
                self.assertIsNone(self.see()["now"])

    def test_nothing_about_the_guest_or_the_staff_is_shown(self):
        bill = self.draft((self.dal, 1))
        bill = self.ok(
            self.cashier,
            "put",
            f"bills/{bill['id']}",
            {"customer_name": "Nila Bose", "customer_phone": "98765 43210", "customer_gstin": "", "with_service_charge": False},
        )
        self.show(bill_id=self.issue(bill)["id"])
        page = self.guest.get(f"/api/site/screens/{self.screen.code}").content.decode()
        for secret in ("Nila", "98765", "Cashier", "Waiter", self.t3.name + '"'):
            self.assertNotIn(secret, page)

    def test_a_new_address_stops_the_old_one(self):
        old = self.screen.code
        self.ok(self.manager, "post", f"customer-screens/{self.screen.id}/new-address")
        self.no("not_found", self.guest, "get", f"site/screens/{old}")
        self.screen.refresh_from_db()
        self.see()
        self.ok(self.manager, "put", f"customer-screens/{self.screen.id}", {"name": "Counter 1", "is_on": False})
        self.no("not_found", self.guest, "get", f"site/screens/{self.screen.code}")
        self.no("not_found", self.cashier, "put", f"customer-screens/{self.screen.id}/show", {})

    def test_the_address_is_only_for_those_who_set_it_up(self):
        [row] = self.ok(self.cashier, "get", "customer-screens")["screens"]
        self.assertNotIn("link", row)
        self.assertIn("/screen/", self.ok(self.manager, "get", "customer-screens/setup")["screens"][0]["link"])
        self.no("not_allowed", self.cashier, "get", "customer-screens/setup")
        self.no("not_allowed", self.chef, "put", f"customer-screens/{self.screen.id}/show", {})

    def test_showing_an_order_wakes_no_other_screen(self):
        before = self.ok(self.cashier, "get", "pulse")["version"]
        self.show(items=self.items((self.dal, 1)))
        self.assertEqual(self.ok(self.cashier, "get", "pulse")["version"], before)


class AdvertTests(ScreenCase):
    def picture(self, colour="red"):
        out = io.BytesIO()
        Image.new("RGB", (400, 300), colour).save(out, "PNG")
        return self.upload("picture", out.getvalue())["adverts"][-1]

    def change(self, advert, code=200, **values):
        body = {field: advert[field] for field in ("text", "screen_id", "first_day", "last_day", "is_on")} | values
        response = self.call(self.manager, "put", f"adverts/{advert['id']}", body)
        self.assertEqual(response.status_code, code, response.content)

    def shown(self, screen=None):
        return [a["id"] for a in self.see(screen)["adverts"]]

    def test_dates_screens_and_order(self):
        first, second = self.picture(), self.picture("blue")
        self.assertEqual(self.shown(), [first["id"], second["id"]])
        self.ok(self.manager, "post", "adverts/sort", {"ids": [second["id"], first["id"]]})
        self.assertEqual(self.shown(), [second["id"], first["id"]])
        today = Restaurant.current().day_of()
        self.change(first, first_day=(today + timedelta(days=1)).isoformat())
        self.assertEqual(self.shown(), [second["id"]])
        self.change(first, first_day=today.isoformat(), last_day=today.isoformat())
        self.assertEqual(self.shown(), [second["id"], first["id"]])
        self.change(first, code=422, first_day=today.isoformat(), last_day=(today - timedelta(days=1)).isoformat())
        other = self.ok(self.manager, "post", "customer-screens", {"name": "Counter 2"})["screens"][1]
        self.change(first, screen_id=other["id"])
        self.assertEqual((self.shown(), self.shown(CustomerScreen.objects.get(pk=other["id"]))), ([second["id"]], [second["id"], first["id"]]))
        self.change(second, is_on=False)
        self.assertEqual(self.shown(), [])
        self.ok(self.manager, "delete", f"customer-screens/{other['id']}")
        self.assertEqual((Advert.objects.count(), Photo.objects.count()), (1, 1))

    def test_a_video_is_sent_in_pieces(self):
        advert = self.upload("video", MP4)["adverts"][0]
        self.assertEqual((advert["kind"], advert["url"][-4:]), ("video", ".mp4"))
        whole = self.guest.get(advert["url"])
        self.assertEqual((whole.status_code, whole.content, whole["Content-Type"], whole["Accept-Ranges"]), (200, MP4, "video/mp4", "bytes"))
        for wanted, part, said in (
            ("bytes=0-1", MP4[:2], "0-1"),
            ("bytes=100-", MP4[100:], f"100-{len(MP4) - 1}"),
            ("bytes=-5", MP4[-5:], f"{len(MP4) - 5}-{len(MP4) - 1}"),
        ):
            piece = self.guest.get(advert["url"], headers={"Range": wanted})
            self.assertEqual((piece.status_code, piece.content, piece["Content-Range"]), (206, part, f"bytes {said}/{len(MP4)}"))
        self.assertEqual(self.guest.get(advert["url"], headers={"Range": "bytes=99999-"}).status_code, 416)
        again = self.upload("video", MP4)["adverts"][1]
        self.ok(self.manager, "delete", f"adverts/{advert['id']}")
        self.assertEqual(Clip.objects.count(), 1)
        self.ok(self.manager, "delete", f"adverts/{again['id']}")
        self.assertEqual(Clip.objects.count(), 0)
        self.assertEqual(self.guest.get(advert["url"]).status_code, 404)

    def test_other_files_are_refused(self):
        self.upload("video", b"<html>hello</html>", code=422)
        self.upload("picture", b"not a picture", code=422)
        self.no("not_allowed", self.cashier, "post", "adverts/sort", {"ids": []})

    def test_the_screen_was_seen(self):
        self.see()
        self.assertLess(timezone.now() - CustomerScreen.objects.get().seen_at, timedelta(seconds=5))
        path, body = f"customer-screens/{self.screen.id}", {"name": "Counter 1", "advert_seconds": 20, "fills": True}
        for wrong in ({"idle_seconds": 9}, {"advert_seconds": 2}, {"advert_seconds": 121}):
            self.no("check_fields", self.manager, "put", path, body | wrong)
        self.ok(self.manager, "put", path, body)
        self.assertEqual((self.see()["advert_seconds"], self.see()["fills"]), (20, True))

    def test_a_title_and_one_screen_from_the_start(self):
        out = io.BytesIO()
        Image.new("RGB", (40, 30)).save(out, "GIF")
        [advert] = self.upload(f"picture?text=Thali&screen_id={self.screen.id}", out.getvalue())["adverts"]
        self.assertEqual((advert["text"], advert["screen_id"]), ("Thali", self.screen.id))
        self.upload("video?screen_id=999999", MP4, code=404)
