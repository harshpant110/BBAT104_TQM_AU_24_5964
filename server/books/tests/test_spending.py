"""Expenses, the petty cash box, budgets, and what is left at the end."""

import io
import uuid
from datetime import date, timedelta
from unittest import mock

from django.db import DatabaseError, connection, transaction
from django.test.utils import CaptureQueriesContext
from openpyxl import load_workbook

from books.models import BankLine, BoxEntry, Category, Expense
from money.models import CashMove, DayClose
from money.tests.base import RaceCase
from people.models import AuditEntry
from people.permissions import Role
from restaurant.models import Restaurant
from stock.tests.base import StockTestCase


class BooksCase(StockTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.repairs, cls.rent = (Category.objects.get(name=name) for name in ("Repairs", "Rent"))

    def body(self, amount=50000, paid_from="bank", category=None, **more):
        return {
            "key": str(uuid.uuid4()), "day": self.day(), "category_id": (category or self.repairs).id, "amount": amount, "paid_from": paid_from,
            "note": "Fixed the tap", **more,
        }  # fmt: skip

    def spend(self, amount=50000, client=None, **more):
        return self.ok(client or self.manager, "post", "expenses", self.body(amount, **more))

    def spent(self):
        return self.ok(self.owner, "get", "expenses")["spent"]["total"]

    def decide(self, expense, approve, note="", client=None):
        return self.ok(client or self.manager, "post", f"approvals/{expense['approval_id']}/decide", {"approve": approve, "note": note})

    def fill_box(self, amount=100000):
        return self.ok(self.cashier, "post", "petty-cash/put-in", {"key": str(uuid.uuid4()), "amount": amount, "note": "From the bank"})


class ExpenseTests(BooksCase):
    def test_a_cashiers_expense_waits_and_a_managers_counts(self):
        body = self.body()
        mine = self.ok(self.cashier, "post", "expenses", body)
        self.assertEqual(self.ok(self.cashier, "post", "expenses", body)["id"], mine["id"])  # a second tap
        self.assertEqual((mine["status"], self.spent()), ("waiting", 0))
        self.assertEqual(self.spend(70000)["status"], "approved")
        self.assertEqual(self.spent(), 70000)
        self.decide(mine, True)
        self.assertEqual(self.spent(), 120000)
        self.no("already_decided", self.manager, "post", f"approvals/{mine['approval_id']}/decide", {"approve": True})
        self.assertEqual(len(self.ok(self.cashier, "get", "expenses")["expenses"]), 1)  # their own only
        self.assertIsNone(self.ok(self.cashier, "get", "expenses")["spent"])
        self.no("not_allowed", self.waiter, "get", "expenses")
        self.no("not_allowed", self.owner, "post", "expenses", self.body())

    def test_a_no_needs_a_reason_that_the_sender_reads(self):
        mine = self.spend(client=self.cashier)
        self.no("no_reason", self.manager, "post", f"approvals/{mine['approval_id']}/decide", {"approve": False})
        self.decide(mine, False, "No receipt")
        seen = self.ok(self.cashier, "get", "expenses")["expenses"][0]
        self.assertEqual((seen["status"], seen["answer"], self.spent()), ("rejected", "No receipt", 0))

    def test_limits_of_the_manager_and_the_owner(self):
        setup = self.ok(self.manager, "get", "expenses/setup")
        self.ok(self.manager, "put", "expenses/setup", {**setup, "expense_limit": 60000})
        self.assertEqual(self.spend(40000, self.cashier)["status"], "approved")
        self.assertEqual(self.spend(30000, self.cashier)["status"], "waiting")  # 700 on one day is above 600
        rules = self.ok(self.owner, "get", "money-rules")["rules"]
        self.ok(self.owner, "put", "money-rules", {**rules, "owner_approves_expense": 100000})
        big = self.spend(100001)
        self.assertEqual(big["status"], "waiting")
        self.no("own_request", self.manager, "post", f"approvals/{big['approval_id']}/decide", {"approve": True})
        self.decide(big, True, client=self.owner)
        self.no("not_allowed", self.cashier, "put", "expenses/setup", {**setup, "expense_limit": 10**6})

    def test_from_the_till(self):
        self.no("no_till", self.cashier, "post", "expenses", self.body(paid_from="till"))
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 60000})
        self.no("not_enough_cash", self.cashier, "post", "expenses", self.body(60001, "till"))
        yesterday = str(date.fromisoformat(self.day()) - timedelta(days=1))
        self.no("wrong_day", self.cashier, "post", "expenses", self.body(paid_from="till", day=yesterday))
        pin = self.pin(self.manager)
        by_pin = {"approver_id": self.staff[Role.MANAGER].id, "pin": pin}
        self.assertEqual(self.spend(10000, self.cashier, paid_from="till", **by_pin)["status"], "approved")
        waits = self.spend(20000, self.cashier, paid_from="till")
        self.no("request_waiting", self.cashier, "post", "till/count", {"counted": 0})
        self.decide(waits, True)
        self.assertEqual(self.ok(self.cashier, "get", "till")["shift"]["expected_cash"], 30000)
        self.ok(self.manager, "post", f"expenses/{waits['id']}/void", {"reason": "Typed twice"})
        self.assertEqual(self.ok(self.cashier, "get", "till")["shift"]["expected_cash"], 50000)
        self.assertEqual((self.spent(), CashMove.objects.count()), (10000, 3))
        self.ok(self.cashier, "post", "till/count", {"counted": 50000})
        first = Expense.objects.order_by("id").first()
        self.no("till_counted", self.manager, "post", f"expenses/{first.id}/void", {"reason": "Typed twice"})

    def test_voided_but_never_deleted_and_not_after_the_day_is_closed(self):
        expense, waiting = self.spend(), self.spend(1000, self.cashier)
        self.no("requests_waiting", self.manager, "post", f"days/{self.day()}/close", {})
        self.no("wrong_state", self.manager, "post", f"expenses/{waiting['id']}/void", {"reason": "Not ours"})
        self.ok(self.cashier, "post", f"approvals/{waiting['approval_id']}/withdraw")
        self.no("check_fields", self.manager, "post", f"expenses/{expense['id']}/void", {"reason": "no"})
        self.no("not_allowed", self.cashier, "post", f"expenses/{expense['id']}/void", {"reason": "Not ours"})
        self.ok(self.manager, "post", f"days/{self.day()}/close", {})
        self.assertEqual(DayClose.objects.get().summary["expenses"], 50000)
        self.assertEqual(self.ok(self.manager, "get", f"days/{self.day()}")["expenses"]["total"], 50000)
        self.no("day_closed", self.manager, "post", f"expenses/{expense['id']}/void", {"reason": "Not ours"})
        self.no("day_closed", self.manager, "post", "expenses", self.body())
        for change in (lambda: Expense.objects.all().delete(), lambda: Expense.objects.update(amount=1)):
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()
        self.assertEqual(AuditEntry.objects.filter(action="expense_written").count(), 2)

    def test_categories_that_were_used_stay(self):
        self.spend()
        setup = self.ok(self.manager, "get", "expenses/setup")
        rows = [c for c in setup["categories"] if c["id"] != self.repairs.id]
        rows[0]["name"], rows[1]["name"] = rows[1]["name"], rows[0]["name"]
        saved = self.ok(self.manager, "put", "expenses/setup", {"expense_limit": 0, "categories": [*rows, {"name": "Flowers"}]})
        found = {c["name"]: c["is_active"] for c in saved["categories"]}
        self.assertEqual((found["Repairs"], found["Flowers"], len(found)), (False, True, len(setup["categories"]) + 1))
        self.no("same_name", self.manager, "put", "expenses/setup", {"expense_limit": 0, "categories": [{"name": "Tea"}, {"name": "tea"}]})
        self.assertEqual(self.no("not_found", self.manager, "post", "expenses", self.body())["code"], "not_found")


class PettyCashTests(BooksCase):
    def test_the_box_follows_its_lines(self):
        self.no("box_empty", self.cashier, "post", "expenses", self.body(1, "box"))
        self.fill_box()
        mine = self.spend(30000, self.cashier, paid_from="box", payee="Plumber", receipt="A-17")
        self.assertEqual(self.ok(self.cashier, "get", "petty-cash")["amount"], 70000)  # gone from the box even while it waits
        self.no("box_empty", self.manager, "post", "expenses", self.body(70001, "box"))
        self.decide(mine, False, "No receipt")
        self.assertEqual(self.ok(self.cashier, "get", "petty-cash")["amount"], 100000)
        kept = self.spend(20000, paid_from="box")
        self.ok(self.manager, "post", f"expenses/{kept['id']}/void", {"reason": "Money came back"})
        self.no("no_reason", self.cashier, "post", "petty-cash/count", {"key": str(uuid.uuid4()), "counted": 99000})
        body = {"key": str(uuid.uuid4()), "counted": 99000, "note": "Lost coins"}
        self.ok(self.cashier, "post", "petty-cash/count", body)
        box = self.ok(self.cashier, "post", "petty-cash/count", body)  # a second tap
        self.assertEqual((box["amount"], box["entries"][0]["amount"], box["entries"][0]["counted"]), (99000, -1000, 99000))
        self.assertEqual([e["kind"] for e in box["entries"]], ["count", "back", "expense", "back", "expense", "put_in"])
        with self.assertRaises(DatabaseError), transaction.atomic():
            BoxEntry.objects.update(amount=1)


class ProfitTests(BooksCase):
    def day_of_trade(self):
        self.delivered = self.goods((self.rice, 10, 10000), supplier_id=self.farm.id, invoice={"number": "7", "day": self.day(), "total": 105000, "gst": 5000})
        self.recipe(self.dal, (self.rice, 200, "g"))
        self.recipe(self.roti, way="none")
        self.ok(self.manager, "post", "stock/entries", self.entry_body("waste", [(self.rice, 1)], why="spoiled"))
        bill = self.pay(self.issue(self.draft((self.dal, 2))), tip=1000)
        self.spend(50000)
        self.spend(20000, category=self.rent)
        self.spend(99999, self.cashier)  # waits, so it does not count
        return bill

    def test_profit_and_loss(self):
        self.day_of_trade()
        found = self.ok(self.owner, "get", "profit", {"step": "day"})
        self.assertEqual((found["revenue"], found["food"], found["waste"], found["other"]), (40000, 4000, 10000, 0))
        self.assertEqual((found["expenses"]["total"], found["expenses"]["waiting"]), (70000, 99999))
        self.assertEqual((found["income"], found["costs"], found["profit"]), (40000, 84000, -44000))
        self.assertEqual(found["steps"][-1]["profit"], -44000)
        self.assertEqual(found["unknown"], [])
        self.no("not_allowed", self.manager, "get", "profit")  # Managers see expenses, not the profit
        self.assertEqual(self.ok(self.manager, "get", "expenses")["spent"]["categories"][0]["name"], "Repairs")

    def test_the_months_and_the_report_add_up_to_the_same_profit(self):
        Restaurant.objects.update(service_charge_percent=10)
        self.day_of_trade()
        bill = self.draft((self.dal, 1), table=self.t1)
        self.pay(self.issue(self.ok(self.cashier, "put", f"bills/{bill['id']}", {"with_service_charge": True})))
        with mock.patch("books.reports.given_away", return_value={date.fromisoformat(self.day()): 700}):
            found = self.ok(self.owner, "get", "profit", {"step": "day"})
            report = self.ok(self.owner, "get", "reports/view/profit", {"since": self.day(), "until": self.day()})
        self.assertEqual((found["extra"], sum(row["profit"] for row in found["steps"])), (2000, found["profit"]))
        lines, months = report["tables"]
        self.assertEqual(sum(row[1] for row in lines["rows"]), found["profit"])
        self.assertEqual(sum(row[-1] for row in months["rows"]), found["profit"])

    def test_balance(self):
        bill = self.day_of_trade()
        self.ok(self.manager, "post", f"stock/invoices/{self.delivered['invoice_id']}/pay", {"key": str(uuid.uuid4()), "amount": 5000, "way": "bank", "day": self.day()})
        self.issue(self.draft(table=self.t1))  # 210 not paid yet
        found = self.ok(self.owner, "get", "balance")
        self.assertEqual(found["has"], {"money": 42000 - 70000 - 5000, "guests": 21000, "stock": 10 * 10000 - 10000 - 4000})
        self.assertEqual((found["owes"], found["gst"]), ({"suppliers": 100000, "staff": 0, "gifts": 0, "deposits": 0}, 3000))
        self.assertEqual(found["rest"], sum(found["has"].values()) - 100000)
        before = str(date.fromisoformat(self.day()) - timedelta(days=1))
        self.assertEqual(self.ok(self.owner, "get", "balance", {"day": before})["rest"], 0)
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(21000))
        self.assertEqual(self.ok(self.owner, "get", "balance")["has"]["guests"], 21000)

    def test_the_journal_balances(self):
        bill = self.day_of_trade()
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(10001))
        goods = self.delivered
        self.ok(self.manager, "post", f"stock/deliveries/{goods['id']}/send-back", {"key": str(uuid.uuid4()), "reason": "Wet bags", "lines": [{"line_id": goods["lines"][0]["id"], "amount": "1"}]})
        file = self.owner.get("/api/journal.xlsx")
        rows = list(load_workbook(io.BytesIO(file.content)).active.iter_rows(min_row=2, values_only=True))
        sums = {}
        for _, number, _, _, debit, credit in rows:
            sums[number] = round(sums.get(number, 0) + (debit or 0) - (credit or 0), 2)
        self.assertEqual((set(sums.values()), len(sums)), ({0}, 8))
        self.assertIn(("Tips to hand on", None, 10), [row[3:] for row in rows])
        self.assertIn(b"Tips to hand on,,10.0", self.owner.get("/api/journal.csv").content)
        self.no("not_allowed", self.manager, "get", "journal.csv")

    def test_budgets(self):
        self.spend(50000)
        self.spend(30000, self.cashier)
        month = self.day()[:8] + "01"
        saved = self.ok(self.owner, "put", "budgets", {"month": self.day(), "budgets": [{"category_id": self.repairs.id, "amount": 60000}, {"category_id": self.rent.id, "amount": 1000}]})
        row = next(r for r in saved["rows"] if r["id"] == self.repairs.id)
        self.assertEqual((saved["month"], row["budget"], row["used"], row["waiting"], row["left"]), (month, 60000, 50000, 30000, 10000))
        later = str(date.fromisoformat(month) + timedelta(days=40))
        self.assertEqual(next(r for r in self.ok(self.owner, "get", "budgets", {"month": later})["rows"] if r["id"] == self.repairs.id)["before"], 60000)
        cleared = self.ok(self.owner, "put", "budgets", {"month": month, "budgets": [{"category_id": self.rent.id, "amount": None}]})
        self.assertIsNone(next(r for r in cleared["rows"] if r["id"] == self.rent.id)["budget"])
        self.no("not_allowed", self.manager, "get", "budgets")


class BankTests(BooksCase):
    def load(self, text, save=True):
        response = self.owner.post(f"/api/bank/file?save={str(save).lower()}", text.encode(), content_type="application/octet-stream")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_a_statement_is_matched_with_expenses(self):
        today = date.fromisoformat(self.day())
        said = lambda back: (today - timedelta(days=back)).strftime("%d/%m/%Y")  # noqa: E731
        one, twin, other = self.spend(50000), self.spend(70000), self.spend(70000, category=self.rent)
        self.spend(12300, paid_from="bank", day=str(today - timedelta(days=9)))
        text = (
            "Date,Narration,Withdrawal,Deposit\n"
            f"{said(2)},TAP REPAIR,500.00,\n{said(1)},SHOP,700.00,\n{said(1)},SHOP,700.00,\n{said(0)},Atom machine,123.00,\n{said(0)},CARD SALES,,\"1,000.00\"\nsoon,WHAT,1,\n"
        )
        seen = self.load(text, save=False)
        self.assertEqual((seen["new"], seen["problem_count"], BankLine.objects.count()), (5, 1, 0))
        self.assertEqual(self.load(text)["matched"], 1)  # only the clear one: two lines of 700 fit two expenses
        self.assertEqual((self.load(text)["new"], BankLine.objects.count()), (0, 5))  # the same file again
        shop = [line for line in self.ok(self.owner, "get", "bank")["lines"] if line["text"] == "SHOP"]
        self.assertEqual({s["id"] for s in shop[0]["suggestions"]}, {twin["id"], other["id"]})
        path = f"bank/{shop[0]['id']}/match"
        self.no("not_found", self.owner, "post", path, {"kind": "expense", "id": one["id"]})  # it has its line already
        self.assertEqual(self.ok(self.owner, "post", path, {"kind": "expense", "id": twin["id"]})["match"]["id"], twin["id"])
        self.no("not_found", self.owner, "post", f"bank/{shop[1]['id']}/match", {"kind": "expense", "id": twin["id"]})
        self.no("on_statement", self.manager, "post", f"expenses/{twin['id']}/void", {"reason": "Wrong"})
        self.no("line_taken", self.owner, "post", f"bank/{shop[0]['id']}/set-aside", {"aside": True})
        self.ok(self.owner, "post", path, {"kind": ""})
        atm = next(line for line in self.ok(self.owner, "get", "bank")["lines"] if line["text"] == "Atom machine")
        self.assertEqual(atm["suggestions"], [])  # nine days apart is too far
        self.ok(self.owner, "post", f"bank/{atm['id']}/set-aside", {"aside": True})
        self.assertEqual(self.ok(self.owner, "get", "bank")["open"], 2)
        self.assertEqual(len(self.ok(self.owner, "get", "bank", {"which": "in"})["lines"]), 1)
        self.no("not_allowed", self.manager, "get", "bank")

    def test_a_long_statement_asks_the_database_no_more_than_a_short_one(self):
        day = date.fromisoformat(self.day()).strftime("%d/%m/%Y")
        self.spend(50000)
        asked = []
        for many in (1, 40):
            text = "Date,Narration,Withdrawal\n" + "".join(f"{day},SHOP {many}-{i},{i + 1}.00\n" for i in range(many))
            with CaptureQueriesContext(connection) as found:
                self.load(text)
                self.ok(self.owner, "get", "bank")
            asked.append(len(found))
        self.assertLessEqual(asked[1], asked[0])

    def test_forms_of_days_and_amounts(self):
        from books.bank import read_amount, read_day

        for text in ("2026-03-05", "05/03/2026", "05-Mar-2026", "05/03/26", "5 Mar 2026", "05/03/2026 14:22"):
            self.assertEqual(read_day(text), date(2026, 3, 5), text)
        self.assertIsNone(read_day("31/02/2026"))
        found = {"1,23,456.50": 12345650, "-500": -50000, "(500.5)": -50050, "500 Dr": -50000, "₹ 20.00 Cr.": 2000, "12.345": None, "free": None, "": None}
        self.assertEqual({text: read_amount(text) for text in found}, found)


class BoxRaceTests(RaceCase):
    def test_two_people_cannot_take_the_same_money(self):
        category = Category.objects.create(name="Tea")
        BoxEntry.objects.create(kind="put_in", amount=10000, day=Restaurant.current().day_of(), by=self.helper.staff[Role.MANAGER])
        h = self.helper

        def take():
            body = {"key": str(uuid.uuid4()), "day": h.day(), "category_id": category.id, "amount": 10000, "paid_from": "box", "note": "Tea for all"}
            return h.call(h.manager, "post", "expenses", body)

        self.assertEqual(self.together(take, take), [200, 409])

    def test_a_count_and_money_put_in_at_the_same_moment(self):
        """What a count says is the sum of everything before it, whoever was first."""
        h = self.helper
        put = lambda: h.call(h.cashier, "post", "petty-cash/put-in", {"key": str(uuid.uuid4()), "amount": 5000, "note": "From the bank"})
        count = lambda: h.call(h.manager, "post", "petty-cash/count", {"key": str(uuid.uuid4()), "counted": 7000, "note": "Counted twice"})
        for _ in range(6):
            self.assertEqual(self.together(put, count, put), [200] * 3)
        rows = list(BoxEntry.objects.order_by("id"))
        for i, row in enumerate(rows):
            if row.kind == "count":
                self.assertEqual(sum(one.amount for one in rows[: i + 1]), row.counted)
