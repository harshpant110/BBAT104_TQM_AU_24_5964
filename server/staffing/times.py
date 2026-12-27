"""Clocking in and out, planned shifts and leave.

Whoever changes the times of a person locks that person first, so two entries can never overlap.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import timedelta

from django.db import connection, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from people.models import Staff
from people.permissions import Role
from restaurant.models import Restaurant

from .models import Leave, PayRun, Planned, Stint

LONGEST = timedelta(hours=24)
FORGOTTEN = timedelta(hours=16)  # clocked in for longer than this: they probably went home
BACK = 14  # days someone may add a forgotten time by themselves
WAGES_LOCK = 7303  # any fixed number that no other lock uses


def lock_wages(alone=False):
    """Times and finished wages must never cross: whoever changes times shares this lock, whoever finishes a run holds it alone."""
    with connection.cursor() as cursor:
        cursor.execute(f"SELECT pg_advisory_xact_lock{'' if alone else '_shared'}(%s, 0)", [WAGES_LOCK])


def refuse_if_paid(*days):
    lock_wages()
    for day in days:
        run = PayRun.objects.exclude(status="draft").filter(since__lte=day, until__gte=day).first()
        if run:
            raise Problem(409, "wages_done", f"The wages of {day:%d %b %Y} are finished, so this cannot change any more. Correct it in the next wages.")


def lock_person(person_id, clocks=True):
    """The wages first, then the person: finishing wages takes both in this order too. The Owner can be planned, but has no clock and no leave."""
    lock_wages()
    people = Staff.objects.select_for_update()
    return get_object_or_404(people.exclude(role=Role.OWNER) if clocks else people, pk=person_id)


def said(moment):
    return f"{timezone.localtime(moment):%d %b, %H:%M}"


# ---------------------------------------------------------------- the clock


def now_in(person):
    return Stint.objects.filter(person=person, ended_at=None).first()


@transaction.atomic
def clock_in(request):
    person = lock_person(request.user.id)
    if now_in(person):
        raise Problem(409, "already_in", "You are clocked in already.")
    now = timezone.now()
    day = Restaurant.current().day_of(now)
    refuse_if_paid(day)
    if Stint.objects.filter(person=person, ended_at__gt=now).exists():
        raise Problem(409, "overlap", "There is already a time written down for now. Look at your times.")
    return Stint.objects.create(person=person, day=day, started_at=now)


def my_stint(request):
    person = lock_person(request.user.id)
    stint = now_in(person)
    if not stint:
        raise Problem(409, "not_in", "You are not clocked in.")
    refuse_if_paid(stint.day)
    return stint


@transaction.atomic
def take_break(request, on):
    stint, now = my_stint(request), timezone.now()
    if on and not stint.pause_since:
        stint.pause_since = now
    elif not on and stint.pause_since:
        stint.paused += round((now - stint.pause_since).total_seconds())
        stint.pause_since = None
    stint.save(update_fields=["pause_since", "paused"])
    return stint


@transaction.atomic
def clock_out(request, ended_at=None):
    """Now, or when they really left if they forgot it."""
    stint, now = my_stint(request), timezone.now()
    end = ended_at or now
    if end > now or end <= stint.started_at:
        raise Problem(422, "wrong_time", "Check the time.", {"ended_at": "It must be after you came, and not in the future."})
    if end - stint.started_at > LONGEST:
        raise Problem(
            409, "too_long", "You have been clocked in for more than 24 hours. Enter when you really left.", {"ended_at": "At most 24 hours after you came."}
        )
    if stint.pause_since and stint.pause_since < end:
        stint.paused += round((end - stint.pause_since).total_seconds())
    stint.pause_since, stint.ended_at = None, end
    stint.paused = min(stint.paused, round((end - stint.started_at).total_seconds()))
    stint.save()
    if ended_at:
        record(request, "time_changed", subject=stint.person, ended=["", said(end)])
    return stint


def check_times(person, started_at, ended_at, pause, but=None):
    now, wrong = timezone.now(), {}
    if started_at > now:
        wrong["started_at"] = "This is in the future."
    if ended_at and ended_at > now:
        wrong["ended_at"] = "This is in the future."
    elif ended_at and not started_at < ended_at <= started_at + LONGEST:
        wrong["ended_at"] = "It must be after the start, and at most 24 hours later."
    elif ended_at and pause * 60 >= (ended_at - started_at).total_seconds():
        wrong["pause"] = "Longer than the time itself."
    if wrong:
        raise Problem(422, "wrong_time", "Check the marked fields.", wrong)
    others = Stint.objects.filter(person=person, started_at__lt=ended_at or now).exclude(pk=but)
    for other in others.filter(started_at__gte=started_at - LONGEST):
        if (other.ended_at or now) > started_at:
            raise Problem(409, "overlap", f"This overlaps with the time from {said(other.started_at)}.", {"started_at": "Overlaps with another time."})


@transaction.atomic
def add_time(request, person_id, *, started_at, ended_at, pause, note):
    """A time somebody forgot. Everybody for themselves, for 14 days; what is older only for someone else."""
    person, restaurant = lock_person(person_id), Restaurant.current()
    day = restaurant.day_of(started_at)
    if person.id == request.user.id and (restaurant.day_of() - day).days > BACK:
        raise Problem(409, "too_old", f"That is more than {BACK} days ago. Someone else must add it for you.", {"started_at": f"At most {BACK} days ago."})
    refuse_if_paid(day)
    check_times(person, started_at, ended_at, pause)
    stint = Stint.objects.create(person=person, day=day, started_at=started_at, ended_at=ended_at, paused=pause * 60, note=note, added_later=True)
    record(request, "time_added", subject=person, reason=note, time=f"{said(started_at)} to {said(ended_at)}", pause=pause)
    return stint


def refuse_own(request, stint):
    if stint.person_id == request.user.id:
        raise Problem(403, "own_time", "Someone else must correct your own times.")


@transaction.atomic
def change_time(request, stint_id, *, started_at, ended_at, pause, note):
    person = lock_person(get_object_or_404(Stint, pk=stint_id).person_id)
    stint = Stint.objects.select_for_update().get(pk=stint_id)
    refuse_own(request, stint)
    day = Restaurant.current().day_of(started_at)
    refuse_if_paid(stint.day, day)
    if not ended_at and (stint.ended_at or now_in(person).id != stint.id):
        raise Problem(422, "wrong_time", "Check the marked fields.", {"ended_at": "Enter when they left."})
    check_times(person, started_at, ended_at, pause, but=stint.id)
    before = f"{said(stint.started_at)} to {said(stint.ended_at) if stint.ended_at else 'now'}, {stint.paused // 60} min break"
    stint.day, stint.started_at, stint.ended_at, stint.paused, stint.note = day, started_at, ended_at, pause * 60, note
    if ended_at:
        stint.pause_since = None
    stint.save()
    after = f"{said(started_at)} to {said(ended_at) if ended_at else 'now'}, {pause} min break"
    record(request, "time_changed", subject=person, reason=note, time=[before, after])
    return stint


@transaction.atomic
def remove_time(request, stint_id, reason):
    stint = get_object_or_404(Stint.objects.select_for_update(), pk=stint_id)
    refuse_own(request, stint)
    refuse_if_paid(stint.day)
    record(
        request, "time_removed", subject=stint.person, reason=reason, time=f"{said(stint.started_at)} to {said(stint.ended_at) if stint.ended_at else 'now'}"
    )
    stint.delete()


# ---------------------------------------------------------------- the plan


def on_leave(person, since, until):
    return Leave.objects.filter(person=person, status="approved", since__lte=until, until__gte=since)


@transaction.atomic
def plan(request, person_id, *, starts_at, ends_at, note, planned_id=None):
    person = lock_person(person_id, clocks=False)
    if not person.is_active:
        raise Problem(409, "switched_off", f"The account of {person} is switched off.")
    if not starts_at < ends_at <= starts_at + LONGEST:
        raise Problem(422, "wrong_time", "A shift ends after it begins, and lasts at most 24 hours.")
    restaurant = Restaurant.current()
    day = restaurant.day_of(starts_at)
    planned = get_object_or_404(Planned.objects.select_for_update(), pk=planned_id) if planned_id else Planned()
    refuse_if_paid(day, *([planned.day] if planned_id else []))
    other = Planned.objects.filter(person=person, starts_at__lt=ends_at, ends_at__gt=starts_at).exclude(pk=planned_id).first()
    if other:
        raise Problem(409, "overlap", f"{person} is already planned from {said(other.starts_at)}.", {"starts_at": "Overlaps with another shift."})
    if on_leave(person, day, day).exists():
        raise Problem(409, "on_leave", f"{person} is on leave on {day:%d %b}.", {"starts_at": "On leave."})
    planned.person, planned.day, planned.starts_at, planned.ends_at, planned.note = person, day, starts_at, ends_at, note
    planned.save()
    record(request, "shift_planned", subject=person, time=f"{said(starts_at)} to {said(ends_at)}")
    return planned


@transaction.atomic
def unplan(request, planned_id):
    planned = get_object_or_404(Planned.objects.select_for_update(), pk=planned_id)
    refuse_if_paid(planned.day)
    record(request, "shift_unplanned", subject=planned.person, time=f"{said(planned.starts_at)} to {said(planned.ends_at)}")
    planned.delete()


# ---------------------------------------------------------------- leave


@transaction.atomic
def ask_leave(request, *, kind, since, until, reason):
    person, today = lock_person(request.user.id), Restaurant.current().day_of()
    if until < since or (until - since).days > 180:
        raise Problem(422, "wrong_day", "Check the marked fields.", {"until": "After the first day, and at most half a year later."})
    if (today - since).days > BACK or (since - today).days > 366:
        raise Problem(422, "wrong_day", "Check the marked fields.", {"since": f"From {BACK} days ago until a year from now."})
    if Leave.objects.filter(person=person, status__in=["waiting", "approved"], since__lte=until, until__gte=since).exists():
        raise Problem(409, "overlap", "You already asked for some of these days.")
    leave = Leave.objects.create(person=person, kind=kind, since=since, until=until, reason=reason)
    record(request, "leave_asked", subject=person, days=f"{since} to {until}", kind=leave.get_kind_display())
    return leave


def leave_to_change(leave_id):
    person_id = get_object_or_404(Leave, pk=leave_id).person_id
    lock_person(person_id)
    return Leave.objects.select_for_update(of=("self",)).select_related("person").get(pk=leave_id)


@transaction.atomic
def decide_leave(request, leave_id, approve, answer):
    leave = leave_to_change(leave_id)
    if leave.person_id == request.user.id:
        raise Problem(403, "own_request", "Someone else must decide about your own leave.")
    if leave.status != "waiting":
        raise Problem(409, "already_decided", "This was decided already.")
    if approve:
        run = PayRun.objects.exclude(status="draft").filter(since__lte=leave.until, until__gte=leave.since).first()
        if run:
            raise Problem(409, "wages_done", f"{run} are finished already.")
        shifts = Planned.objects.filter(person=leave.person, day__range=(leave.since, leave.until), ends_at__gt=timezone.now())
        if shifts:
            days = ", ".join(f"{shift.day:%d %b}" for shift in shifts)
            raise Problem(409, "planned", f"{leave.person} is planned on {days}. Take those shifts away first.")
    leave.status, leave.answer = "approved" if approve else "refused", answer
    leave.decided_by, leave.decided_at = request.user, timezone.now()
    leave.save()
    record(request, "leave_decided", subject=leave.person, reason=answer, approved=approve, days=f"{leave.since} to {leave.until}")
    return leave


@transaction.atomic
def take_leave_back(request, leave_id):
    leave = leave_to_change(leave_id)
    if leave.person_id != request.user.id:
        raise Problem(404, "not_found", "That was not found.")
    if leave.status not in ("waiting", "approved") or (leave.status == "approved" and leave.since <= Restaurant.current().day_of()):
        raise Problem(409, "too_late", "This cannot be taken back any more. Talk to your Manager.")
    leave.status = "withdrawn"
    leave.save(update_fields=["status"])
    record(request, "leave_taken_back", subject=leave.person, days=f"{leave.since} to {leave.until}")
    return leave


# ---------------------------------------------------------------- what came of it


@dataclass
class Facts:
    """Someone's working times in a period. Wages, reports and a person's own page all use these."""

    days: dict = field(default_factory=lambda: defaultdict(int))  # {day: seconds worked}
    is_in: bool = False
    planned: int = 0
    late: list = field(default_factory=list)  # (day, minutes late, minutes planned), also when it was one minute
    missed: list = field(default_factory=list)  # days
    leave: dict = field(default_factory=lambda: defaultdict(set))  # {kind: days}

    @property
    def seconds(self):
        return sum(self.days.values())

    @property
    def came(self):
        return self.planned - len(self.missed)


def facts(since, until, person=None):
    """{person id: Facts}"""
    found, now = defaultdict(Facts), timezone.now()
    mine = {"person": person} if person else {}
    stints = defaultdict(list)
    for stint in Stint.objects.filter(day__range=(since, until), **mine).order_by("started_at"):
        found[stint.person_id].days[stint.day] += stint.seconds
        found[stint.person_id].is_in |= stint.ended_at is None
        stints[stint.person_id].append(stint)
    for leave in Leave.objects.filter(status="approved", since__lte=until, until__gte=since, **mine):
        day = max(leave.since, since)
        while day <= min(leave.until, until):
            found[leave.person_id].leave[leave.kind].add(day)
            day += timedelta(days=1)
    for shift in Planned.objects.filter(day__range=(since, until), starts_at__lte=now, **mine).order_by("starts_at"):
        theirs = found[shift.person_id]
        came = [
            s
            for s in stints[shift.person_id]
            if s.started_at < shift.ends_at and (s.ended_at or now) > shift.starts_at and s.started_at >= shift.starts_at - LONGEST
        ]
        if came:
            theirs.planned += 1
            late = int((came[0].started_at - shift.starts_at).total_seconds() // 60)
            if late > 0:
                theirs.late.append((shift.day, late, int((shift.ends_at - shift.starts_at).total_seconds() // 60)))
        elif shift.ends_at <= now and not any(shift.day in days for days in theirs.leave.values()):  # sick, and told afterwards
            theirs.planned += 1
            theirs.missed.append(shift.day)
    return found


def in_now():
    """Who is in, and who should be."""
    now = timezone.now()
    here = Stint.objects.filter(ended_at=None).select_related("person").order_by("started_at")
    inside = {stint.person_id for stint in here}
    late = Planned.objects.filter(starts_at__lte=now, ends_at__gt=now, person__is_active=True).exclude(person__in=inside).select_related("person")
    done = set(Stint.objects.filter(ended_at__gt=now - timedelta(hours=12)).values_list("person_id", "day"))
    return {
        "in": [
            {
                "id": s.person_id,
                "name": s.person.full_name,
                "role": s.person.get_role_display(),
                "since": s.started_at,
                "on_break": bool(s.pause_since),
                "too_long": now - s.started_at > FORGOTTEN,
            }
            for s in here
        ],
        "missing": [
            {"id": p.person_id, "name": p.person.full_name, "role": p.person.get_role_display(), "since": p.starts_at}
            for p in late
            if (p.person_id, p.day) not in done
        ],
    }


LATE_FROM = 5  # minutes. Less than this is not called late in lists; what lateness costs is agreed with each person


def attendance(since, until, person=None):
    """One row for each person who worked, was planned or was on leave."""
    found = facts(since, until, person)
    names = Staff.objects.filter(pk__in=found).in_bulk()
    rows = []
    for person_id, theirs in found.items():
        late = [minutes for _, minutes, _ in theirs.late if minutes >= LATE_FROM]
        rows.append(
            {
                "id": person_id, "name": names[person_id].full_name, "role": names[person_id].get_role_display(), "is_in": theirs.is_in,
                "days": len(theirs.days), "hours": round(theirs.seconds / 3600, 1), "planned": theirs.planned, "missed": len(theirs.missed),
                "late": len(late), "late_minutes": sum(late), "leave": sum(len(days) for days in theirs.leave.values()),
                "on_time": round((theirs.came - len(late)) * 100 / theirs.planned) if theirs.planned else None,
            }
        )  # fmt: skip
    return sorted(rows, key=lambda row: row["name"])


def staff_alerts(user):
    now, found = timezone.now(), []
    if user.can("plan_staff"):
        for leave in Leave.objects.filter(status="waiting").exclude(person=user).select_related("person"):
            found.append(
                {"key": f"leave-{leave.id}", "kind": "approval", "text": f"{leave.person} asks for leave from {leave.since:%d %b}", "to": "/staff-times"}
            )
    if user.can("keep_time"):
        for leave in Leave.objects.filter(person=user, status__in=["approved", "refused"], decided_at__gt=now - timedelta(days=3)):
            text = f"Leave from {leave.since:%d %b}: {leave.get_status_display().lower()}" + (f" ({leave.answer})" if leave.answer else "")
            found.append({"key": f"leave-{leave.id}-{leave.status}", "kind": "decided", "text": text, "to": "/my-work"})
        stint = now_in(user)
        if stint and now - stint.started_at > FORGOTTEN:
            found.append(
                {
                    "key": f"in-{stint.id}",
                    "kind": "question",
                    "text": f"You are clocked in since {said(stint.started_at)}. Did you forget to clock out?",
                    "to": "/my-work",
                }
            )
    return found
