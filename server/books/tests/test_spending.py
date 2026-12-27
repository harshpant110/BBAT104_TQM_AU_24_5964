"""Expenses, the petty cash box, budgets, and what is left at the end."""

import io
import uuid
from datetime import date, timedelta

from django.db import DatabaseError, connection, transaction
from django.test.utils import CaptureQueriesContext
from openpyxl import load_workbook

from books.models import BankLine, BoxEntry, Category, Expense
from money.models import CashMove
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
            "key": str(uuid.uuid4()), "day": self.day(), "category": (category or self.repairs).name, "amount": amount, "paid_from": paid_from,
            "note": "Fixed the tap", **more,
        }  # fmt: skip

    def spend(self, amount=50000, client=None, **more):
        return self.ok(client or self.manager, "post", "expenses", self.body(amount, **more))

    def spent(self):
        return sum(e["amount"] for e in self.ok(self.owner, "get", "expenses")["expenses"] if e["status"] == "approved")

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
        for client in (self.manager, self.owner):
            self.assertEqual([e["id"] for e in self.ok(client, "get", "expenses")["waiting"]], [mine["id"]])
        self.assertEqual(self.spend(70000)["status"], "approved")
        self.assertEqual(self.spent(), 70000)
        self.decide(mine, True)
        self.assertEqual(self.spent(), 120000)
        self.no("already_decided", self.manager, "post", f"approvals/{mine['approval_id']}/decide", {"approve": True})
        self.assertEqual(len(self.ok(self.cashier, "get", "expenses")["expenses"]), 1)  # their own only
        self.assertEqual(self.ok(self.manager, "get", "expenses")["waiting"], [])
        self.no("not_allowed", self.waiter, "get", "expenses")
        self.assertEqual(self.spend(client=self.owner)["status"], "approved")

    def test_a_no_needs_a_reason_that_the_sender_reads(self):
        mine = self.spend(client=self.cashier)
        self.no("no_reason", self.manager, "post", f"approvals/{mine['approval_id']}/decide", {"approve": False})
        self.decide(mine, False, "No receipt")
        seen = self.ok(self.cashier, "get", "expenses")["expenses"][0]
        self.assertEqual((seen["status"], seen["answer"], self.spent()), ("rejected", "No receipt", 0))

    def test_limits_of_the_manager_and_the_owner(self):
        rules = self.ok(self.owner, "get", "money-rules")["rules"]
        self.ok(self.owner, "put", "money-rules", {**rules, "expense_limit": 60000, "owner_approves_expense": 100000})
        self.assertEqual(self.spend(40000, self.cashier)["status"], "approved")
        self.assertEqual(self.spend(30000, self.cashier)["status"], "waiting")  # 700 on one day is above 600
        big = self.spend(100001)
        self.assertEqual(big["status"], "waiting")
        self.no("own_request", self.manager, "post", f"approvals/{big['approval_id']}/decide", {"approve": True})
        later = self.spend(100002)
        self.assertNotIn(later["id"], [e["id"] for e in self.ok(self.manager, "get", "expenses")["waiting"]])
        self.decide(big, True, client=self.owner)

    def test_from_the_till(self):
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 60000})
        self.no("not_enough_cash", self.cashier, "post", "expenses", self.body(60001, "till"))
        tomorrow = str(date.fromisoformat(self.day()) + timedelta(days=1))
        self.no("wrong_day", self.cashier, "post", "expenses", self.body(paid_from="till", day=tomorrow))
        self.assertIsNone(Expense.objects.get(id=self.spend(100, paid_from="till")["id"]).cash_move)  # a Manager without a till of their own
        pin = self.pin(self.manager)
        by_pin = {"approver_id": self.staff[Role.MANAGER].id, "pin": pin}
        self.assertEqual(self.spend(10000, self.cashier, paid_from="till", **by_pin)["status"], "approved")
        waits = self.spend(20000, self.cashier, paid_from="till")
        self.no("request_waiting", self.cashier, "post", "till/count", {"counted": 0})
        self.decide(waits, True)
        self.assertEqual(self.ok(self.cashier, "get", "till")["shift"]["expected_cash"], 30000)
        self.ok(self.manager, "post", f"expenses/{waits['id']}/void", {"reason": "Typed twice"})
        self.assertEqual(self.ok(self.cashier, "get", "till")["shift"]["expected_cash"], 50000)
        self.assertEqual((self.spent(), CashMove.objects.count()), (10100, 3))
        self.ok(self.cashier, "post", "till/count", {"counted": 50000})
        first = Expense.objects.get(amount=10000)
        self.no("till_counted", self.manager, "post", f"expenses/{first.id}/void", {"reason": "Typed twice"})

    def test_voided_but_never_deleted(self):
        expense, waiting = self.spend(), self.spend(1000, self.cashier)
        self.no("check_fields", self.manager, "post", f"expenses/{expense['id']}/void", {"reason": "no"})
        self.no("not_allowed", self.cashier, "post", f"expenses/{expense['id']}/void", {"reason": "Not ours"})
        for one in (expense, waiting):
            self.assertEqual(self.ok(self.manager, "post", f"expenses/{one['id']}/void", {"reason": "Not ours"})["status"], "void")
            self.no("wrong_state", self.manager, "post", f"expenses/{one['id']}/void", {"reason": "Not ours"})
        self.no("already_decided", self.manager, "post", f"approvals/{waiting['approval_id']}/decide", {"approve": True})
        self.assertEqual(self.spent(), 0)
        for change in (lambda: Expense.objects.all().delete(), lambda: Expense.objects.update(amount=1)):
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()
        self.assertEqual(AuditEntry.objects.filter(action="expense_written").count(), 2)

    def test_a_category_comes_to_be_by_writing_it_down(self):
        one = self.ok(self.manager, "post", "expenses", {**self.body(note=""), "category": "Flowers"})
        two = self.ok(self.manager, "post", "expenses", {**self.body(), "category": " flowers "})
        self.assertEqual((one["category"], two["category_id"]), ("Flowers", one["category_id"]))
        self.no("check_fields", self.manager, "post", "expenses", {**self.body(), "category": " "})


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
        body = {"key": str(uuid.uuid4()), "counted": 99000, "note": "Lost coins"}
        self.ok(self.cashier, "post", "petty-cash/count", body)
        box = self.ok(self.cashier, "post", "petty-cash/count", body)  # a second tap
        self.assertEqual((box["amount"], box["entries"][0]["amount"], box["entries"][0]["counted"]), (99000, -1000, 99000))
        self.assertEqual([e["kind"] for e in box["entries"]], ["count", "back", "expense", "back", "expense", "put_in"])
        self.assertEqual([box["entries"][4]["expense"][k] for k in ("payee", "receipt", "status")], ["Plumber", "A-17", "rejected"])
        refused = self.spend(1000, self.cashier, paid_from="box")
        self.decide(refused, False, "No receipt")
        self.ok(self.manager, "post", f"expenses/{refused['id']}/void", {"reason": "Not ours"})
        self.assertEqual(self.ok(self.owner, "get", "petty-cash")["amount"], 99000)  # it was put back once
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
        bill = self.day_of_trade()
        self.issue(self.draft(table=self.t1))  # not paid yet
        found = self.ok(self.owner, "get", "profit")
        self.assertEqual([found[k] for k in ("orders", "collected", "tax", "refunds", "net_sales", "wages", "profit")], [1, 42000, 2000, 0, 40000, 0, -30000])
        self.assertEqual([(e["name"], e["amount"]) for e in found["expenses"]], [("Rent", 20000), ("Repairs", 50000)])
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(21000))
        found = self.ok(self.owner, "get", "profit")
        self.assertEqual([found[k] for k in ("collected", "tax", "refunds", "net_sales")], [42000, 1000, 21000, 20000])
        self.assertEqual(self.ok(self.owner, "get", "gst"), [{"rate": "5", "taxable": 20000, "tax": 1000}])
        self.assertEqual(self.ok(self.owner, "get", "branches"), {"name": "Main Branch", "orders": 1, "sales": 43000, "open": 1, "low": 0, "stock": 86000})
        for path in ("profit", "gst", "branches"):
            self.no("not_allowed", self.manager, "get", path)  # Managers see expenses, not the profit

    def test_bills_from_before_the_gst_number_have_no_rate(self):
        Restaurant.objects.update(gst_status="none")
        self.pay(self.issue(self.draft((self.dal, 2))))
        self.assertEqual(self.ok(self.owner, "get", "gst"), [{"rate": "0", "taxable": 40000, "tax": 0}])

    def test_balance(self):
        bill = self.day_of_trade()
        self.ok(
            self.manager,
            "post",
            f"stock/invoices/{self.delivered['invoice_id']}/pay",
            {"key": str(uuid.uuid4()), "amount": 5000, "way": "bank", "day": self.day()},
        )
        self.issue(self.draft(table=self.t1))  # 210 not paid yet
        found = self.ok(self.owner, "get", "balance")
        self.assertEqual(found["has"], {"money": 42000 - 70000 - 5000, "stock": 10 * 10000 - 10000 - 4000})
        self.assertEqual(found["owes"], {"suppliers": 100000, "gifts": 0, "deposits": 0})
        before = self.ok(self.owner, "get", "balance", {"day": str(date.fromisoformat(self.day()) - timedelta(days=1))})
        self.assertEqual({*before["has"].values(), *before["owes"].values()}, {0})
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(21000))
        self.assertEqual(self.ok(self.owner, "get", "balance")["has"]["money"], 42000 - 70000 - 5000 - 21000)

    def test_the_journal_balances(self):
        bill = self.day_of_trade()
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(10001))
        goods = self.delivered
        self.ok(
            self.manager,
            "post",
            f"stock/deliveries/{goods['id']}/send-back",
            {"key": str(uuid.uuid4()), "reason": "Wet bags", "lines": [{"line_id": goods["lines"][0]["id"], "amount": "1"}]},
        )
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
        self.spend(30000, self.cashier)  # waits
        self.spend(700, category=self.rent)
        setting = lambda name, amount: self.ok(self.owner, "put", "budgets", {"month": self.day(), "category": name, "amount": amount})  # noqa: E731
        setting("repairs", 10000)
        found = setting("Repairs", 60000)
        self.assertEqual(
            ([(r["name"], r["budget"], r["used"]) for r in found["rows"]], found["others"]), ([("Repairs", 60000, 50000)], [{"name": "Rent", "used": 700}])
        )
        later = str(date.fromisoformat(self.day()[:8] + "01") + timedelta(days=40))
        self.assertEqual(self.ok(self.owner, "get", "budgets", {"month": later}), {"rows": [], "others": []})
        self.assertEqual(self.ok(self.owner, "delete", f"budgets/{found['rows'][0]['id']}")["rows"], [])
        self.no("not_allowed", self.manager, "get", "budgets")


class BankTests(BooksCase):
    def load(self, text):
        response = self.owner.post("/api/bank/file", text.encode(), content_type="application/octet-stream")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def line(self, text):
        return next(line for line in self.ok(self.owner, "get", "bank")["lines"] if line["text"] == text)

    def test_a_statement_is_matched_with_expenses(self):
        today = date.fromisoformat(self.day())
        back = lambda days: today - timedelta(days=days)  # noqa: E731
        one, near, far = self.spend(50000), self.spend(70000, day=str(back(1))), self.spend(70000, category=self.rent, day=str(back(4)))
        old = self.spend(12300, day=str(back(9)))
        self.spend(12300, paid_from="till")
        text = "Date,Narration,Withdrawal,Deposit\n" + "".join(
            f"{back(days):%d/%m/%Y},{what},{out},{into}\n"
            for days, what, out, into in [(2, "TAP REPAIR", "500.00", ""), (1, "SHOP", "700.00", ""), (0, "Atom machine", "123.00", ""), (0, "CARD SALES", "", '"1,000.00"')]
        ) + "soon,WHAT,1,\n"  # fmt: skip
        found = self.load(text)
        self.assertEqual((found["new"], found["problem_count"], found["matched"]), (4, 1, 2))
        self.assertEqual((self.load(text)["new"], BankLine.objects.count()), (0, 4))  # the same file again
        sheet = self.ok(self.owner, "get", "bank")
        self.assertEqual([sheet[k] for k in ("matched", "unmatched", "money_in", "money_out")], [2, 2, 100000, 132300])
        self.assertEqual((self.line("SHOP")["match"]["id"], self.line("TAP REPAIR")["match"]["id"]), (near["id"], one["id"]))  # the nearest one
        self.no("on_statement", self.manager, "post", f"expenses/{near['id']}/void", {"reason": "Wrong"})

        atm, shop = self.line("Atom machine"), self.line("SHOP")
        self.assertEqual([c["id"] for c in self.ok(self.owner, "get", f"bank/{atm['id']}/costs")], [far["id"], old["id"]])  # any amount, fifteen days apart
        self.assertEqual(self.ok(self.owner, "get", f"bank/{self.line('CARD SALES')['id']}/costs"), [])
        self.no("not_found", self.owner, "post", f"bank/{atm['id']}/match", {"kind": "expense", "id": near["id"]})  # it has its line already
        self.no("line_taken", self.owner, "post", f"bank/{shop['id']}/match", {"kind": "expense", "id": old["id"]})
        self.assertEqual(self.ok(self.owner, "post", f"bank/{atm['id']}/match", {"kind": "expense", "id": old["id"]})["status"], "matched")
        self.no("line_taken", self.owner, "post", f"bank/{shop['id']}/set-aside", {"aside": True})
        self.assertEqual(self.ok(self.owner, "post", f"bank/{shop['id']}/set-aside", {"aside": False})["status"], "unmatched")
        self.assertEqual(self.ok(self.owner, "post", f"bank/{shop['id']}/set-aside", {"aside": True})["status"], "ignored")
        self.assertEqual(self.ok(self.owner, "post", "bank/match")["matched"], 0)  # ignored lines stay
        self.ok(self.owner, "post", f"bank/{shop['id']}/set-aside", {"aside": False})
        self.assertEqual(self.ok(self.owner, "post", "bank/match")["matched"], 1)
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
            body = {"key": str(uuid.uuid4()), "day": h.day(), "category": category.name, "amount": 10000, "paid_from": "box", "note": "Tea for all"}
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
