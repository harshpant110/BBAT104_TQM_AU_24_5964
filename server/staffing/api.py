from datetime import timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Annotated, Literal

from django.db.models import Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from ninja import Router, Schema
from pydantic import Field

from money.api import period
from people.access import needs
from people.audit import record
from people.fields import Day, Limited, Moment, Reason, SomePaise, Text
from people.models import Staff
from reports.desk import waiter_figures
from reports.tables import Table, as_pdf, sheet
from restaurant.models import Restaurant
from restaurant.sheets import download
from restaurant.words import rupees

from . import times, wages
from .models import Leave, Pay, PayRun, Planned, Stint

router = Router()
KEEPS, PLANS, PAYS = needs("keep_time"), needs("plan_staff"), needs("pay_wages")
Pause = Annotated[int, Field(ge=0, le=720)]  # minutes


def time_dict(stint):
    return {
        "id": stint.id, "person": stint.person_id, "name": stint.person.full_name, "day": stint.day, "started_at": stint.started_at, "ended_at": stint.ended_at,
        "pause": stint.paused // 60, "on_break": bool(stint.pause_since), "minutes": stint.seconds // 60, "note": stint.note, "added_later": stint.added_later,
    }  # fmt: skip


def shift_dict(shift):
    return {
        "id": shift.id,
        "person": shift.person_id,
        "name": shift.person.full_name,
        "day": shift.day,
        "starts_at": shift.starts_at,
        "ends_at": shift.ends_at,
        "note": shift.note,
    }


def leave_dict(leave):
    return {
        "id": leave.id, "person": leave.person_id, "name": leave.person.full_name, "kind": leave.kind, "kind_name": leave.get_kind_display(), "since": leave.since,
        "until": leave.until, "reason": leave.reason, "status": leave.status, "status_name": leave.get_status_display(), "answer": leave.answer,
    }  # fmt: skip


def people_to_plan():
    people = Staff.objects.filter(is_active=True).select_related("department").order_by("created_at", "id")
    return [{"id": p.id, "name": p.full_name, "role_name": p.get_role_display(), "department": p.department.name if p.department else ""} for p in people]


# ---------------------------------------------------------------- my own work


def my_work(request, since=None, until=None):
    me, today = request.user, Restaurant.current().day_of()
    since, until = period(since or today - timedelta(days=today.weekday()), until)
    mine = {"person": me}
    stint = times.now_in(me)
    figures = waiter_figures(since, until, me) if me.can("take_orders") else []
    came = times.attendance(since, until, me)
    return {
        "since": since, "until": until, "clock": time_dict(stint) if stint else None, "figures": figures[0] if figures else None, "attendance": came[0] if came else None,
        "times": [time_dict(s) for s in Stint.objects.filter(day__range=(since, until), **mine).select_related("person")],
        "shifts": [shift_dict(s) for s in Planned.objects.filter(day__range=(today, today + timedelta(days=30)), **mine).select_related("person")],
        "leave": [leave_dict(one) for one in Leave.objects.filter(until__gte=today - timedelta(days=60), **mine).select_related("person")],
    }  # fmt: skip


@router.get("/my-work", auth=KEEPS)
def read_my_work(request, since: Day | None = None, until: Day | None = None):
    return my_work(request, since, until)


@router.post("/clock/in", auth=KEEPS)
def clock_in(request):
    times.clock_in(request)
    return my_work(request)


class BreakIn(Schema):
    on: bool


@router.post("/clock/break", auth=KEEPS)
def take_break(request, data: BreakIn):
    times.take_break(request, data.on)
    return my_work(request)


class OutIn(Schema):
    ended_at: Moment | None = None  # when they really left, if they forgot


@router.post("/clock/out", auth=KEEPS)
def clock_out(request, data: OutIn):
    times.clock_out(request, data.ended_at)
    return my_work(request)


class TimeIn(Schema):
    started_at: Moment
    ended_at: Moment
    pause: Pause = 0
    note: Reason


@router.post("/my-times", auth=KEEPS)
def add_my_time(request, data: TimeIn):
    times.add_time(request, request.user.id, **data.dict())
    return my_work(request)


class LeaveIn(Schema):
    kind: Literal["yearly", "sick", "unpaid", "other"]
    since: Day
    until: Day
    reason: Limited(300) = ""


@router.post("/my-leave", auth=KEEPS)
def ask_leave(request, data: LeaveIn):
    times.ask_leave(request, **data.dict())
    return my_work(request)


@router.post("/my-leave/{int:leave_id}/take-back", auth=KEEPS)
def take_leave_back(request, leave_id: int):
    times.take_leave_back(request, leave_id)
    return my_work(request)


# ---------------------------------------------------------------- everybody's times


@router.get("/staff-now", auth=PLANS)
def read_staff_now(request):
    return times.in_now()


@router.get("/staff-times", auth=PLANS)
def read_times(request, since: Day | None = None, until: Day | None = None, person: int | None = None):
    since, until = period(since, until)
    found = Stint.objects.filter(day__range=(since, until)).select_related("person")
    leave = Leave.objects.select_related("person")
    if person:
        found, leave = found.filter(person=person), leave.filter(person=person)
    count = found.count()
    return {
        "now": times.in_now(), "people": people_to_plan(), "attendance": [row for row in times.attendance(since, until) if person in (None, row["id"])],
        "times": [time_dict(s) for s in found[:500]], "count": count,
        "waiting": [leave_dict(one) for one in leave.filter(status="waiting").order_by("since")],
        "leave": [leave_dict(one) for one in leave.exclude(status__in=["waiting", "withdrawn"]).filter(since__lte=until, until__gte=since)],
    }  # fmt: skip


@router.get("/staff-performance", auth=PLANS)
def read_performance(request, since: Day | None = None, until: Day | None = None):
    """What each person sold and how long they worked for it. Also those who sold nothing."""
    since, until = period(since, until)
    sold, worked = {row["id"]: row for row in waiter_figures(since, until)}, times.facts(since, until)
    rows = []
    for person in Staff.objects.filter(Q(is_active=True) | Q(pk__in=sold)).order_by("created_at", "id"):
        row, hours = sold.get(person.id, {}), worked[person.id].seconds / 3600
        sales = row.get("sales", 0)
        rows.append(
            {
                "id": person.id,
                "name": person.full_name,
                "orders": row.get("orders", 0),
                "sales": sales,
                "tips": row.get("tips", 0),
                "hours": round(hours, 2),
                "per_hour": round(sales / hours) if hours else None,
            }
        )
    return sorted(rows, key=lambda row: -row["sales"])


class SomeonesTimeIn(TimeIn):
    person: int


@router.post("/staff-times", auth=PLANS)
def add_time(request, data: SomeonesTimeIn):
    return time_dict(times.add_time(request, data.person, **data.dict(exclude={"person"})))


class CorrectionIn(TimeIn):
    ended_at: Moment | None = None  # empty: they are still in


@router.put("/staff-times/{int:stint_id}", auth=PLANS)
def change_time(request, stint_id: int, data: CorrectionIn):
    return time_dict(times.change_time(request, stint_id, **data.dict()))


class ReasonIn(Schema):
    reason: Reason


@router.post("/staff-times/{int:stint_id}/remove", auth=PLANS)
def remove_time(request, stint_id: int, data: ReasonIn):
    times.remove_time(request, stint_id, data.reason)
    return {"removed": True}


@router.get("/leave", auth=PLANS)
def read_leave(request):
    """Every request, the newest first."""
    return [leave_dict(one) for one in Leave.objects.exclude(status="withdrawn").select_related("person").order_by("-id")[:300]]


class AnswerIn(Schema):
    approve: bool
    answer: Text = ""


@router.post("/leave/{int:leave_id}/decide", auth=PLANS)
def decide_leave(request, leave_id: int, data: AnswerIn):
    return leave_dict(times.decide_leave(request, leave_id, data.approve, data.answer))


# ---------------------------------------------------------------- the plan


@router.get("/shifts", auth=PLANS)
def read_shifts(request, since: Day | None = None, until: Day | None = None):
    since, until = period(since, until)
    days = Leave.objects.filter(status="approved", since__lte=until, until__gte=since).select_related("person")
    return {
        "people": people_to_plan(), "leave": [leave_dict(one) for one in days],
        "shifts": [shift_dict(s) for s in Planned.objects.filter(day__range=(since, until)).select_related("person")],
    }  # fmt: skip


class ShiftIn(Schema):
    person: int
    starts_at: Moment
    ends_at: Moment
    note: Text = ""


def plan(request, data, planned_id=None):
    return shift_dict(times.plan(request, data.person, starts_at=data.starts_at, ends_at=data.ends_at, note=data.note, planned_id=planned_id))


@router.post("/shifts", auth=PLANS)
def add_shift(request, data: ShiftIn):
    return plan(request, data)


@router.put("/shifts/{int:planned_id}", auth=PLANS)
def change_shift(request, planned_id: int, data: ShiftIn):
    return plan(request, data, planned_id)


@router.post("/shifts/{int:planned_id}/remove", auth=PLANS)
def remove_shift(request, planned_id: int):
    times.unplan(request, planned_id)
    return {"removed": True}


# ---------------------------------------------------------------- wages


def pay_dict(pay):
    return {
        "kind": pay.kind, "amount": pay.amount, "overtime_after": pay.overtime_after and f"{float(pay.overtime_after):g}", "overtime_factor": f"{float(pay.overtime_factor):g}",
        "grace_minutes": pay.grace_minutes, "missed_costs": pay.missed_costs, "gets_tips": pay.gets_tips, "since": pay.since, "until": pay.until,
    }  # fmt: skip


def run_row(run, sums=(0, 0)):
    return {
        "id": run.id, "since": run.since, "until": run.until, "status": run.status, "status_name": run.get_status_display(), "people": sums[0], "total": sums[1],
        "paid_on": run.paid_on, "way": run.get_way_display() if run.way else "", "reference": run.reference,
    }  # fmt: skip


def run_state(run):
    lines = wages.lines_of(run)
    names = ("facts", "base", "overtime", "unpaid", "late", "tips", "correction", "note", "total")
    return {
        **run_row(run, (len(lines), sum(line["total"] for line in lines))), "tips": run.tips, "tips_taken": wages.tips_of(run.since, run.until),
        "worries": wages.worries(run, lines) if run.status == "draft" else [],
        "lines": [{"person": line["person"].id, "name": line["person"].full_name, "role_name": line["person"].get_role_display(), **{name: line[name] for name in names}} for line in lines],
    }  # fmt: skip


@router.get("/wages", auth=PAYS)
def read_wages(request):
    people = Staff.objects.select_related("pay").order_by("created_at", "id")
    runs = PayRun.objects.all()[:200]
    sums = wages.by_run([run.id for run in runs])
    for run in runs:
        if run.status == "draft":  # what it comes to right now
            lines = wages.lines_of(run)
            sums[run.id] = len(lines), sum(line["total"] for line in lines)
    return {
        "people": [
            {
                "id": p.id,
                "name": p.full_name,
                "role_name": p.get_role_display(),
                "is_active": p.is_active,
                "pay": pay_dict(p.pay) if hasattr(p, "pay") else None,
            }
            for p in people
            if p.is_active or hasattr(p, "pay")
        ],
        "runs": [run_row(run, sums[run.id]) for run in runs],
    }


class PayIn(Schema):
    kind: Literal["month", "hour"]
    amount: SomePaise
    overtime_after: Annotated[Decimal, Field(ge=1, le=24, max_digits=4, decimal_places=2)] | None = None
    overtime_factor: Annotated[Decimal, Field(ge=1, le=5, max_digits=3, decimal_places=2)] = Decimal(1)
    grace_minutes: Annotated[int, Field(ge=0, le=240)] | None = None
    missed_costs: bool = False
    gets_tips: bool = True
    since: Day | None = None
    until: Day | None = None


@router.put("/wages/people/{int:person_id}", auth=PAYS)
def set_pay(request, person_id: int, data: PayIn):
    """What was agreed. It counts for wages that are not finished yet."""
    person = get_object_or_404(Staff, pk=person_id)
    if data.since and data.until and data.since > data.until:
        raise times.Problem(422, "wrong_day", "Check the marked fields.", {"until": "Before the first day."})
    old = Pay.objects.filter(person=person).first()
    pay, _ = Pay.objects.update_or_create(person=person, defaults=data.dict())
    before = f"{rupees(old.amount)} for {'a month' if old.kind == 'month' else 'an hour'}" if old else ""
    record(request, "pay_changed", subject=person, pay=[before, f"{rupees(pay.amount)} for {'a month' if pay.kind == 'month' else 'an hour'}"])
    return pay_dict(pay)


class RunIn(Schema):
    since: Day
    until: Day
    tips: Literal["", "hours", "equal"] = ""


@router.post("/wages/runs", auth=PAYS)
def start_run(request, data: RunIn):
    return run_state(wages.save_run(request, **data.dict()))


@router.get("/wages/runs/{int:run_id}", auth=PAYS)
def read_run(request, run_id: int):
    return run_state(get_object_or_404(PayRun, pk=run_id))


@router.put("/wages/runs/{int:run_id}", auth=PAYS)
def change_run(request, run_id: int, data: RunIn):
    return run_state(wages.save_run(request, run_id=run_id, **data.dict()))


@router.delete("/wages/runs/{int:run_id}", auth=PAYS)
def drop_run(request, run_id: int):
    wages.drop(request, run_id)
    return {"removed": True}


class ExtraIn(Schema):
    kind: Literal[tuple(wages.EXTRAS)]
    amount: Annotated[int, Field(gt=0, le=100_000_000, strict=True)]
    note: Limited(100) = ""


class LineIn(Schema):
    extras: Annotated[list[ExtraIn], Field(max_length=12)]


@router.put("/wages/runs/{int:run_id}/people/{int:person_id}", auth=PAYS)
def correct_line(request, run_id: int, person_id: int, data: LineIn):
    return run_state(wages.correct(request, run_id, person_id, data.dict()["extras"]))


@router.post("/wages/runs/{int:run_id}/finish", auth=PAYS)
def finish_run(request, run_id: int):
    return run_state(wages.finish(request, run_id))


@router.post("/wages/runs/{int:run_id}/reopen", auth=PAYS)
def reopen_run(request, run_id: int, data: ReasonIn):
    return run_state(wages.reopen(request, run_id, data.reason))


class PaidIn(Schema):
    way: Literal["cash", "bank", "upi", "other"]
    paid_on: Day
    reference: Limited(60) = ""


@router.post("/wages/runs/{int:run_id}/pay", auth=PAYS)
def pay_run(request, run_id: int, data: PaidIn):
    return run_state(wages.pay_out(request, run_id, **data.dict()))


# ---------------------------------------------------------------- files

PARTS = [("base", "Pay", 1), ("overtime", "Overtime", 1), ("unpaid", "Days without pay", -1), ("late", "Lateness", -1), ("tips", "Tips", 1)]


@router.get("/wages/runs/{int:run_id}/file.{kind}", auth=PAYS)
def download_run(request, run_id: int, kind: Literal["csv", "xlsx"]):
    run = get_object_or_404(PayRun, pk=run_id)
    rows = [
        [line["person"].full_name, line["person"].get_role_display(), line["facts"]["worked_days"], round(line["facts"]["seconds"] / 3600, 2), round(line["facts"]["overtime_seconds"] / 3600, 2),
         *(line[name] * sign for name, _, sign in PARTS),
         *(sum(one["amount"] * sign for one in line["facts"]["extras"] if one["kind"] == kind) for kind, (_, sign) in wages.EXTRAS.items()),
         line["total"], ", ".join(filter(None, (one["note"] for one in line["facts"]["extras"])))]
        for line in wages.lines_of(run)
    ]  # fmt: skip
    head = [("Person", "text"), ("Role", "text"), ("Days worked", "number"), ("Hours", "number"), ("Hours of overtime", "number"), *((name, "money") for _, name, _ in PARTS),
            *((name, "money") for name, _ in wages.EXTRAS.values()), ("To pay", "money"), ("Note", "text")]  # fmt: skip
    record(request, "report_taken", subject=run, file=kind)
    name = f"wages-{run.since}-to-{run.until}" + ("-draft" if run.status == "draft" else "")
    return download(name, {"Wages": sheet(Table(head, rows))}, kind)


@router.get("/wages/runs/{int:run_id}/payslips/{int:person_id}.pdf", auth=PAYS)
def download_payslip(request, run_id: int, person_id: int):
    run = get_object_or_404(PayRun, pk=run_id)
    line = next((SimpleNamespace(**one) for one in wages.lines_of(run) if one["person"].id == person_id), None)
    if not line:
        raise times.Problem(404, "not_found", "That was not found.")
    facts, restaurant = line.facts, Restaurant.current()
    agreed = f"{rupees(facts['amount'])} for {'a month' if facts['kind'] == 'month' else 'an hour'}"
    worked = [
        ("Agreed pay", agreed), ("Days worked", str(facts["worked_days"])), ("Hours worked", f"{facts['seconds'] / 3600:.2f}"),
        ("Hours of overtime", f"{facts['overtime_seconds'] / 3600:.2f}, paid {facts['overtime_factor']} times"), ("Days of leave", str(facts["leave_days"])),
        ("Days without pay", str(facts["unpaid_days"])), ("Missed shifts", str(facts["missed_days"])), ("Late", f"{facts['late']} times, {facts['late_minutes']} minutes"),
    ]  # fmt: skip
    money = [[name, getattr(line, part) * sign] for part, name, sign in PARTS if getattr(line, part)]
    money += [
        [wages.EXTRAS[one["kind"]][0] + (f": {one['note']}" if one["note"] else ""), one["amount"] * wages.EXTRAS[one["kind"]][1]] for one in facts["extras"]
    ]
    paid = (
        f"Paid on {run.paid_on:%d %b %Y}, {run.get_way_display()}{f', {run.reference}' if run.reference else ''}." if run.status == "paid" else "Not paid yet."
    )
    pay = Table([("Pay", "text"), ("Amount", "money")], money, ["To pay", line.total])
    hours = Table([("Worked", "text"), ("", "text")], [list(row) for row in worked if not row[1].startswith("0")])
    under = f"{restaurant.name}, {line.person.get_role_display()}, {run.since:%d %b %Y} to {run.until:%d %b %Y}"
    response = HttpResponse(as_pdf(f"Payslip of {line.person}", under, restaurant, pay, hours, note=paid), content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="payslip-{run.until}-{person_id}.pdf"'
    response["Cache-Control"] = "private, no-store"
    return response
