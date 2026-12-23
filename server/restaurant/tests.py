"""Restaurant details (MGR-015)."""

from django.test import Client, SimpleTestCase

from people.models import AuditEntry
from people.permissions import Role
from people.tests.helpers import ApiTestCase

from .gstin import is_valid_gstin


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
        self.assertContains(Client().get("/"), "Neem &amp; Clay")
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
        self.assertContains(Client().get("/"), "Test Kitchen")
