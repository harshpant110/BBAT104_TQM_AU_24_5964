import logging
import threading
import time

from django.contrib.sessions.models import Session
from django.core.management.base import BaseCommand
from django.db import close_old_connections, connection
from django.utils import timezone

from connections.messages import send_messages
from connections.models import NotTaken
from devices.models import PrintJob
from guests.mail import send_booking_mails
from guests.models import Device, SignIn, Tap
from money.online import keep_up
from office.notes import forget_notes, write_notes
from offline.once import forget_sent
from phones.gate import forget_phones
from regulars.letters import send_letters
from reports.mail import send_due_reports
from reports.watch import forget_old
from restaurant.backups import catch_up, send_outside
from restaurant.models import Restaurant
from restroflow.pulse import bump
from service.bookings import end_missed
from service.kitchen import send_due
from service.models import Dish
from stock.allergens import keep_watch

log = logging.getLogger("housekeeping")


def dishes_back():
    return Dish.objects.filter(is_available=False, returns_at__lte=timezone.now()).update(is_available=True, returns_at=None, paused_by=None)


def tidy_up():
    NotTaken.objects.filter(at__lt=timezone.now() - timezone.timedelta(days=2)).delete()
    PrintJob.objects.filter(made_at__lt=timezone.now() - timezone.timedelta(days=30)).delete()
    SignIn.objects.filter(until__lt=timezone.now()).delete()
    Session.objects.filter(expire_date__lt=timezone.now()).delete()
    Tap.objects.filter(at__lt=timezone.now() - timezone.timedelta(hours=1)).delete()
    # Phones that never ordered, booked or wrote anything, and were not seen for half a year.
    Device.objects.filter(created_at__lt=timezone.now() - timezone.timedelta(days=200), seats=None, issues=None).delete()
    return 0


# Each row works next to the others. What waits for somebody else, such as a mail server, never holds up the kitchen.
ROWS = [
    [send_due, end_missed, dishes_back, write_notes],
    [keep_up],
    [send_messages],
    [send_booking_mails, send_letters, send_due_reports],
    [send_outside],
    [keep_watch, forget_old, tidy_up, forget_notes, forget_phones, forget_sent],
]


def run_once(jobs=None):
    """Every job on its own, so one that fails never stops the others. Returns how much changed."""
    changed = 0
    for job in jobs or [job for row in ROWS for job in row]:
        try:
            changed += job()
        except Exception:
            log.exception("%s failed", job.__name__)
    if changed:
        bump()
    return changed


def turn(number):
    """One round of a row. Only one clock works on it at a time, however many are running."""
    close_old_connections()
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_try_advisory_lock(8420174, %s)", [number])
            if cursor.fetchone()[0]:
                try:
                    if number == 0:
                        catch_up()
                    if Restaurant.current():
                        run_once(ROWS[number])
                finally:
                    cursor.execute("SELECT pg_advisory_unlock(8420174, %s)", [number])
    except Exception:
        log.exception("The clock could not work this time")


def for_ever(number):
    while True:
        turn(number)
        time.sleep(60)


class Command(BaseCommand):
    help = "What has to happen by the clock: online payments, bookings, emails, dishes that come back. Runs every minute."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="Do everything once and stop.")

    def handle(self, once=False, **options):
        if once:
            for number in range(len(ROWS)):
                turn(number)
            return
        turn(0)  # the first one alone: it may have to bring the tables up to date
        for number in range(1, len(ROWS)):
            threading.Thread(target=for_ever, args=(number,), daemon=True).start()
        for_ever(0)
