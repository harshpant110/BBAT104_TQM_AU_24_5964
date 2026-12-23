import time

from django.test import Client, TestCase

from people.models import Staff
from people.permissions import Role
from restaurant.models import Restaurant

PASSWORD = "Tamarind-river-41"


def make_staff(role, username=None, **fields):
    person = Staff(username=username or str(role), full_name=f"{Role(role).label} Person", role=role, **fields)
    person.set_password(PASSWORD)
    person.save()
    return person


class ApiTestCase(TestCase):
    """A set-up restaurant with one person in each role."""

    @classmethod
    def setUpTestData(cls):
        Restaurant.objects.create(name="Test Kitchen")
        cls.staff = {role: make_staff(role) for role in Role}

    def client_for(self, role, **options):
        client = Client(**options)
        client.force_login(Staff.objects.get(username=str(role)))
        session = client.session
        session["seen"] = int(time.time())
        session.save()
        return client

    def call(self, client, method, path, body=None, **extra):
        if method == "get":
            return client.get(f"/api/{path}", body, **extra)
        return getattr(client, method)(f"/api/{path}", body or {}, content_type="application/json", **extra)
