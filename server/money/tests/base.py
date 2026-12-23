import threading
import uuid

from django.db import connection
from django.test import TransactionTestCase

from people.models import RoleGrant, Staff
from people.permissions import Role
from people.tests.helpers import make_staff
from restaurant.models import Restaurant
from service.tests.base import ServiceTestCase


class MoneyTestCase(ServiceTestCase):
    """GST at 5%, whole-rupee totals, and a cashier who may take 10% off."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        Restaurant.objects.update(gst_status="regular", gstin="27AAPFU0939F1ZV", invoice_prefix="RF", address="12 Lake Road")
        Staff.objects.filter(role=Role.CASHIER).update(discount_percent_limit=10)

    def draft(self, *wanted, table=None):
        """An order with a bill the cashier is preparing. ₹200 of dal by default."""
        order = self.send(self.open(table=table or self.t3), *(wanted or [(self.dal, 1)]))
        return self.ok(self.cashier, "post", f"orders/{order['id']}/bill")

    def issue(self, bill, client=None):
        return self.ok(client or self.cashier, "post", f"bills/{bill['id']}/issue", {"total": bill["figures"]["total"]})

    def pay(self, bill, amount=None, method="upi", client=None, **more):
        body = {"key": str(uuid.uuid4()), "method": method, "amount": amount or bill["due"], **more}
        return self.ok(client or self.cashier, "post", f"bills/{bill['id']}/payments", body)

    def paid(self, *wanted, method="upi", **more):
        return self.pay(self.issue(self.draft(*wanted, **more)), method=method)

    def refund_body(self, amount, method="upi", lowers_bill=True, **more):
        return {"key": str(uuid.uuid4()), "method": method, "amount": amount, "lowers_bill": lowers_bill, "reason": "Cold food", **more}

    def pin(self, client, pin="4826"):
        self.ok(client, "post", "me/pin", {"password": "Tamarind-river-41", "pin": pin})
        return pin

    def day(self):
        return Restaurant.current().day_of().isoformat()


class RaceCase(TransactionTestCase):
    """For tests with real threads against the real database: two people, or two taps, at the same moment."""

    def setUp(self):
        from people.tests.test_gates import STARTING

        RoleGrant.objects.all().delete()
        RoleGrant.objects.bulk_create(RoleGrant(role=r, permission=c) for r, codes in STARTING.items() for c in codes.split())
        MoneyTestCase.staff = {}
        Restaurant.objects.create(name="Test Kitchen")
        MoneyTestCase.staff = {role: make_staff(role) for role in Role}
        MoneyTestCase.fill()
        self.helper = MoneyTestCase()
        MoneyTestCase.setUp(self.helper)

    def together(self, *calls):
        """Runs the calls at once and returns their status codes."""
        gate, codes = threading.Barrier(len(calls)), []

        def run(call):
            try:
                gate.wait()
                codes.append(call().status_code)
            finally:
                connection.close()

        threads = [threading.Thread(target=run, args=(call,)) for call in calls]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        return sorted(codes)
