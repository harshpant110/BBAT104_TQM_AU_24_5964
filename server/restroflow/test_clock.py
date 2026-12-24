"""The clock works on several things at a time, and two people who do the same at the same moment get a plain answer."""

import threading
import uuid
from unittest import mock

from django.db import connection

from books.models import Category, Expense
from guests.management.commands import housekeeping
from money.tests.base import RaceCase


class ClockTests(RaceCase):
    def test_something_slow_holds_up_nothing_else_and_runs_only_once(self):
        begun, go_on, ran = threading.Event(), threading.Event(), []

        def slow():
            ran.append("slow")
            begun.set()
            go_on.wait(10)
            return 0

        def quick():
            ran.append("quick")
            return 0

        def other_clock():
            try:
                housekeeping.turn(1)
            finally:
                connection.close()

        with mock.patch.object(housekeeping, "ROWS", [[quick], [slow]]):
            thread = threading.Thread(target=other_clock)
            thread.start()
            begun.wait(10)
            housekeeping.turn(0)  # does not wait for the slow one
            housekeeping.turn(1)  # a second clock leaves alone what the first is doing
            go_on.set()
            thread.join()
            self.assertEqual(ran, ["slow", "quick"])
            housekeeping.turn(1)
            self.assertEqual(ran, ["slow", "quick", "slow"])


class ClashTests(RaceCase):
    def test_the_same_tap_twice_at_the_same_moment_counts_once(self):
        h, category = self.helper, Category.objects.create(name="Tea")
        body = {"key": str(uuid.uuid4()), "day": h.day(), "category_id": category.id, "amount": 10000, "paid_from": "bank", "note": "Tea for all"}
        spend = lambda: h.call(h.manager, "post", "expenses", body)
        for _ in range(3):
            self.assertLessEqual(set(self.together(spend, spend, spend)), {200, 503})
        self.assertEqual((spend().status_code, Expense.objects.count()), (200, 1))
