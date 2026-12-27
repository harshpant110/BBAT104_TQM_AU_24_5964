"""Emails to guests, and what the staff send them by WhatsApp. Emails are sent by the clock (see the housekeeping command), so a mail problem never gets in the way of a booking."""

import logging
import threading
from datetime import timedelta
from smtplib import SMTPRecipientsRefused

from django.conf import settings
from django.core.mail import get_connection, send_mail
from django.db.models import F, Q
from django.utils import timezone

from money.deposits import deposit_dict
from restaurant.models import Restaurant
from restaurant.words import rupees
from restroflow.clock import server_is_gone
from service.models import Booking

log = logging.getLogger(__name__)


def in_background(function, *values):
    """So the answer takes the same time whether or not there is anybody to write to."""
    threading.Thread(target=function, args=values).start()


def password_link(customer, link):
    name = Restaurant.current().name
    send_mail(
        f"Choose a new password for {name}",
        f"Hello {customer.name},\n\nOpen this link within 30 minutes to choose a new password:\n{link}\n\nIf you did not ask for this, ignore this email.",
        None,
        [customer.email],
    )


def moment(at):
    at = timezone.localtime(at)
    return f"{at:%A, %d %B %Y} at {at:%I:%M %p}".replace(" 0", " ")


def about_order(order):
    from .orders import stage

    name = Restaurant.current().name
    said = f"your order {order.id} at {name} is ready." if stage(order) == "ready" else f"this is {name} about your order {order.id}."
    return f"Hello{order.guest_name and f' {order.guest_name}'}, {said}"


def about_booking(booking):
    name, when = Restaurant.current().name, moment(booking.starts_at)
    table = f"table for {booking.guests} at {name} on {when}"
    said = {
        Booking.Status.ASKED: f"we have your request for a {table}. We will answer soon.",
        Booking.Status.CONFIRMED: f"your {table} is booked. We look forward to seeing you.",
        Booking.Status.DECLINED: f"we are sorry, we cannot offer you a {table}.",
        Booking.Status.CANCELLED: f"your booking at {name} on {when} is cancelled.",
    }.get(booking.for_the_guest, f"this is {name} about your visit on {when}.")
    return f"Hello {booking.name}, {said}"


def booking_text(booking, restaurant, opening):
    deposit = deposit_dict(booking, short=True)
    lines = [
        f"Hello {booking.name},", "", opening, "",
        moment(booking.starts_at),
        f"{booking.guests} {'guest' if booking.guests == 1 else 'guests'}",
        f"We ask for a deposit of {rupees(deposit['due'])}. It comes off your bill." if deposit and deposit["due"] else None,
        "", restaurant.name, restaurant.address, restaurant.phone and f"Phone {restaurant.phone}",
        "", "See or cancel your booking here. This link is only for you:", f"{settings.PUBLIC_URL}/booking/{booking.code}",
    ]  # fmt: skip
    return "\n".join(line for line in lines if line is not None and line is not False)


OPENING = {
    Booking.Status.CONFIRMED: ("Your table is booked", "Your table is booked. We look forward to seeing you."),
    Booking.Status.ASKED: ("We received your booking request", "Thank you. We will answer your request soon."),
    Booking.Status.DECLINED: ("We cannot take your booking", "We are sorry, we cannot offer you a table at this time."),
    Booking.Status.CANCELLED: ("Your booking is cancelled", "Your booking is cancelled."),
}


def send_booking_mails():
    """Tells guests about new, changed, answered and cancelled bookings, and reminds them before they come."""
    restaurant, now, letters = Restaurant.current(), timezone.now(), []
    if not settings.EMAIL_HOST or not restaurant:
        return 0
    with_mail = Booking.objects.exclude(email="")
    if restaurant.booking_emails:
        news = (
            with_mail.filter(status__in=OPENING, starts_at__gt=now)
            .filter(Q(mailed_for=None) | ~Q(mailed_for=F("starts_at")) | ~Q(mailed_status=F("status")))
            .exclude(  # staff wrote it down, so the guest already read that the table is booked
                status=Booking.Status.ASKED, made_by__isnull=False, mailed_for=F("starts_at"), mailed_status=Booking.Status.CONFIRMED
            )
        )
        for booking in news:
            subject, opening = OPENING[booking.for_the_guest]
            if booking.mailed_for and booking.for_the_guest == booking.mailed_status == Booking.Status.CONFIRMED:
                subject, opening = "Your booking has a new time", "Your booking has changed. This is the new time."
            if booking.status == Booking.Status.CANCELLED and booking.ended_by_guest:
                opening = "You cancelled your booking. We hope to see you another time."
            letters.append((booking, f"{subject}, {restaurant.name}", booking_text(booking, restaurant, opening), "mailed_for"))
    if restaurant.booking_reminders:
        soon = now + timedelta(hours=restaurant.reminder_hours)
        due = (
            with_mail.filter(status__in=[Booking.Status.ASKED, Booking.Status.CONFIRMED], starts_at__range=(now, soon))
            .exclude(status=Booking.Status.ASKED, made_by=None)
            .filter(Q(reminded_for=None) | ~Q(reminded_for=F("starts_at")))
        )
        # Someone who booked shortly before the visit just had an email.
        for booking in due.exclude(made_at__gt=F("starts_at") - timedelta(hours=restaurant.reminder_hours)):
            text = booking_text(booking, restaurant, "We look forward to your visit. If you cannot come, please cancel, so someone else can have the table.")
            letters.append((booking, f"See you soon at {restaurant.name}", text, "reminded_for"))
    if not letters:
        return 0
    with get_connection() as mails:  # one connection for all: a server that cannot be reached costs one wait, not one for each booking
        return sum(deliver(mails, *letter) for letter in letters)


def deliver(mails, booking, subject, text, field):
    try:
        send_mail(subject, text, None, [booking.email], connection=mails)
    except Exception as error:  # a mail server can fail in many ways; the next round tries again
        log.exception("Booking %s: the email could not be sent", booking.id)
        if server_is_gone(error):
            raise
        if not (isinstance(error, SMTPRecipientsRefused) and all(code >= 500 for code, _ in error.recipients.values())):
            return 0
        # There is no such address. Asking for it every minute would only get the restaurant on a list of spammers.
    done = {field: booking.starts_at}
    if field == "mailed_for":
        done["mailed_status"] = booking.for_the_guest
    Booking.objects.filter(pk=booking.pk).update(**done)
    return 1
