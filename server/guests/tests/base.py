import uuid
from datetime import timedelta

from django.test import Client
from django.utils import timezone

from money.tests.base import MoneyTestCase
from people.models import RoleGrant
from restaurant.hours import at
from restaurant.models import Restaurant

ALWAYS = [[["00:00", "00:00"]]] * 7  # the whole day: a test must not fail in the last minute before midnight


def key():
    return str(uuid.uuid4())


class GuestTestCase(MoneyTestCase):
    """Everything guests can do is switched on, and the restaurant is open all day."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        RoleGrant.objects.create(role="cashier", permission="manage_bookings")
        Restaurant.objects.update(
            opening_hours=ALWAYS, online_bookings=True, table_ordering=True, online_takeaway=True, takeaway_waits=False, phone="020 5550 0142"
        )
        cls.day = timezone.localdate() + timedelta(days=5)

    def setUp(self):
        super().setUp()
        self.guest = Client()

    def rules(self, **values):
        Restaurant.objects.update(**values)

    # Bookings
    def book(self, clock="19:00", guests=2, client=None, day=None, **more):
        body = {"key": key(), "starts_at": at(day or self.day, clock).isoformat(), "guests": guests, "name": "Asha", "phone": "98765 43210", **more}
        return self.call(client or self.guest, "post", "site/bookings", body)

    # At the table
    def join(self, table=None, client=None, name="Asha", **more):
        return self.call(client or self.guest, "post", f"site/tables/{(table or self.t1).code}/join", {"name": name, **more})

    def let_guests_in(self, table=None):
        """Staff open a table for its guests: the code for their phones."""
        return self.ok(self.waiter, "post", f"tables/{(table or self.t1).id}/guests/open")["code"]

    def at_table(self):
        order = self.open()
        self.assertEqual(self.join(code=self.let_guests_in()).json()["order_id"], order["id"])
        return order

    def more(self, order, *wanted, client=None, **extra):
        body = {"key": key(), "items": self.items(*wanted), **extra}
        return self.call(client or self.guest, "post", f"site/orders/{order['id']}/send", body)

    # Takeaway
    def basket(self, *wanted):
        items = self.items(*(wanted or [(self.dal, 1)]))
        return items, self.ok(self.guest, "post", "site/quote", {"items": items})["total"]

    def takeaway(self, *wanted, client=None, **more):
        items, total = self.basket(*wanted)
        body = {"key": key(), "items": items, "total": total, "name": "Asha", "phone": "9876543210", **more}
        return self.call(client or self.guest, "post", "site/takeaway", body)
