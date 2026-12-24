"""Every report, its files and emails, the first page, and what the Owner is told about."""

import io
import uuid
from datetime import date, timedelta
from decimal import Decimal
from unittest import mock

from django.core import mail as outbox
from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from openpyxl import load_workbook

from money.models import Bill
from money.reports import figures
from people.models import AuditEntry, RoleGrant, Staff
from people.permissions import Role
from reports.catalog import REPORTS, may_see
from reports.home import same_day, trends
from reports.mail import last_period, send_due_reports
from reports.models import ReportMail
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

    def table(self, code, title, **more):
        return next(t for t in self.view(code, **more)["tables"] if t["title"] == title)

    def figure(self, code, name, **more):
        return next(f["value"] for f in self.view(code, **more)["figures"] if f["name"] == name)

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
        for code in REPORTS:
            shown = self.view(code, self.reader(code))
            for table in shown["tables"]:
                self.assertTrue(all(len(row) == len(table["head"]) for row in table["rows"]), code)
                self.assertIn(len(table["foot"] or table["head"]), [len(table["head"])], code)
            for kind, start in (("xlsx", b"PK"), ("csv", b"\xef\xbb\xbf"), ("pdf", b"%PDF")):
                response = self.reader(code).get(f"/api/reports/files/{code}.{kind}")
                self.assertEqual((response.status_code, response.content[: len(start)]), (200, start), f"{code}.{kind}")
        self.assertEqual(AuditEntry.objects.filter(action="report_taken").count(), 3 * len(REPORTS))
        self.assertEqual(self.owner.get("/api/reports/files/days.exe").status_code, 422)

    def test_a_restaurant_without_any_sales(self):
        for code in REPORTS:
            self.view(code, self.reader(code), since="2026-01-01", until="2026-02-28")
            self.assertEqual(self.reader(code).get(f"/api/reports/files/{code}.pdf?since=2026-01-01&until=2026-02-28").status_code, 200, code)

    def test_the_figures_agree_with_each_other(self):
        self.a_day()
        today = Restaurant.current().day_of()
        real = figures(today, today)
        self.assertEqual(self.table("days", "Days")["foot"][2], real["revenue"])
        self.assertEqual(self.figure("categories", "Revenue"), real["revenue"])
        self.assertEqual(self.figure("ways", "Revenue"), real["revenue"])
        self.assertEqual(self.table("payments", "In total")["foot"][4], real["collected"])
        self.assertEqual(self.table("payments", "Each day, after money given back")["foot"][-1], real["collected"])
        self.assertEqual(self.table("bills", "Bills")["foot"][5:8], [real["sold"]["taxable"], real["gst"] + real["credit_notes"]["tax"], real["sold"]["total"]])
        self.assertEqual(self.figure("unpaid", "Still open"), real["outstanding"])
        self.assertEqual(self.figure("gst", "GST to report"), real["gst"])
        rates, codes, kinds = (self.table("gst", title)["foot"] for title in ("By rate", "By HSN or SAC code", "By kind of supply"))
        self.assertEqual((rates[1], rates[5], kinds[1]), (codes[3], codes[7], codes[3]))
        self.assertEqual(self.table("invoices", "Invoices")["foot"][10], real["sold"]["total"])

    def test_gst_shared_over_codes_ends_in_the_same_sum(self):
        type(self.dal).objects.filter(pk=self.dal.pk).update(hsn="21069099", price=10001)
        type(self.roti).objects.filter(pk=self.roti.pk).update(price=3333)
        for table in (self.t1, self.t4, self.t3):
            self.issue(self.draft((self.dal, 1), (self.roti, 1), table=table))
        rates, codes = self.table("gst", "By rate"), self.table("gst", "By HSN or SAC code")
        self.assertEqual({row[0] for row in codes["rows"]}, {"21069099", "996331"})
        self.assertEqual(rates["foot"][2:], codes["foot"][4:])

    def test_dishes_that_hardly_sell_and_busy_hours(self):
        self.a_day()
        self.assertEqual(self.table("dishes", "Sold most")["rows"][0][:2], ["Dal", 3])
        self.assertEqual(self.table("dishes", "Hardly sells")["rows"], [["Lassi", "Mains", 0, 9000]])
        hours = self.table("hours", "By hour")
        self.assertEqual((hours["foot"][1], hours["foot"][3]), (3, 43000 + 20000 + 6000))
        self.assertEqual(sum(row[2] for row in self.table("hours", "By day of the week")["rows"]), 3)

    def test_the_period_before(self):
        self.a_day()
        bill = Bill.objects.filter(status="issued").first()
        rows = {row[0]: row for row in self.table("summary", "The period in short")["rows"]}
        self.assertEqual((rows["Revenue"][1], rows["Revenue"][2], rows["Revenue"][3]), ({"kind": "money", "value": figures(bill.day, bill.day)["revenue"]}, {"kind": "money", "value": 0}, None))
        self.assertEqual(rows["Orders cancelled"][1]["value"], 0)

    def test_use_against_the_recipes_and_between_two_counts(self):
        self.a_day()  # 25 in, 0.6 sold by recipe, 0.5 thrown away: 23.9 left
        self.entry("count", [(self.rice, "23.9")])
        self.paid((self.dal, 5), table=Table.objects.create(name="5", seats=6))  # another 1 kg
        self.entry("count", [(self.rice, "22.4")])  # 0.5 is missing
        found = {row[0]: row for row in self.table("recipes", "In these days")["rows"]}["Rice"]
        self.assertEqual([Decimal(found[i]) for i in (2, 3, 4, 7)], [Decimal("1.6"), Decimal("2.1"), Decimal("0.5"), Decimal("0.5")])
        self.assertEqual(found[6], 2500)
        twice = self.table("recipes", "Between the last two counts")["rows"][0]
        self.assertEqual([Decimal(n) for n in twice[4:]], [Decimal(n) for n in ("23.9", "0", "1", "0", "22.9", "22.4", "-0.5")])

    def test_waiters_and_cashiers(self):
        first, second = self.a_day()
        waiters = {row[0]: row for row in self.table("waiters", "Waiters")["rows"]}
        self.assertEqual(sum(row[1] for row in waiters.values()), 3)
        cashier = {row[0]: row for row in self.table("cashiers", "Cashiers")["rows"]}["Cashier Person"]
        self.assertEqual((cashier[1], cashier[5]), (3, 4300))
        self.assertEqual({row[0]: row for row in self.table("cashiers", "Cashiers")["rows"]}["Manager Person"][6:8], [1, 10500])

    def test_who_sees_what(self):
        codes = lambda client: {r["code"] for r in self.ok(client, "get", "reports")["reports"]}  # noqa: E731
        self.assertEqual(codes(self.owner) - codes(self.manager), {"profit", "unusual", "wages"})
        self.assertEqual(codes(self.manager) - codes(self.owner), {"customers"})  # the Owner never learns who the guests are
        self.no("not_found", self.manager, "get", "reports/view/profit")
        self.no("not_found", self.owner, "get", "reports/view/nothing")
        self.no("not_allowed", self.cashier, "get", "reports/view/days")
        self.no("not_allowed", self.manager, "get", "reports/files/days.csv")
        RoleGrant.objects.create(role=Role.MANAGER, permission="export_reports")
        self.assertEqual(self.manager.get("/api/reports/files/days.csv").status_code, 200)
        self.no("not_found", self.manager, "get", "reports/files/profit.csv")

    def test_no_report_of_the_owner_shows_a_guest(self):
        bill = self.draft()
        self.ok(self.cashier, "put", f"bills/{bill['id']}", {"customer_name": "Nila Bose", "customer_phone": "98765 43210"})
        self.issue(self.ok(self.cashier, "get", f"bills/{bill['id']}"))
        for code in REPORTS:
            text = self.owner.get(f"/api/reports/view/{code}").content.decode()
            self.assertNotIn("Nila", text, code)
            self.assertNotIn("43210", text, code)

    def test_files_hold_numbers_and_harmless_text(self):
        Category.objects.update(name="=1+1")
        self.a_day()
        book = load_workbook(io.BytesIO(self.owner.get("/api/reports/files/categories.xlsx").content))
        row = [cell.value for cell in book["Categories"][2]]
        self.assertEqual((row[0], row[4]), ("'=1+1", (43000 - 4300 + 20000 + 6000) / 100))

    def test_a_long_list_is_cut_on_the_screen_only(self):
        with mock.patch("reports.tables.ON_SCREEN", 1), mock.patch("reports.tables.IN_PDF", 1):
            self.a_day()
            table = self.table("bills", "Bills")
            self.assertEqual((len(table["rows"]), table["count"]), (1, 3))
            self.no("too_long", self.owner, "get", "reports/files/bills.pdf")

    def test_a_list_that_is_too_long_is_refused_and_never_cut(self):
        self.a_day()
        with mock.patch("restaurant.sheets.MOST_ROWS", 2):
            for code in ("bills", "invoices", "moves"):
                self.no("too_long", self.owner, "get", f"reports/view/{code}")
            self.no("too_long", self.owner, "get", "audit/file.csv")
            self.no("too_long", self.manager, "get", "stock/files/moves.csv")
        with mock.patch("restaurant.sheets.MOST_ROWS", 3):
            self.assertEqual(self.table("bills", "Bills")["count"], 3)


@override_settings(EMAIL_HOST="mail.test", EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class MailTests(ReportCase):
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
        self.assertEqual((sent.to, sent.attachments[0][0]), (["books@example.com", "asha@example.com"], "day-by-day-2026-12-23.xlsx"))
        ReportMail.objects.update(tried_at=None)
        with self.on(date(2026, 12, 28)):  # days without power: only the newest
            self.assertEqual(send_due_reports(), 2)
        self.assertEqual({m.attachments[0][0] for m in outbox.outbox[1:]}, {"day-by-day-2026-12-27.xlsx", "day-by-day-2026-12-21-to-2026-12-27.pdf"})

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
        self.ok(self.owner, "put", path, self.body(report="profit"))
        self.assertEqual(self.ok(self.manager, "get", "report-mails")["mails"], [])
        self.no("not_found", self.manager, "post", f"{path}/send")
        self.no("not_found", self.manager, "delete", path)
        self.ok(self.owner, "delete", path)
        self.assertFalse(ReportMail.objects.exists())
        for wrong in ({"addresses": []}, {"addresses": ["nobody"]}, {"addresses": [""]}, {"addresses": [f"a{i}@example.com" for i in range(11)]}, {"every": "hour"}):
            self.assertEqual(self.call(self.owner, "post", "report-mails", self.body(**wrong)).status_code, 422, wrong)
        self.no("not_found", self.owner, "post", "report-mails", self.body(report="nothing"))

    @override_settings(EMAIL_HOST="")
    def test_without_a_mail_server(self):
        mail = self.set_up()
        self.no("no_mail_server", self.owner, "post", f"report-mails/{mail['id']}/send")
        self.assertEqual((send_due_reports(), self.ok(self.owner, "get", "report-mails")["has_server"]), (0, False))


class HomeTests(ReportCase):
    def test_everybody_arranges_their_own_page(self):
        first = self.ok(self.manager, "get", "home")
        cards = first["mine"]["cards"]
        self.assertIsNone(first["unusual"])
        mine = {"cards": cards[::-1], "hidden": ["stock"], "span": "year"}
        self.assertEqual(self.ok(self.manager, "put", "home", mine), mine)
        again = self.ok(self.manager, "get", "home")
        self.assertEqual((again["mine"], again["chart"]["step"], len(again["chart"]["rows"]) >= 12), (mine, "month", True))
        self.assertEqual(self.ok(self.owner, "get", "home")["mine"]["cards"], cards)
        Staff.objects.filter(role=Role.MANAGER).update(home={"cards": ["stock", "gone"], "hidden": ["gone"], "span": "week"})  # from another version
        kept = self.ok(self.manager, "get", "home")["mine"]
        self.assertEqual((kept["cards"][0], sorted(kept["cards"]), kept["hidden"]), ("stock", sorted(cards), []))
        self.assertEqual(self.call(self.manager, "put", "home", {**mine, "cards": ["nothing"]}).status_code, 422)

    def test_who_serves_has_a_first_page_without_the_figures_of_the_house(self):
        self.a_day()
        for client in (self.waiter, self.cashier):
            home = self.ok(client, "get", "home")
            self.assertEqual((set(home), home["unusual"], home["mine"]["hidden"]), ({"mine", "today", "unusual"}, None, []))
        self.assertEqual(self.ok(self.manager, "get", "home")["mine"]["hidden"], ["myday", "mytill"])
        self.no("not_allowed", self.chef, "get", "home")
        self.assertEqual(set(self.ok(self.cashier, "get", "till")["limits"]), {"discount_percent", "discount_amount", "refund", "cancel"})

    def test_unfinished_days_are_compared_fairly(self):
        self.a_day()
        today = Restaurant.current().day_of()
        rows = {row["name"]: row for row in trends()}
        self.assertEqual({row["value"] for row in rows.values()}, {figures(today, today)["revenue"]})
        self.assertEqual((rows["Today"]["before"], rows["Today"]["change"]), (0, None))

    def test_the_same_day_of_a_shorter_month(self):
        self.assertEqual(same_day(date(2027, 3, 31), 1), date(2027, 2, 28))
        self.assertEqual(same_day(date(2026, 12, 23), 12), date(2025, 12, 23))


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
        self.assertEqual(len(self.table("unusual", "What stood out")["rows"]), 3)  # the report keeps them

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
        with CaptureQueriesContext(connection) as short:
            self.ok(self.owner, "get", "reports/view/unusual")
        with CaptureQueriesContext(connection) as long:
            self.ok(self.owner, "get", f"reports/view/unusual?since={today - timedelta(days=700)}")
        self.assertEqual(len(long), len(short))  # two years ask no more often than one day

    def test_expenses_that_rise(self):
        repairs = self.expenses(3, 100000)
        self.assertEqual(risen(repairs, 50), [])
        self.spend_on(repairs, 151000)
        self.assertEqual(len(risen(repairs, 50)), 1)
        self.assertEqual(risen(repairs, 60), [])

    def expenses(self, months, amount):
        day = date(2026, 12, 20)
        for n in range(1, months + 1):
            self.spend_on(same_day(day, n), amount)
        return day

    def spend_on(self, day, amount):
        from books.models import Category as Kind
        from books.models import Expense

        manager = Staff.objects.get(role=Role.MANAGER)
        Expense.objects.create(key=uuid.uuid4(), day=day, category=Kind.objects.get(name="Repairs"), amount=amount, paid_from="bank", note="Oven", status="approved", by=manager)

