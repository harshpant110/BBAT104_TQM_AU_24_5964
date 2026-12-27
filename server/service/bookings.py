"""When a table can be booked. The website and the staff screens both ask here, so they can never disagree.

A visit counts as 90 minutes, and a table stays free for an hour before and after it.
"""

from collections import defaultdict
from datetime import timedelta
from typing import NamedTuple

from django.db import transaction
from django.db.models import Count, Min, Q, Sum
from django.db.models.functions import Coalesce, TruncDate
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from restaurant import hours
from restaurant.models import Restaurant
from restroflow.clock import each

from .models import Booking, Order, Table

Status = Booking.Status
STAY, GAP = timedelta(minutes=90), timedelta(hours=1)
STEP, LAST = timedelta(minutes=30), timedelta(hours=1)  # online: a time every half hour, the last an hour before closing
NOTICE, AHEAD = timedelta(hours=1), 60  # online: at least an hour from now, at most 60 days ahead
HOLDS = [Status.ASKED, Status.CONFIRMED]  # these keep a table
ENDED = [Status.NO_SHOW, Status.CANCELLED, Status.DECLINED]


class Taken(NamedTuple):
    start: object
    end: object


def taken_by_table(first, last, but=None):
    """When each table is in use or booked between two moments."""
    taken = defaultdict(list)
    booked = Booking.objects.filter(status__in=HOLDS, starts_at__gt=first - STAY - GAP, starts_at__lt=last + STAY + GAP)
    for table_id, start in booked.exclude(pk=but and but.pk).values_list("table_id", "starts_at"):
        taken[table_id].append(Taken(start, start + STAY))
    now = timezone.now()
    for table_id, start in Order.objects.filter(status="open", table__isnull=False).values_list("table_id", "opened_at"):
        taken[table_id].append(Taken(start, max(start + STAY, now)))
    return taken


def is_free(taken, start):
    return all(start >= t.end + GAP or start + STAY + GAP <= t.start for t in taken)


def bookable_tables():
    return Table.objects.filter(is_active=True, is_hidden=False, hold__in=["", "cleaning"]).order_by("seats", "id")


def largest_party():
    return max((table.seats for table in bookable_tables()), default=0)


class Times(NamedTuple):
    times: list
    reason: str  # why there are none
    taken: list = []  # those another guest had first


def online_times(day, guests):
    """The moments a guest can book on this day, and if there are none, why."""
    now, today = timezone.now(), timezone.localdate()
    if not hours.has_any():
        return Times([], "no_hours")
    if day < today or day > today + timedelta(days=AHEAD):
        return Times([], "out_of_range")
    tables = [table for table in bookable_tables() if table.seats >= guests]
    if not tables:
        return Times([], "too_many")
    book = hours.Hours(day, day)
    # The small hours of a night belong to the date the guest reads on the calendar.
    starts = [
        start + STEP * n
        for opened in (day - timedelta(days=1), day)
        for start, end in book.periods(opened)
        for n in range(int((end - LAST - start) / STEP) + 1)
        if end - LAST >= start and timezone.localtime(start + STEP * n).date() == day
    ]
    if not starts:
        return Times([], "closed")
    soon = [start for start in sorted(set(starts)) if start >= now + NOTICE]
    if not soon:
        return Times([], "too_late")
    taken = taken_by_table(soon[0], soon[-1])
    free = [start for start in soon if any(is_free(taken[table.id], start) for table in tables)]
    return Times(free, "" if free else "full", [start for start in soon if start not in free])


def free_tables(start, but=None):
    """Every table that could take a visit at this moment, smallest first."""
    taken = taken_by_table(start, start, but)
    return [table for table in bookable_tables() if is_free(taken[table.id], start)]


def lock_tables():
    """Everyone who books waits here for a moment, so two guests can never get the last table."""
    list(Table.objects.select_for_update(of=("self",)).filter(is_active=True).order_by("id").values_list("id"))


@transaction.atomic
def book_online(*, key, starts_at, guests, name, phone, email, note, customer=None):
    lock_tables()
    already = Booking.objects.filter(key=key).first()
    if already:
        return already
    restaurant = Restaurant.current()
    if not restaurant.online_bookings:
        raise Problem(409, "no_bookings", "We do not take bookings online at the moment. Please call us.")
    if starts_at not in online_times(timezone.localdate(starts_at), guests).times:
        raise Problem(409, "time_gone", "That time was just taken. Choose another one.")
    table = next(table for table in free_tables(starts_at) if table.seats >= guests)
    return Booking.objects.create(
        key=key, table=table, starts_at=starts_at, guests=guests, name=name, phone=phone, email=email, note=note, customer=customer,
        status=Status.ASKED if restaurant.bookings_wait else Status.CONFIRMED,
    )  # fmt: skip


def table_for(start, table_id, but=None):
    """The table staff chose, if it is free then. They may also choose one later."""
    if not table_id:
        return None
    table = next((table for table in free_tables(start, but) if table.id == table_id), None)
    if not table:
        raise Problem(409, "table_taken", "This table is already taken at that time. Bookings need an hour free before and after.", {"table_id": "Not free."})
    return table


@transaction.atomic
def book_by_staff(request, *, key, table_id, starts_at, guests, **details):
    lock_tables()
    already = Booking.objects.filter(key=key).first()
    if already:
        return already
    refuse_past(starts_at)
    booking = Booking.objects.create(
        key=key, table=table_for(starts_at, table_id), starts_at=starts_at, guests=guests, status=Status.ASKED,
        made_by=request.user, **details,
    )  # fmt: skip
    record(request, "booking_made", subject=booking, at=moment(starts_at), guests=guests)
    return booking


def refuse_past(starts_at):
    now = timezone.now()
    if starts_at < now - timedelta(minutes=15) or starts_at > now + timedelta(days=400):
        raise Problem(422, "bad_time", "Choose a time from now on.", {"starts_at": "Not possible."})


def moment(value):
    return f"{timezone.localtime(value):%d %b %Y, %I:%M %p}"


def booking_to_change(booking_id, *statuses):
    booking = get_object_or_404(Booking.objects.select_for_update(of=("self",)), pk=booking_id)
    if booking.status not in statuses:
        raise Problem(409, "wrong_state", f"This booking is already closed: {booking.get_status_display().lower()}.")
    return booking


@transaction.atomic
def change_booking(request, booking_id, *, table_id, starts_at, guests, **details):
    lock_tables()
    booking = booking_to_change(booking_id, *HOLDS)
    before = {"table": str(booking.table or "none"), "at": moment(booking.starts_at), "guests": booking.guests}
    if starts_at != booking.starts_at:
        refuse_past(starts_at)
    if (starts_at, table_id) != (booking.starts_at, booking.table_id):
        booking.table = table_for(starts_at, table_id, but=booking)
    booking.starts_at, booking.guests = starts_at, guests
    for field, value in details.items():
        setattr(booking, field, value)
    booking.save()
    after = {"table": str(booking.table or "none"), "at": moment(booking.starts_at), "guests": booking.guests}
    record(request, "booking_changed", subject=booking, **{k: [before[k], after[k]] for k in after if before[k] != after[k]})
    return booking


def end_booking(booking, status, reason="", by_guest=False):
    booking.status, booking.end_reason, booking.ended_at, booking.ended_by_guest = status, reason, timezone.now(), by_guest
    booking.save(update_fields=["status", "end_reason", "ended_at", "ended_by_guest"])


NEXT = {
    Status.ASKED: [Status.CONFIRMED, Status.SEATED, Status.CANCELLED, Status.NO_SHOW],
    Status.CONFIRMED: [Status.SEATED, Status.CANCELLED, Status.NO_SHOW],
    Status.SEATED: [Status.COMPLETED, Status.CANCELLED],
}
WRITTEN = {
    Status.CONFIRMED: "booking_confirmed", Status.DECLINED: "booking_declined", Status.CANCELLED: "booking_cancelled",
    Status.NO_SHOW: "booking_no_show", Status.COMPLETED: "booking_completed",
}  # fmt: skip


def move_on(request, booking, status, reason=""):
    """One step of a booking that is locked: confirmed, over, cancelled, or the guests never came. Arrivals are in orders.py."""
    if status not in NEXT.get(booking.status, []):
        raise Problem(409, "wrong_state", f"A {booking.get_status_display().lower()} reservation cannot be changed to {Status(status).label.lower()}.")
    if status == Status.CANCELLED and booking.status == Status.ASKED and not booking.made_by_id:
        status = Status.DECLINED
    if status == Status.CONFIRMED:
        booking.status = status
        booking.save(update_fields=["status"])
    else:
        end_booking(booking, status, reason)
    record(request, WRITTEN[status], subject=booking, reason=reason)


@transaction.atomic
def cancel_by_guest(code):
    booking = get_object_or_404(Booking.objects.select_for_update(of=("self",)), code=code)
    if booking.status == Status.CANCELLED:
        return booking
    if booking.status not in HOLDS:
        raise Problem(409, "wrong_state", "This booking can no longer be cancelled here. Please call us.")
    end_booking(booking, Status.CANCELLED, by_guest=True)
    return booking


def next_bookings():
    """The next booking of each table: {table id: booking}."""
    found = {}
    rows = Booking.objects.filter(status__in=HOLDS, starts_at__gt=timezone.now() - STAY, starts_at__lt=timezone.now() + timedelta(hours=18))
    for booking in rows.exclude(table=None).order_by("-starts_at").select_related("table"):
        found[booking.table_id] = booking
    return found


def is_held(booking):
    """An hour before a booking its table is kept free."""
    return booking.starts_at - GAP <= timezone.now()


def refuse_if_booked(table):
    held = (
        Booking.objects.filter(table=table, status__in=HOLDS, starts_at__gt=timezone.now() - STAY, starts_at__lte=timezone.now() + GAP)
        .order_by("starts_at")
        .first()
    )
    if held:
        clock = f"{timezone.localtime(held.starts_at):%I:%M %p}".lstrip("0")
        raise Problem(409, "table_booked", f"{table} is booked for {clock}. Choose another table, or move that booking.")


def seen_by(user):
    """The bookings a person may look at: all of them, or those of the tables they look after."""
    if user.can("manage_bookings") or (user.can("work_kitchen") and not user.can("take_orders")):  # the kitchen gets no names, see booking_dict
        return Booking.objects.all()
    return Booking.objects.filter(Q(table__waiter=user) | Q(order__waiter=user))


def month_of(first):
    """From the first moment of a month to the first of the next."""
    return hours.at(first, "00:00"), hours.at((first + timedelta(days=32)).replace(day=1), "00:00")


def per_day(first):
    """The days of a month that begins with `first`: all bookings, those that still count, and how many people that is."""
    start, end = month_of(first)
    rows = Booking.objects.filter(starts_at__gte=start, starts_at__lt=end).values(day=TruncDate("starts_at")).order_by("day")
    counts = Q(status__in=[*HOLDS, Status.SEATED])
    return list(rows.annotate(count=Count("id"), active=Count("id", filter=counts), guests=Coalesce(Sum("guests", filter=counts), 0)))


def setup_problem():
    """Why nobody can book on the website although the Owner wants that."""
    if not Restaurant.current().online_bookings:
        return ""
    return "no_hours" if not hours.has_any() else "" if largest_party() else "no_tables"


def unanswered():
    """Requests from the website that nobody answered yet."""
    return Booking.objects.filter(status=Status.ASKED, made_by=None)


def booked_today():
    """How many still come today, without a word about who they are."""
    today = timezone.localdate()
    start, end = (hours.at(today + timedelta(days=n), "00:00") for n in (0, 1))
    coming = Booking.objects.filter(status__in=HOLDS, starts_at__range=(max(start, timezone.now() - STAY), end))
    found = coming.aggregate(count=Count("id"), guests=Sum("guests"), next=Min("starts_at"))
    return {**found, "guests": found["guests"] or 0, "to_answer": unanswered().count()}


def end_missed():
    """By the clock: guests who never came. Their booking is closed once the visit would be over."""
    return each(Booking.objects.filter(status__in=HOLDS, starts_at__lt=timezone.now() - STAY), end_one)


@transaction.atomic
def end_one(booking_id):
    booking = Booking.objects.select_for_update(of=("self",)).get(pk=booking_id)
    if booking.status not in HOLDS or booking.starts_at >= timezone.now() - STAY:
        return False  # seated, answered or moved just now
    end_booking(booking, Status.NO_SHOW if booking.for_the_guest == Status.CONFIRMED else Status.DECLINED, "Closed by itself")
    return True
