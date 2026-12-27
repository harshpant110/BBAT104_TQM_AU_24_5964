"""Restaurant details (MGR-015)."""

import re
from datetime import timedelta
from unittest import mock

from django.conf import settings
from django.test import Client, SimpleTestCase
from django.utils import timezone

from people.models import AuditEntry
from people.permissions import Role
from people.tests.helpers import ApiTestCase

from .gstin import is_valid_gstin
from .hours import Hours, at
from .models import Restaurant


class GstinTests(SimpleTestCase):
    def test_checksum(self):
        self.assertTrue(is_valid_gstin("27AAPFU0939F1ZV"))
        for wrong in ["27AAPFU0939F1ZW", "27AAPFU0993F1ZV", "27aapfu0939f1zv", "27AAPFU0939F1Z", "", "27AAPFU0939F1ZV\n"]:
            self.assertFalse(is_valid_gstin(wrong), wrong)


class RestaurantTests(ApiTestCase):
    def test_the_owner_changes_the_details_and_guests_see_them(self):
        owner = self.client_for(Role.OWNER)
        body = {"name": "Neem & Clay", "address": "12 Lake Road, Pune", "gstin": "27aapfu0939f1zv", "email": "hi@example.com"}
        saved = self.call(owner, "put", "restaurant", body)
        self.assertEqual(saved.json()["gstin"], "27AAPFU0939F1ZV", saved.content)
        self.assertEqual(self.call(owner, "get", "restaurant").json(), saved.json())
        self.assertEqual(Client().get("/api/site").json()["name"], "Neem & Clay")
        self.assertEqual(AuditEntry.objects.get().details["name"], ["Test Kitchen", "Neem & Clay"])

    def test_mistakes_are_explained_field_by_field(self):
        body = {"name": "", "gstin": "27AAPFU0939F1ZA", "phone": "call me", "email": "nope"}
        response = self.call(self.client_for(Role.OWNER), "put", "restaurant", body)
        self.assertEqual(response.status_code, 422)
        self.assertEqual(set(response.json()["fields"]), {"name", "gstin", "phone", "email"})

    def test_saving_nothing_new_leaves_no_history(self):
        self.call(self.client_for(Role.OWNER), "put", "restaurant", {"name": "Test Kitchen"})
        self.assertFalse(AuditEntry.objects.exists())

    def test_the_public_pages_work(self):
        self.assertEqual(Client().get("/health").json(), {"status": "ok"})
        with mock.patch("restaurant.views.built_page", return_value="<head><title>x</title></head>"):
            home = Client().get("/").content.decode()
            self.assertIn("<title>Test Kitchen</title>", home)
            self.assertIn("application/ld+json", home)
            private = Client().get("/booking/secret-code")
            self.assertContains(private, "noindex")
            self.assertNotContains(private, "ld+json")
            self.assertEqual(Client().get("/no-such-page").status_code, 404)
            # Every page that the website has, also when somebody opens it directly.
            for route in re.findall(r'<Route path="([a-z][^"]*)"', (settings.BASE_DIR.parent / "web/src/site/SiteApp.tsx").read_text()):
                with self.subTest(route):
                    self.assertEqual(Client().get("/" + re.sub(r":\w+", "7", route)).status_code, 200)
        self.assertContains(Client().get("/robots.txt"), "Disallow: /staff")
        self.assertContains(Client().get("/sitemap.xml"), "/our-menu</loc>")

    def test_a_name_cannot_break_out_of_the_page(self):
        Restaurant.objects.update(name="</script><script>alert(1)</script>", tagline='"><img src=x>')
        with mock.patch("restaurant.views.built_page", return_value="<title>x</title>"):
            home = Client().get("/").content.decode()
        self.assertNotIn("<script>alert", home)
        self.assertNotIn("<img", home)

    def test_opening_hours_special_days_and_closures(self):
        manager, today = self.client_for(Role.MANAGER), timezone.localdate()
        every_day = [[["11:00", "15:00"], ["18:00", "01:00"]]] * 7
        bad = [[["11:00", "15:00"], ["14:00", "16:00"]]] + [[]] * 6
        self.assertEqual(self.call(manager, "put", "opening/week", {"opening_hours": bad}).status_code, 422)
        self.assertEqual(self.call(manager, "put", "opening/week", {"opening_hours": every_day}).status_code, 200)
        day = today + timedelta(days=3)
        self.call(manager, "post", "opening/days", {"day": str(day), "hours": [["12:00", "14:00"]], "note": "Festival"})
        self.call(manager, "post", "opening/closures", {"first": str(day + timedelta(days=1)), "last": str(day + timedelta(days=2))})
        book = Hours(today, today + timedelta(days=7))
        self.assertEqual([book.slots(day + timedelta(days=n)) for n in (0, 1, 3)], [[["12:00", "14:00"]], [], every_day[0]])
        late = at(day - timedelta(days=1), "18:00") + timedelta(hours=6)  # midnight: still the evening before
        self.assertEqual(book.open_period(late)[1], at(day, "01:00"))
        self.assertIsNone(book.open_period(at(day, "11:30")))
        # A closure wins over special hours
        self.call(manager, "post", "opening/closures", {"first": str(day), "last": str(day), "note": "Repairs"})
        self.assertEqual(Hours(day, day).slots(day), [])
        found = Client().get("/api/site").json()
        self.assertEqual(len(found["closures"]), 2)
        self.assertEqual(self.call(self.client_for(Role.CASHIER), "get", "opening").status_code, 403)

    def test_who_we_are_and_where(self):
        owner, manager = self.client_for(Role.OWNER), self.client_for(Role.MANAGER)
        body = self.call(manager, "get", "website").json()["identity"]
        new = body | {
            "name": "Neem",
            "latitude": "18.52043",
            "longitude": "73.856743",
            "site_address": {"line1": "4 MG Road", "city": "Pune", "postal_code": "411001"},
        }
        self.assertEqual(self.call(manager, "put", "website/identity", new).status_code, 403)
        for wrong in ({"latitude": None}, {"latitude": "91"}, {"longitude": "x"}):
            self.assertEqual(self.call(owner, "put", "website/identity", new | wrong).status_code, 422, wrong)
        self.assertEqual(self.call(owner, "put", "website/identity", new).json()["latitude"], "18.52043")
        site = Client().get("/api/site").json()
        self.assertEqual((site["name"], site["address"]), ("Neem", "4 MG Road, 411001 Pune"))
        self.assertIn("destination=18.520430,73.856743", site["map_link"])

    def test_the_website_takes_only_https_links(self):
        owner = self.client_for(Role.OWNER)
        for url in ("javascript:alert(1)", "http://example.com", "https://x", "https://a b.com"):
            self.assertEqual(self.call(owner, "put", "website/identity", {"name": "Neem", "links": [{"name": "Us", "url": url}]}).status_code, 422, url)
        good = {"tagline": "Home food", "links": [{"name": "Reviews", "url": "https://example.com/us"}]}
        self.assertEqual(self.call(owner, "put", "website/identity", {"name": "Neem", "links": good["links"]}).status_code, 200)
        self.assertEqual(self.call(self.client_for(Role.MANAGER), "put", "website", {"tagline": good["tagline"]}).status_code, 200)
        site = Client().get("/api/site").json()
        self.assertEqual((site["tagline"], site["links"]), (good["tagline"], good["links"]))
