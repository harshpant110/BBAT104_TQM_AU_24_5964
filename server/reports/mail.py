"""Reports as files, and by email: each period once, by the clock (see the housekeeping command)."""

import logging
from datetime import timedelta

from django.conf import settings
from django.core.mail import EmailMessage
from django.db.models import Q
from django.utils import timezone

from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant
from restaurant.sheets import download

from .catalog import REPORTS, may_see
from .models import ReportMail
from .tables import as_pdf, sheet

log = logging.getLogger(__name__)
EARLIEST = 6  # o'clock: the evening before is counted and closed by then
AGAIN = timedelta(minutes=15)  # when the mail server refused


def file_of(found, since, until, kind):
    """(name, content, type) of the report as a file."""
    made, name = found.make(since, until), f"{found.code}-{since}" + (f"-to-{until}" if until != since else "")
    if kind == "pdf":
        restaurant = Restaurant.current()
        under = f"{restaurant.name}, {since:%d %b %Y}" + (f" to {until:%d %b %Y}" if until != since else "")
        return f"{name}.pdf", as_pdf(found.name, under, restaurant, made), "application/pdf"
    response = download(name, {found.name.replace("/", " "): sheet(made)}, kind)
    return f"{name}.{kind}", response.content, response["Content-Type"].split(";")[0]


def last_period(every, today):
    """The first and last day of the newest period that is over."""
    if every == "week":
        end = today - timedelta(days=today.weekday() + 1)
        return end - timedelta(days=6), end
    end = today.replace(day=1) - timedelta(days=1) if every == "month" else today - timedelta(days=1)
    return end.replace(day=1) if every == "month" else end, end


def send(mail, since, until):
    found = REPORTS[mail.report]
    name, content, content_type = file_of(found, since, until, mail.kind)
    restaurant = Restaurant.current()
    when = f"{since:%d %b %Y}" if since == until else f"{since:%d %b} to {until:%d %b %Y}"
    message = EmailMessage(
        f"{found.name}, {when}, {restaurant.name}",
        f"{found.name} of {restaurant.name}, {when}, is attached.\n\n{mail.by} set up this email in RestroFlow.",
        None,
        mail.addresses,
    )
    message.attach(name, content, content_type)
    message.send()


def allowed(mail):
    return mail.report in REPORTS and mail.by.is_active and mail.by.can("export_reports") and may_see(mail.by, REPORTS[mail.report])


def send_due_reports():
    if not settings.EMAIL_HOST or timezone.localtime().hour < EARLIEST:
        return 0
    today, now, sent = Restaurant.current().day_of(), timezone.now(), 0
    for mail in ReportMail.objects.filter(is_on=True).filter(Q(tried_at=None) | Q(tried_at__lt=now - AGAIN)).select_related("by"):
        since, until = last_period(mail.every, today)
        if mail.sent_until >= until:
            continue
        if not allowed(mail):
            ReportMail.objects.filter(pk=mail.pk).update(is_on=False, problem=f"Switched off: {mail.by} may no longer send this report.")
            sent += 1
            continue
        # Taken first: if the computer stops halfway, nobody gets the same email twice.
        if not ReportMail.objects.filter(pk=mail.pk, sent_until=mail.sent_until).update(sent_until=until, tried_at=now):
            continue
        try:
            send(mail, since, until)
        except Exception as error:  # a mail server can fail in many ways, and one report must not stop the others
            log.exception("Report mail %s could not be sent", mail.id)
            if isinstance(error, Problem):  # too long for a PDF: trying again changes nothing
                ReportMail.objects.filter(pk=mail.pk).update(problem=str(error))
            else:
                ReportMail.objects.filter(pk=mail.pk).update(
                    sent_until=mail.sent_until, problem="The mail server did not take it. RestroFlow tries again every 15 minutes."
                )
            sent += 1
            continue
        ReportMail.objects.filter(pk=mail.pk).update(sent_at=timezone.now(), problem="")
        record(None, "report_sent", who="RestroFlow", subject=REPORTS[mail.report].name, addresses=len(mail.addresses), days=f"{since} to {until}")
        sent += 1
    return sent
