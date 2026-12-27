from typing import Annotated, Literal

from django.conf import settings
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from ninja import Router, Schema
from pydantic import Field

from money import bills, checkout
from money.models import Bill
from people.access import Problem, SignedIn, needs
from people.audit import record
from people.fields import Day, Email, Paise, Percent
from people.limits import count, too_many
from restaurant.api import read, save
from restaurant.models import Restaurant
from service.models import Order

from . import desk, home, sections
from .catalog import REPORTS, may_see, named
from .mail import file_of, last_period, send
from .models import ReportMail, SeenAlert
from .tables import for_screen
from .watch import news

router = Router()
READS = needs("see_sales")
TAKES = needs("export_reports")


YEARS = 5  # so that every old bill can be found


def period(since, until, years=YEARS):
    today = Restaurant.current().day_of()
    since, until = since or today, until or today
    if since > until:
        raise Problem(422, "bad_dates", "The first day is after the last day.", {"since": "After the last day."})
    if (until - since).days > 366 * years:
        raise Problem(422, "bad_dates", f"Choose at most {years} years.", {"since": "Too long ago."})
    return since, until


@router.get("/reports", auth=READS)
def list_reports(request):
    user = request.user
    return {
        "reports": [{"code": r.code, "group": r.group, "name": r.name} for r in REPORTS.values() if may_see(user, r)],
        "can_take": user.can("export_reports"),
    }


@router.get("/reports/view/{code}", auth=READS)
def read_report(request, code: str, since: Day | None = None, until: Day | None = None):
    found = named(code, request.user)
    since, until = period(since, until)
    return {"code": found.code, "name": found.name, "since": since, "until": until, **for_screen(found.make(since, until))}


@router.get("/reports/summary/{section}", auth=READS)
def read_section(request, section: Literal[tuple(sections.SECTIONS)], since: Day | None = None, until: Day | None = None):
    return sections.SECTIONS[section](request.user, *period(since, until))


@router.get("/reports/orders/{int:order_id}", auth=READS)
def read_order(request, order_id: int):
    """What stands behind a line of a report, for people who only read."""
    order = get_object_or_404(Order.objects.select_related("table", "opened_by", "customer"), pk=order_id)
    bill = order.bills.exclude(status="cancelled").first() or Bill(order=order)
    figures = checkout.figures(bill if bill.number else bills.work_out_draft(bill)[1])
    payments, refunds = (getattr(bill, rows).order_by("id") if bill.pk else [] for rows in ("payments", "refunds"))
    return {
        "number": bill.number or order.number, "status": "voided" if bill.cancelled_at else "paid" if order.is_paid else order.status, "kind": order.get_kind_display(), "place": order.table.name if order.table else "",
        "at": bill.issued_at, "guest": bill.customer_name or order.guest_name or (order.customer.name if order.customer else ""), "by": order.opened_by.full_name if order.opened_by else "",
        "lines": [{"id": line.id, "name": line.name, "quantity": line.quantity, "amount": line.unit_price * line.quantity, "off": line.status == "cancelled"} for line in order.lines.filter(part_of=None).order_by("id")],
        "items_total": figures["items_total"], "discount": figures["discount"], "tax": figures["cgst"] + figures["sgst"] + figures["igst"], "service_charge": figures["service_charge"], "total": figures["total"],
        "tip": sum(one.tip for one in payments),
        "payments": [{"method": one.method, "amount": one.amount, "reference": one.reference} for one in payments],
        "refunds": [{"method": one.method, "amount": one.amount, "reason": one.reason} for one in refunds],
    }  # fmt: skip


@router.get("/reports/files/{code}.{kind}", auth=TAKES)
def take_report(request, code: str, kind: Literal["csv", "xlsx", "pdf"], since: Day | None = None, until: Day | None = None):
    found = named(code, request.user)
    since, until = period(since, until)
    name, content, content_type = file_of(found, since, until, kind)
    record(request, "report_taken", subject=found.name, days=f"{since} to {until}", file=kind)
    response = HttpResponse(content, content_type=content_type)
    response["Content-Disposition"] = f'attachment; filename="{name}"'
    response["Cache-Control"] = "private, no-store"
    return response


# ---------------------------------------------------------------- by email


def mail_dict(mail):
    return {
        "id": mail.id, "report": mail.report, "name": REPORTS[mail.report].name if mail.report in REPORTS else mail.report, "every": mail.every, "kind": mail.kind,
        "addresses": mail.addresses, "by": mail.by.full_name, "is_on": mail.is_on, "sent_at": mail.sent_at, "problem": mail.problem,
    }  # fmt: skip


def mails_of(user):
    """Only mails with reports this person may see."""
    return [mail for mail in ReportMail.objects.select_related("by") if mail.report in REPORTS and may_see(user, REPORTS[mail.report])]


def mail_of(user, mail_id):
    mail = get_object_or_404(ReportMail.objects.select_related("by"), pk=mail_id)
    named(mail.report, user)
    return mail


@router.get("/report-mails", auth=TAKES)
def list_mails(request):
    return {"mails": [mail_dict(mail) for mail in mails_of(request.user)], "has_server": bool(settings.EMAIL_HOST)}


class MailIn(Schema):
    report: str
    every: ReportMail.Every
    kind: ReportMail.Kind
    addresses: Annotated[list[Annotated[Email, Field(min_length=3)]], Field(min_length=1, max_length=10)]
    is_on: bool = True


@router.post("/report-mails", auth=TAKES)
def add_mail(request, data: MailIn):
    if ReportMail.objects.count() >= 50:
        raise Problem(409, "too_many", "There are 50 of these already. Remove one first.")
    return save_mail(request, ReportMail(), data)


@router.put("/report-mails/{int:mail_id}", auth=TAKES)
def change_mail(request, mail_id: int, data: MailIn):
    return save_mail(request, mail_of(request.user, mail_id), data)


def save_mail(request, mail, data):
    found = named(data.report, request.user)
    # The first one goes out when the next period is over. The same goes for one that was off, so nothing old arrives.
    if not mail.pk or mail.every != data.every or (data.is_on and not mail.is_on):
        mail.sent_until = last_period(data.every, Restaurant.current().day_of())[1]
    mail.report, mail.every, mail.kind, mail.is_on = data.report, data.every, data.kind, data.is_on
    mail.addresses, mail.by, mail.problem = list(dict.fromkeys(data.addresses)), request.user, ""
    mail.save()
    record(request, "report_mail_set", subject=found.name, addresses=", ".join(mail.addresses), every=mail.get_every_display(), on=mail.is_on)
    return mail_dict(mail)


@router.delete("/report-mails/{int:mail_id}", auth=TAKES)
def remove_mail(request, mail_id: int):
    mail = mail_of(request.user, mail_id)
    record(request, "report_mail_removed", subject=REPORTS[mail.report].name, addresses=", ".join(mail.addresses))
    mail.delete()
    return {}


@router.post("/report-mails/{int:mail_id}/send", auth=TAKES)
def send_now(request, mail_id: int):
    """The newest finished period, at once. The regular mail still goes out."""
    mail, key = mail_of(request.user, mail_id), f"report-mail:{request.user.id}"
    if not settings.EMAIL_HOST:
        raise Problem(409, "no_mail_server", "No mail server is set up yet, so nothing can be sent.")
    if too_many(key, 10):
        raise Problem(429, "too_many", "That were many emails in a short time. Try again in 15 minutes.")
    count(key)
    since, until = last_period(mail.every, Restaurant.current().day_of())
    try:
        send(mail, since, until)
    except OSError:
        raise Problem(409, "mail_refused", "The mail server did not take the email. Try again later.") from None
    record(request, "report_sent", subject=REPORTS[mail.report].name, addresses=", ".join(mail.addresses), days=f"{since} to {until}")
    return {"since": since, "until": until}


# ---------------------------------------------------------------- the first page


@router.get("/home", auth=needs("see_sales"))
def read_home(request):
    user = request.user
    return {"mine": home.arranged(user), "unusual": news() if user.can("edit_money_rules") else None}


class HomeIn(Schema):
    top: Annotated[list[Literal[tuple(home.TOP)]], Field(max_length=len(home.TOP))]
    cards: Annotated[list[Literal[tuple(home.CARDS)]], Field(max_length=len(home.CARDS))]
    hidden: Annotated[list[Literal[tuple(home.TOP + home.CARDS)]], Field(max_length=len(home.TOP + home.CARDS))]
    days: Literal[tuple(home.DAYS)]


@router.put("/home", auth=needs("see_sales"))
def arrange_home(request, data: HomeIn):
    request.user.home = data.dict()
    request.user.save(update_fields=["home"])
    return home.arranged(request.user)


@router.get("/workspace", auth=SignedIn())
def read_workspace(request):
    """What the first page of every role needs beside the lists it already has."""
    user, today = request.user, Restaurant.current().day_of()
    return {
        "today": today,
        "limits": desk.limits() if user.can("take_payments") or user.can("approve_requests") else None,
        "sales": desk.summary(user) if user.can("see_sales") else None,
    }


@router.get("/workspace/trends", auth=needs("see_sales"))
def read_trends(request, days: Annotated[int, Field(ge=1, le=90)] = 14):
    return {"days": desk.trends(days)}


class WatchIn(Schema):
    watch_discount_percent: Percent | None = None
    watch_cancels: Annotated[int, Field(ge=1, le=1000)] | None = None
    watch_till_difference: Paise | None = None
    watch_refund: Paise | None = None
    watch_expense_rise: Annotated[int, Field(ge=1, le=1000)] | None = None
    sales_target: Paise | None = None


@router.get("/watch-rules", auth=needs("edit_money_rules"))
def read_watch(request):
    return read(WatchIn)


@router.put("/watch-rules", auth=needs("edit_money_rules"))
def change_watch(request, data: WatchIn):
    save(request, data, "watch_rules_changed")
    return read(WatchIn)


class SeenIn(Schema):
    keys: Annotated[list[Annotated[str, Field(max_length=80)]], Field(max_length=200)]


@router.post("/unusual/seen", auth=needs("edit_money_rules"))
def mark_seen(request, data: SeenIn):
    known = {row["key"] for row in news()}
    SeenAlert.objects.bulk_create([SeenAlert(key=key, by=request.user) for key in set(data.keys) & known], ignore_conflicts=True)
    return {}
