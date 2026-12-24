"""Wages: worked out from times, leave and what was agreed. Whole paise, and the same sums every time.

Someone paid by the month: a day costs the month's pay divided by the days of that month. Days without pay and missed shifts take
a day off, lateness takes its part of the planned shift, and an hour is a day's pay divided by the normal hours of a day.
Someone paid by the hour: the hours they worked. What they did not work was never added, so nothing is taken off.
"""

from calendar import monthrange
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import F, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone

from money.maths import rounded, share
from money.models import Payment
from people.access import Problem
from people.audit import record
from people.models import Staff
from people.permissions import Role
from restaurant.models import Restaurant
from restaurant.words import rupees

from .models import Leave, Pay, PayLine, PayRun, Stint
from .times import facts, lock_wages

LONGEST_RUN = 62  # days
# What the Owner may add to a line by hand: its name and whether it is more or less.
EXTRAS = {"allowance": ("Allowance", 1), "bonus": ("Bonus", 1), "more": ("Other pay", 1), "advance": ("Advance paid before", -1), "less": ("Other deduction", -1)}


def extras_of(kept):
    """The lines added by hand, also of wages from before each had its kind."""
    if "extras" in kept or not kept.get("amount"):
        return kept.get("extras", [])
    return [{"kind": "more" if kept["amount"] > 0 else "less", "amount": abs(kept["amount"]), "note": kept.get("note", "")}]


def day_pay(pay, day):
    return Decimal(pay.amount) / monthrange(day.year, day.month)[1]


def work_out(since, until, tips="", corrections=None):
    """One dict for each person who gets wages for these days."""
    corrections, found, rows = corrections or {}, facts(since, until), []
    for pay in Pay.objects.exclude(person__role=Role.OWNER).select_related("person").order_by("person__full_name", "person_id"):
        first, last = max(since, pay.since or since), min(until, pay.until or until)
        theirs, days = found[pay.person_id], [first + timedelta(days=n) for n in range((last - first).days + 1)]
        worked = {day: seconds for day, seconds in theirs.days.items() if first <= day <= last}
        if not days or (not pay.person.is_active and not worked and not pay.until):
            continue
        normal = pay.overtime_after * 3600 if pay.overtime_after else None  # seconds of a full day
        over = {day: max(0, seconds - normal) for day, seconds in worked.items()} if normal else {}
        extra = sum(over.values())
        free = {day for day in theirs.leave["unpaid"] if first <= day <= last}
        missed = {day for day in theirs.missed if first <= day <= last}
        late = [one for one in theirs.late if first <= one[0] <= last and pay.grace_minutes is not None and one[1] > pay.grace_minutes]
        unpaid = late_cost = overtime = Decimal(0)
        if pay.kind == "month":
            base = rounded(sum(day_pay(pay, day) for day in days))
            unpaid = sum((day_pay(pay, day) for day in free | (missed if pay.missed_costs else set())), unpaid)
            late_cost = sum((day_pay(pay, day) * min(minutes, planned) / planned for day, minutes, planned in late), late_cost)
            if normal:
                overtime = sum((day_pay(pay, day) * seconds / normal for day, seconds in over.items()), overtime)
        else:
            base = rounded(Decimal(pay.amount) * (sum(worked.values()) - extra) / 3600)
            overtime = Decimal(pay.amount) * extra / 3600
        unpaid = min(base, rounded(unpaid))
        late_cost = min(base - unpaid, rounded(late_cost))
        own = corrections.get(str(pay.person_id), {})
        rows.append(
            {
                "person": pay.person, "gets_tips": pay.gets_tips,
                "facts": {
                    "kind": pay.kind, "amount": pay.amount, "from": str(first), "until": str(last), "days": len(days), "worked_days": len(worked), "seconds": sum(worked.values()),
                    "overtime_seconds": int(extra), "overtime_factor": f"{float(pay.overtime_factor):g}", "unpaid_days": len(free), "missed_days": len(missed),
                    "late": len(late), "late_minutes": sum(one[1] for one in late), "leave_days": sum(len([d for d in some if first <= d <= last]) for kind, some in theirs.leave.items() if kind != "unpaid"),
                    "extras": extras_of(own),
                },
                "base": base, "overtime": rounded(overtime * pay.overtime_factor), "unpaid": unpaid, "late": late_cost, "tips": 0,
                "correction": own.get("amount", 0), "note": "",
            }
        )  # fmt: skip
    if tips:
        sharing = [row for row in rows if row["gets_tips"] and row["facts"]["seconds"]]
        weights = [row["facts"]["seconds"] if tips == "hours" else 1 for row in sharing]
        for row, part in zip(sharing, share(tips_of(since, until), weights), strict=True):
            row["tips"] = part
    for row in rows:
        row["total"] = row["base"] + row["overtime"] - row["unpaid"] - row["late"] + row["tips"] + row["correction"]
    return rows


def tips_of(since, until):
    return Payment.objects.filter(day__range=(since, until)).aggregate(sum=Sum("tip"))["sum"] or 0


def lines_of(run):
    """The written lines, or what a draft comes to right now."""
    if run.status == "draft":
        return work_out(run.since, run.until, run.tips, run.corrections)
    names = ("facts", "base", "overtime", "unpaid", "late", "tips", "correction", "note", "total")
    found = [{"person": line.person, **{name: getattr(line, name) for name in names}} for line in run.lines.select_related("person")]
    for line in found:
        line["facts"].setdefault("extras", extras_of({"amount": line["correction"], "note": line["note"]}))
    return found


def worries(run, lines):
    """What the Owner should look at before the wages are finished."""
    days, found = {"day__range": (run.since, run.until)}, []
    if run.until >= Restaurant.current().day_of():
        found.append("These days are not over yet.")
    inside = Stint.objects.filter(ended_at=None, **days).select_related("person")
    found += [f"{stint.person} is still clocked in since {timezone.localtime(stint.started_at):%d %b, %H:%M}." for stint in inside]
    for leave in Leave.objects.filter(status="waiting", since__lte=run.until, until__gte=run.since).select_related("person"):
        found.append(f"{leave.person} still waits for an answer about leave from {leave.since:%d %b}.")
    paid = {line["person"].id for line in lines}
    without = Staff.objects.filter(pk__in=Stint.objects.filter(**days).values("person")).exclude(pk__in=paid)
    found += [f"{person} worked, but nothing is agreed about their pay for these days." for person in without]
    found += [f"{line['person']} is switched off. Enter their last day." for line in lines if not line["person"].is_active and not line["person"].pay.until]
    found += [f"{line['person']} would get less than nothing. Correct that line." for line in lines if line["total"] < 0]
    if run.tips and (left := tips_of(run.since, run.until)) and not sum(line["tips"] for line in lines):
        found.append(f"Nobody can get the tips of {rupees(left)}.")
    return found


# ---------------------------------------------------------------- the steps


def check_days(since, until, but=None):
    if until < since or (until - since).days >= LONGEST_RUN:
        raise Problem(422, "wrong_day", "Check the marked fields.", {"until": f"After the first day, and at most {LONGEST_RUN} days."})
    other = PayRun.objects.filter(since__lte=until, until__gte=since).exclude(pk=but).first()
    if other:
        raise Problem(409, "overlap", f"{other} cover some of these days already.", {"since": "Paid in other wages."})


def run_to_change(run_id, *states):
    lock_wages(alone=True)
    run = get_object_or_404(PayRun.objects.select_for_update(), pk=run_id)
    if run.status not in states:
        raise Problem(409, "wrong_state", f"These wages are {run.get_status_display().lower()}." + (" Correct them in the next ones." if run.status == "paid" else ""))
    return run


@transaction.atomic
def save_run(request, *, since, until, tips, run_id=None):
    run = run_to_change(run_id, "draft") if run_id else PayRun()
    if not run_id:
        lock_wages(alone=True)
    check_days(since, until, run.id)
    run.since, run.until, run.tips = since, until, tips
    run.save()
    record(request, "wages_changed" if run_id else "wages_started", subject=run, tips=run.get_tips_display())
    return run


@transaction.atomic
def correct(request, run_id, person_id, extras):
    """What is added to the wages of one person or taken off them. The new list replaces the one before."""
    run = run_to_change(run_id, "draft")
    person = get_object_or_404(Staff, pk=person_id, pay__isnull=False)
    for i, one in enumerate(extras):
        if one["kind"] in ("more", "less") and len(one["note"]) < 3:
            raise Problem(422, "say_why", "Say what it is for.", {f"note-{i}": "It is on the payslip."})
    amount = sum(one["amount"] * EXTRAS[one["kind"]][1] for one in extras)
    before = run.corrections.pop(str(person_id), {}).get("amount", 0)
    if extras:
        run.corrections[str(person_id)] = {"amount": amount, "extras": extras}
    run.save(update_fields=["corrections"])
    record(request, "wages_corrected", subject=person, wages=str(run), amount=[rupees(before), rupees(amount)],
           reason=", ".join(EXTRAS[one["kind"]][0] + (f" ({one['note']})" if one["note"] else "") for one in extras))
    return run


@transaction.atomic
def finish(request, run_id):
    run = run_to_change(run_id, "draft")
    lines = work_out(run.since, run.until, run.tips, run.corrections)
    if not lines:
        raise Problem(409, "nobody", "Nobody gets wages for these days. Enter first what was agreed with each person.")
    wrong = worries(run, lines)
    if wrong:
        raise Problem(409, "not_ready", " ".join(wrong))
    PayLine.objects.bulk_create(PayLine(run=run, **{name: value for name, value in line.items() if name != "gets_tips"}) for line in lines)
    run.status, run.final_at = "final", timezone.now()
    run.save(update_fields=["status", "final_at"])
    record(request, "wages_finished", subject=run, people=len(lines), total=rupees(sum(line["total"] for line in lines)))
    return run


@transaction.atomic
def reopen(request, run_id, reason):
    run = run_to_change(run_id, "final")
    run.lines.all().delete()
    run.status, run.final_at = "draft", None
    run.save(update_fields=["status", "final_at"])
    record(request, "wages_reopened", subject=run, reason=reason)
    return run


@transaction.atomic
def pay_out(request, run_id, *, way, paid_on, reference):
    run = run_to_change(run_id, "final")
    if not run.until <= paid_on <= Restaurant.current().day_of():
        raise Problem(422, "wrong_day", "Check the marked fields.", {"paid_on": "After the last of these days, and not in the future."})
    run.status, run.way, run.paid_on, run.reference, run.paid_at = "paid", way, paid_on, reference, timezone.now()
    run.save(update_fields=["status", "way", "paid_on", "reference", "paid_at"])
    record(request, "wages_paid", subject=run, way=run.get_way_display(), total=rupees(run.lines.aggregate(sum=Sum("total"))["sum"]))
    return run


@transaction.atomic
def drop(request, run_id):
    run = run_to_change(run_id, "draft")
    record(request, "wages_dropped", subject=run)
    run.delete()


# ---------------------------------------------------------------- what the books need


def costs(since, until):
    """{last day of the wages: what they cost}, finished ones only. Tips are the guests' money, so they are no cost."""
    lines = PayLine.objects.filter(run__until__range=(since, until)).order_by("run__until")
    return dict(lines.values("run__until").annotate(sum=Sum(F("total") - F("tips"))).values_list("run__until", "sum"))


def owed_and_paid(day):
    """Up to a day, without tips: (still to pay, paid out)."""
    earned = sum(costs(PayRun.objects.order_by("until").values_list("until", flat=True).first() or day, day).values())
    paid = PayLine.objects.filter(run__status="paid", run__paid_on__lte=day).aggregate(sum=Sum(F("total") - F("tips")))["sum"] or 0
    return earned - paid, paid


def by_run(runs):
    """{run id: (people, total)} of finished runs."""
    found = defaultdict(lambda: (0, 0))
    for line in PayLine.objects.filter(run__in=runs).order_by("run").values("run").annotate(sum=Sum("total"), people=Sum(1)):
        found[line["run"]] = (line["people"], line["sum"])
    return found
