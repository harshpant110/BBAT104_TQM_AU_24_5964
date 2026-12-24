from datetime import timedelta
from typing import Annotated, Literal

from django.conf import settings
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from ninja import Router, Schema
from pydantic import Field

from books.reports import spent
from money.api import period
from people.access import Problem, needs
from people.audit import record
from people.fields import Day, Email, Paise, Percent
from people.limits import count, too_many
from restaurant.api import read, save
from restaurant.models import Restaurant

from . import home
from .catalog import REPORTS, may_see, named
from .mail import file_of, last_period, send
from .models import ReportMail, SeenAlert
from .tables import for_screen
from .watch import news

router = Router()
READS = needs("see_sales", "see_profit", "edit_money_rules")
TAKES = needs("export_reports")


@router.get("/reports", auth=READS)
def list_reports(request):
    user = request.user
    return {
        "reports": [{"code": r.code, "group": r.group, "name": r.name, "help": r.help} for r in REPORTS.values() if may_see(user, r)],
        "can_take": user.can("export_reports"),
    }


@router.get("/reports/view/{code}", auth=READS)
def read_report(request, code: str, since: Day | None = None, until: Day | None = None):
    found = named(code, request.user)
    since, until = period(since, until)
    return {"code": found.code, "name": found.name, "since": since, "until": until, **for_screen(found.make(since, until))}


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

HOME = needs("see_sales", "approve_requests", "take_payments", "take_orders")


@router.get("/home", auth=HOME)
def read_home(request):
    user, restaurant = request.user, Restaurant.current()
    mine = home.arranged(user)
    today = restaurant.day_of()
    found = {"mine": mine, "today": today, "unusual": news() if user.can("edit_money_rules") else None}
    if user.can("see_sales"):
        found |= {
            "trends": home.trends(), "chart": home.chart(mine["span"]), "target": restaurant.sales_target,
            "expenses": {"today": spent(today, today)["total"], "month": spent(today.replace(day=1), today), "yesterday": spent(today - timedelta(days=1), today - timedelta(days=1))["total"]},
        }  # fmt: skip
    return found


Card = Literal[tuple(home.CARDS)]


class HomeIn(Schema):
    cards: Annotated[list[Card], Field(max_length=len(home.CARDS))]
    hidden: Annotated[list[Card], Field(max_length=len(home.CARDS))]
    span: Literal[tuple(home.SPANS)]


@router.put("/home", auth=HOME)
def arrange_home(request, data: HomeIn):
    request.user.home = data.dict()
    request.user.save(update_fields=["home"])
    return home.arranged(request.user)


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
