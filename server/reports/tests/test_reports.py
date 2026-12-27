"""Every report, its files and emails, the first page, and what the Owner is told about."""

import io
import uuid
from datetime import date, timedelta
from decimal import Decimal
from unittest import mock

from django.core import mail as outbox
from django.test import override_settings
from django.utils import timezone
from openpyxl import load_workbook

from money.models import Bill
from people.models import AuditEntry, RoleGrant, Staff
from people.permissions import Role
from reports.catalog import REPORTS, may_see
from reports.mail import last_period, send_due_reports
from reports.models import ReportMail
from reports.sections import SECTIONS
from reports.watch import risen
from restaurant.models import Restaurant
from service.models import Category, Table
from stock.tests.base import StockTestCase


class ReportCase(StockTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.t4 = Table.objects.create(name="4", seats=2)

    def view(self, code, client=None, **dates):
        return self.ok(client or self.owner, "get", f"reports/view/{code}", dates or None)

    def a_day(self):
        """Two paid bills with a discount and a refund, one open bill, one cancelled, waste, an expense and a counted till."""
        self.recipe(self.dal, (self.rice, "0.2"))
        self.goods((self.rice, 25, 5000))
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 100000})
        first = self.draft((self.dal, 2), (self.roti, 1))
        self.ok(self.cashier, "post", f"bills/{first['id']}/discounts", {"percent": 10, "reason": "Birthday"})
        first = self.pay(self.issue(self.ok(self.cashier, "get", f"bills/{first['id']}")), method="cash")
        self.kitchen("ready")
        second = self.paid((self.dal, 1), table=self.t1)
        self.ok(self.manager, "post", f"bills/{second['id']}/refunds", self.refund_body(10500))
        self.issue(self.draft((self.roti, 2), table=self.t4))
        self.entry("waste", [(self.rice, "0.5")], why="spoiled")
        return first, second


class CatalogTests(ReportCase):
    def reader(self, code):
        """The Owner, or the Manager for the one report about who the guests are."""
        RoleGrant.objects.get_or_create(role=Role.MANAGER, permission="export_reports")
        return self.owner if may_see(self.staff[Role.OWNER], REPORTS[code]) else self.manager

    def test_every_report_opens_and_every_file_can_be_made(self):
        self.a_day()
        self.no("no_count", self.owner, "get", "reports/view/counts")
        for code in set(REPORTS) - {"counts"}:
            shown = self.view(code, self.reader(code))
            self.assertTrue(all(len(row) == len(shown["head"]) for row in shown["rows"]), code)
            self.assertIn(len(shown["foot"] or shown["head"]), [len(shown["head"])], code)
            self.assertIn(len(shown["opens"] or shown["rows"]), [len(shown["rows"])], code)
            for kind, start in (("xlsx", b"PK"), ("csv", b"\xef\xbb\xbf"), ("pdf", b"%PDF")):
                response = self.reader(code).get(f"/api/reports/files/{code}.{kind}")
                self.assertEqual((response.status_code, response.content[: len(start)]), (200, start), f"{code}.{kind}")
        self.assertEqual(AuditEntry.objects.filter(action="report_taken").count(), 3 * (len(REPORTS) - 1))
        self.assertEqual(self.owner.get("/api/reports/files/days.exe").status_code, 422)

    def test_a_restaurant_without_any_sales(self):
        for code in set(REPORTS) - {"counts"}:
            self.view(code, self.reader(code), since="2026-01-01", until="2026-02-28")
            self.assertEqual(self.reader(code).get(f"/api/reports/files/{code}.pdf?since=2026-01-01&until=2026-02-28").status_code, 200, code)
        for section in SECTIONS:
            self.ok(self.owner, "get", f"reports/summary/{section}", {"since": "2026-01-01", "until": "2026-02-28"})

    def test_the_figures_agree_with_each_other(self):
        """Paid: 409 (430 less 10 %, with GST) and 210, of which 105 went back. Unpaid: 63."""
        first, second = self.a_day()
        sale = first["figures"]["total"] + second["figures"]["total"]
        tax = sum(bill.tax for bill in Bill.objects.filter(order__is_paid=True))
        foot = lambda code: self.view(code)["foot"]  # noqa: E731
        self.assertEqual(foot("days")[1:5], [2, sale, tax, 4300])
        self.assertEqual((foot("bills")[2], foot("bills")[7:12]), ("2 bills", [4300, tax, 0, sale, 10500]))
        self.assertEqual((foot("payments")[1:], foot("kinds")[1:6]), ([2, sale], [3, 2, 0, 1, sale]))
        self.assertEqual(foot("discounts")[2], 4300)
        self.assertEqual((foot("refunds")[2], foot("unpaid")[5:]), (10500, [6300, 0, 6300]))
        register, rates = foot("invoices"), foot("gst")
        self.assertEqual((register[10:12], register[6:10]), ([sale - 10500, 10500], rates[3:7]))
        self.assertEqual([sum(row[i] for row in self.view("codes")["rows"]) for i in range(3, 9)], rates[3:])
        self.assertEqual(sum(row[3] for row in self.view("hours")["rows"]), sale)
        self.assertEqual(sum(row[2] for row in self.view("categories")["rows"]), sum(row[2] for row in self.view("dishes")["rows"]))
        cards = {card["name"]: card["value"] for card in self.ok(self.owner, "get", "reports/summary/overview")["cards"]}
        self.assertEqual(cards["Total revenue"], sale - 10500)
        self.assertEqual(self.ok(self.owner, "get", "workspace")["sales"]["revenue"]["today"], sale - 10500)

    def test_gst_shared_over_codes_ends_in_the_same_sum(self):
        type(self.dal).objects.filter(pk=self.dal.pk).update(hsn="21069099", price=10001)
        type(self.roti).objects.filter(pk=self.roti.pk).update(price=3333)
        for table in (self.t1, self.t4, self.t3):
            self.paid((self.dal, 1), (self.roti, 1), table=table)
        rates, codes = self.view("gst"), self.view("codes")["rows"]
        self.assertEqual({row[0] for row in codes}, {"21069099", "996331"})
        self.assertEqual(rates["foot"][3:], [sum(row[i] for row in codes) for i in range(3, len(rates["head"]))])

    def test_dishes_that_hardly_sell(self):
        self.a_day()
        self.assertEqual(self.view("popular")["rows"][0][:2], ["Dal", 3])
        self.assertEqual(self.view("slow")["rows"][0], ["Lassi", 0, 0])
        self.assertEqual([row[0] for row in self.view("dishes")["rows"]], ["Dal", "Roti"])  # the unpaid bill does not count

    def test_the_day_a_bill_was_paid_decides(self):
        bill = self.issue(self.draft())
        today = Restaurant.current().day_of()
        with mock.patch.object(Restaurant, "day_of", lambda self, moment=None: today + timedelta(days=1)):
            self.ok(self.cashier, "post", "till/open", {"opening_cash": 0})
            self.pay(bill)
            self.assertEqual(self.view("days", since=str(today), until=str(today))["rows"], [])
            self.assertEqual([row[0] for row in self.view("days")["rows"]], [str(today + timedelta(days=1))])

    def test_use_against_the_recipes_and_between_two_counts(self):
        today = Restaurant.current().day_of()
        self.a_day()  # 25 in, 0.6 sold by recipe, 0.5 thrown away: 23.9 left
        self.entry("count", [(self.rice, "23.9")], happened_at=(timezone.now() - timedelta(days=1)).isoformat())
        self.paid((self.dal, 5), table=Table.objects.create(name="5", seats=6))  # another 1 kg
        self.entry("count", [(self.rice, "22.4")])  # 0.5 is missing
        found = {row[0]: row for row in self.view("recipes")["rows"]}["Rice"]
        self.assertEqual([Decimal(found[i]) for i in (2, 3, 4)], [Decimal("1.6"), Decimal("1.6"), Decimal(0)])
        twice = {row[0]: row for row in self.view("counts", since=str(today - timedelta(days=1)), until=str(today))["rows"]}["Rice"]
        self.assertEqual([Decimal(n) for n in twice[2:12]], [Decimal(n) for n in ("23.9", "0", "0", "22.4", "1.5", "1", "1", "0", "-0.5", "0.5")])

    def test_who_sold(self):
        self.a_day()
        rows = self.view("sellers")["rows"]
        self.assertEqual(sum(row[1] for row in rows), 2)
        self.assertEqual(sum(row[2] for row in rows), self.view("days")["foot"][2])

    def test_a_voided_bill_is_listed(self):
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 0})
        bill = self.paid((self.dal, 1))
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(21000))
        self.ok(self.manager, "post", f"bills/{bill['id']}/cancel", {"reason": "Wrong table"})
        self.assertEqual([row[2:7] for row in self.view("voided")["rows"]], [["paid, refunded", 21000, 21000, 21000, "Wrong table"]])
        self.assertEqual(self.view("bills")["rows"][0][-1], "Voided: Wrong table")

    def test_a_line_opens_its_order_for_someone_who_only_reads(self):
        first, second = self.a_day()
        shown = self.view("bills")
        found = [self.ok(self.owner, "get", f"reports/orders/{order}") for order in shown["opens"]]
        self.assertEqual({one["number"] for one in found}, {first["number"], second["number"]})
        self.assertEqual(sorted(one["total"] for one in found), sorted(row[10] for row in shown["rows"]))
        self.assertEqual(sum(refund["amount"] for one in found for refund in one["refunds"]), 10500)
        unpaid = self.ok(self.owner, "get", f"reports/orders/{self.view('unpaid')['opens'][0]}")
        self.assertEqual((unpaid["status"], unpaid["payments"], unpaid["total"]), ("open", [], 6300))
        self.no("not_allowed", self.waiter, "get", f"reports/orders/{shown['opens'][0]}")

    def test_who_sees_what(self):
        codes = lambda client: {r["code"] for r in self.ok(client, "get", "reports")["reports"]}  # noqa: E731
        self.assertEqual(codes(self.owner) - codes(self.manager), {"margins", "invoices", "codes"})
        self.assertEqual(codes(self.manager) - codes(self.owner), {"customers", "returning"})
        self.no("not_found", self.manager, "get", "reports/view/margins")
        self.no("not_found", self.owner, "get", "reports/view/customers")
        self.no("not_found", self.owner, "get", "reports/view/nothing")
        self.no("not_allowed", self.cashier, "get", "reports/view/days")
        self.no("not_allowed", self.cashier, "get", "reports/summary/overview")
        self.no("not_allowed", self.manager, "get", "reports/files/days.csv")
        RoleGrant.objects.create(role=Role.MANAGER, permission="export_reports")
        self.assertEqual(self.manager.get("/api/reports/files/days.csv").status_code, 200)
        self.no("not_found", self.manager, "get", "reports/files/margins.csv")

    def test_files_hold_numbers_and_harmless_text(self):
        Category.objects.update(name="=1+1")
        self.a_day()
        book = load_workbook(io.BytesIO(self.owner.get("/api/reports/files/categories.xlsx").content))
        self.assertEqual([cell.value for cell in book.active[2]], ["'=1+1", 4, 630])

    def test_a_long_list_is_cut_on_the_screen_only(self):
        with mock.patch("reports.tables.ON_SCREEN", 1), mock.patch("reports.tables.IN_PDF", 1):
            self.a_day()
            shown = self.view("bills")
            self.assertEqual((len(shown["rows"]), shown["count"]), (1, 2))
            self.no("too_long", self.owner, "get", "reports/files/bills.pdf")

    def test_a_list_that_is_too_long_is_refused_and_never_cut(self):
        self.a_day()
        with mock.patch("restaurant.sheets.MOST_ROWS", 1):
            for code in ("bills", "invoices", "moves"):
                self.no("too_long", self.owner, "get", f"reports/view/{code}")
            self.no("too_long", self.owner, "get", "audit/file.csv")
            self.no("too_long", self.manager, "get", "stock/files/moves.csv")


@override_settings(EMAIL_HOST="mail.test", EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class MailTests(ReportCase):
    def setUp(self):
        super().setUp()
        self.enterContext(mock.patch("reports.mail.EARLIEST", 0))

    def test_nothing_goes_out_before_six(self):
        with self.on(date(2026, 12, 23)):
            self.set_up()
        with self.on(date(2026, 12, 24)), mock.patch("reports.mail.EARLIEST", 24):
            self.assertEqual(send_due_reports(), 0)
        with self.on(date(2026, 12, 24)):
            self.assertEqual(send_due_reports(), 1)

    def body(self, **more):
        return {"report": "days", "every": "day", "kind": "xlsx", "addresses": ["books@example.com", "asha@example.com"], **more}

    def set_up(self, **more):
        return self.ok(self.owner, "post", "report-mails", self.body(**more))

    def on(self, day):
        return mock.patch.object(Restaurant, "day_of", lambda self, moment=None: day)

    def test_periods(self):
        wednesday = date(2026, 12, 23)
        self.assertEqual(last_period("day", wednesday), (date(2026, 12, 22),) * 2)
        self.assertEqual(last_period("week", wednesday), (date(2026, 12, 14), date(2026, 12, 20)))
        self.assertEqual(last_period("week", date(2026, 12, 21)), (date(2026, 12, 14), date(2026, 12, 20)))
        self.assertEqual(last_period("month", date(2027, 1, 1)), (date(2026, 12, 1), date(2026, 12, 31)))

    def test_each_period_goes_out_once(self):
        with self.on(date(2026, 12, 23)):
            self.set_up()
            self.set_up(every="week", kind="pdf")
            self.assertEqual(send_due_reports(), 0)  # nothing old
        with self.on(date(2026, 12, 24)):
            self.assertEqual((send_due_reports(), send_due_reports()), (1, 0))
        sent = outbox.outbox[0]
        self.assertEqual((sent.to, sent.attachments[0][0]), (["books@example.com", "asha@example.com"], "days-2026-12-23.xlsx"))
        ReportMail.objects.update(tried_at=None)
        with self.on(date(2026, 12, 28)):  # days without power: only the newest
            self.assertEqual(send_due_reports(), 2)
        self.assertEqual({m.attachments[0][0] for m in outbox.outbox[1:]}, {"days-2026-12-27.xlsx", "days-2026-12-21-to-2026-12-27.pdf"})

    def test_a_mail_server_that_refuses_is_tried_again(self):
        with self.on(date(2026, 12, 23)):
            self.set_up()
        with self.on(date(2026, 12, 24)):
            with mock.patch("reports.mail.send", side_effect=OSError("down")), self.assertLogs("reports.mail", "ERROR"):
                send_due_reports()
            self.assertIn("again", self.ok(self.owner, "get", "report-mails")["mails"][0]["problem"])
            self.assertEqual(send_due_reports(), 0)  # not every minute
            ReportMail.objects.update(tried_at=None)
            self.assertEqual((send_due_reports(), len(outbox.outbox)), (1, 1))
        self.assertEqual(ReportMail.objects.get().problem, "")

    def test_it_stops_when_its_maker_may_not_see_it_any_more(self):
        RoleGrant.objects.create(role=Role.MANAGER, permission="export_reports")
        with self.on(date(2026, 12, 23)):
            self.ok(self.manager, "post", "report-mails", self.body())
        Staff.objects.filter(role=Role.MANAGER).update(is_active=False)
        with self.on(date(2026, 12, 24)):
            send_due_reports()
        self.assertEqual((len(outbox.outbox), ReportMail.objects.get().is_on), (0, False))

    def test_change_send_now_and_remove(self):
        mail = self.set_up()
        path = f"report-mails/{mail['id']}"
        self.ok(self.owner, "post", f"{path}/send")
        self.assertEqual(len(outbox.outbox), 1)
        self.ok(self.owner, "put", path, self.body(is_on=False))
        with self.on(Restaurant.current().day_of() + timedelta(days=1)):
            self.assertEqual(send_due_reports(), 0)
        self.no("not_allowed", self.manager, "get", "report-mails")
        RoleGrant.objects.create(role=Role.MANAGER, permission="export_reports")
        self.ok(self.owner, "put", path, self.body(report="margins"))
        self.assertEqual(self.ok(self.manager, "get", "report-mails")["mails"], [])
        self.no("not_found", self.manager, "post", f"{path}/send")
        self.no("not_found", self.manager, "delete", path)
        self.ok(self.owner, "delete", path)
        self.assertFalse(ReportMail.objects.exists())
        for wrong in (
            {"addresses": []},
            {"addresses": ["nobody"]},
            {"addresses": [""]},
            {"addresses": [f"a{i}@example.com" for i in range(11)]},
            {"every": "hour"},
        ):
            self.assertEqual(self.call(self.owner, "post", "report-mails", self.body(**wrong)).status_code, 422, wrong)
        self.no("not_found", self.owner, "post", "report-mails", self.body(report="nothing"))

    @override_settings(EMAIL_HOST="")
    def test_without_a_mail_server(self):
        mail = self.set_up()
        self.no("no_mail_server", self.owner, "post", f"report-mails/{mail['id']}/send")
        self.assertEqual((send_due_reports(), self.ok(self.owner, "get", "report-mails")["has_server"]), (0, False))


class HomeTests(ReportCase):
    def test_everybody_arranges_their_own_dashboard(self):
        first = self.ok(self.manager, "get", "home")
        self.assertIsNone(first["unusual"])
        mine = {"top": ["charts", "figures", "attention"], "cards": first["mine"]["cards"][::-1], "hidden": ["paid"], "days": 30}
        self.assertEqual(self.ok(self.manager, "put", "home", mine), mine)
        self.assertEqual(self.ok(self.manager, "get", "home")["mine"], mine)
        self.assertEqual(self.ok(self.owner, "get", "home")["mine"], first["mine"])
        Staff.objects.filter(role=Role.MANAGER).update(home={"cards": ["paid", "gone"], "hidden": ["gone"], "span": "week"})  # from another version
        kept = self.ok(self.manager, "get", "home")["mine"]
        self.assertEqual(kept, {**first["mine"], "cards": ["paid", "tables", "kitchen", "channels"]})
        self.assertEqual(self.call(self.manager, "put", "home", {**mine, "cards": ["nothing"]}).status_code, 422)
        self.no("not_allowed", self.waiter, "get", "home")

    def test_what_every_role_gets_for_its_workspace(self):
        self.a_day()
        for client, limits, sales in (
            (self.owner, True, True),
            (self.manager, True, True),
            (self.cashier, True, False),
            (self.waiter, False, False),
            (self.chef, False, False),
        ):
            desk = self.ok(client, "get", "workspace")
            self.assertEqual((bool(desk["limits"]), bool(desk["sales"])), (limits, sales))
        self.assertEqual(set(self.ok(self.cashier, "get", "till")["limits"]), {"discount_percent", "discount_amount", "refund", "cancel"})
        # Every state that a table can be set to by hand
        before = self.ok(self.manager, "get", "workspace")["sales"]["tables"]
        free = [table for table in self.ok(self.manager, "get", "tables")["tables"] if table["state"] == "free"]
        for state, name in (("blocked", "closed"), ("cleaning", "cleaning"), ("reserved", "reserved")):
            self.ok(self.manager, "post", f"tables/{free[0]['id']}/state", {"state": state})
            self.assertEqual(self.ok(self.manager, "get", "workspace")["sales"]["tables"], {**before, "free": before["free"] - 1, name: before[name] + 1})
        figures = self.ok(self.manager, "get", "workspace/trends?days=7")["days"]
        self.assertEqual((len(figures), figures[-1]["revenue"]), (7, self.ok(self.manager, "get", "workspace")["sales"]["revenue"]["today"]))


class WatchTests(ReportCase):
    def news(self):
        return self.ok(self.owner, "get", "home")["unusual"]

    def rules(self, **more):
        off = dict.fromkeys(("watch_discount_percent", "watch_cancels", "watch_till_difference", "watch_refund", "watch_expense_rise", "sales_target"))
        return self.ok(self.owner, "put", "watch-rules", {**off, **more})

    def test_discounts_refunds_and_the_till(self):
        self.a_day()
        self.rules()
        self.assertEqual(self.news(), [])
        self.rules(watch_discount_percent="10", watch_refund=10500, watch_till_difference=100, watch_cancels=5)
        self.ok(self.cashier, "post", "till/count", {"counted": 100000, "note": "Short"})
        found = self.news()
        self.assertEqual({row["kind"] for row in found}, {"Discount", "Refund", "Till"})
        keys = [row["key"] for row in found]
        self.assertTrue(set(keys) <= {alert["key"] for alert in self.ok(self.owner, "get", "alerts")["alerts"]})
        self.assertFalse(set(keys) & {alert["key"] for alert in self.ok(self.manager, "get", "alerts")["alerts"]})
        self.ok(self.owner, "post", "unusual/seen", {"keys": keys[:1]})
        self.assertEqual([row["key"] for row in self.news()], keys[1:])
        self.no("not_allowed", self.manager, "post", "unusual/seen", {"keys": keys})

    def test_one_person_who_cancels_often(self):
        self.rules(watch_cancels=2)
        for table in (self.t1, self.t3):
            order = self.send(self.open(client=self.manager, table=table), (self.dal, 1), client=self.manager)
            self.assertEqual(len(self.news()), 0)
            self.ok(self.manager, "post", f"orders/{order['id']}/cancel", {"reason": "Guests left"})
        self.assertIn("Manager Person cancelled 2", self.news()[0]["text"])

    def test_the_sales_target(self):
        self.rules(sales_target=50000)
        self.paid((self.dal, 2))
        self.assertEqual(self.news(), [])  # the day is not over, and nothing was sold yesterday
        today = Restaurant.current().day_of()
        with mock.patch.object(Restaurant, "day_of", lambda self, moment=None: today + timedelta(days=1)):
            self.assertIn("below the target", self.news()[0]["text"])
        self.paid((self.dal, 3), table=self.t1)
        self.assertIn("reached", self.news()[0]["text"])

    def test_expenses_that_rise(self):
        repairs = self.expenses(3, 100000)
        self.assertEqual(risen(repairs, 50), [])
        self.spend_on(repairs, 151000)
        self.assertEqual(len(risen(repairs, 50)), 1)
        self.assertEqual(risen(repairs, 60), [])

    def expenses(self, months, amount):
        day = date(2026, 12, 20)
        for n in range(1, months + 1):
            self.spend_on(day.replace(month=day.month - n), amount)
        return day

    def spend_on(self, day, amount):
        from books.models import Category as Kind
        from books.models import Expense

        manager = Staff.objects.get(role=Role.MANAGER)
        Expense.objects.create(
            key=uuid.uuid4(), day=day, category=Kind.objects.get(name="Repairs"), amount=amount, paid_from="bank", note="Oven", status="approved", by=manager
        )
