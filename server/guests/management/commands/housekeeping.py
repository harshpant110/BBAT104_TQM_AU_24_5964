import logging
import time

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
from regulars.letters import send_letters
from reports.mail import send_due_reports
from reports.watch import forget_old
from restaurant.backups import catch_up, send_outside
from restaurant.models import Restaurant
from restroflow.pulse import bump
from service.bookings import end_booking, missed
from service.kitchen import send_due
from service.models import Booking, Dish

log = logging.getLogger("housekeeping")


def missed_bookings():
    found = list(missed())
    for booking in found:
        end_booking(booking, Booking.Status.NO_SHOW if booking.status == Booking.Status.CONFIRMED else Booking.Status.DECLINED, "Closed by itself")
    return len(found)


def dishes_back():
    return Dish.objects.filter(is_available=False, returns_at__lte=timezone.now()).update(is_available=True, returns_at=None, paused_by=None)


def tidy_up():
    NotTaken.objects.filter(at__lt=timezone.now() - timezone.timedelta(days=2)).delete()
    PrintJob.objects.filter(made_at__lt=timezone.now() - timezone.timedelta(days=30)).delete()
    SignIn.objects.filter(until__lt=timezone.now()).delete()
    Tap.objects.filter(at__lt=timezone.now() - timezone.timedelta(hours=1)).delete()
    # Phones that never ordered, booked or wrote anything, and were not seen for half a year.
    Device.objects.filter(created_at__lt=timezone.now() - timezone.timedelta(days=200), seats=None, issues=None).delete()
    return 0


JOBS = [keep_up, send_due, missed_bookings, dishes_back, send_booking_mails, send_letters, send_due_reports, send_outside, forget_old, tidy_up, write_notes, forget_notes, send_messages]


def run_once():
    """Every job on its own, so one that fails never stops the others. Returns how much changed."""
    changed = 0
    for job in JOBS:
        try:
            changed += job()
        except Exception:
            log.exception("%s failed", job.__name__)
    if changed:
        bump()
    return changed


class Command(BaseCommand):
    help = "What has to happen by the clock: online payments, bookings, emails, dishes that come back. Runs every minute."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="Do everything once and stop.")

    def handle(self, once=False, **options):
        while True:
            close_old_connections()
            try:
                with connection.cursor() as cursor:
                    # Only one clock works at a time, however many are running.
                    cursor.execute("SELECT pg_try_advisory_lock(8420174)")
                    if cursor.fetchone()[0]:
                        catch_up()
                        if Restaurant.current():
                            run_once()
                        cursor.execute("SELECT pg_advisory_unlock(8420174)")
            except Exception:
                log.exception("The clock could not work this time")
            if once:
                return
            time.sleep(60)
