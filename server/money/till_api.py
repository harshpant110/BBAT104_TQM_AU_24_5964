"""Tills, the end of the day, and the rules the Owner sets for money."""

from datetime import timedelta
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from django.db import transaction
from django.db.models import F, Sum
from django.shortcuts import get_object_or_404
from ninja import Router, Schema
from pydantic import Field, StringConstraints, model_validator

from people.access import Problem, needs
from people.audit import changes, record
from people.fields import Day, Limited, Paise, Percent, Reason, SomePaise
from people.models import Staff
from people.permissions import Role
from reports import desk
from restaurant.api import read as read_settings
from restaurant.api import save
from restaurant.models import Restaurant
from restaurant.sheets import download as download_sheet
from restaurant.words import rupees
from service.api import person
from service.models import Order

from . import approvals, bills, pdf, reports, till
from .api import DecisionIn, OnTheSpot, outcome, period, with_pin
from .models import Approval, Bill, DayClose, Refund, Shift

router = Router()


# ---------------------------------------------------------------- tills


@router.get("/till", auth=needs("take_payments"))
def read_till(request):
    """The cashier's own till, their figures for today, and how earlier counts were judged."""
    user, today = request.user, Restaurant.current().day_of()
    shift = till.my_shift(user)
    earlier = till.shifts_between(today - timedelta(days=30), today).filter(cashier=user, status="closed")[:10]
    before = till.handed_to(user)
    return {
        "shift": till.shift_row(shift) if shift else None,
        "open_orders": Order.objects.filter(status="open").count(),
        # Cash that somebody still has to approve before it leaves the drawer
        "asked_out": Approval.objects.filter(till.FROM_TILL, asked_by=user, status="waiting", amount__gt=0).aggregate(sum=Sum("amount"))["sum"] or 0,
        "handed_over": {"from": before.shift.cashier.full_name, "amount": before.counted} if before and not shift else None,
        "open_bills": [
            {"id": b.id, "order_id": b.order_id, "place": b.order.place, "number": b.number, "due": b.due if b.number else 0}
            for b in till.unpaid_bills(user).select_related("order__table")
        ],
        "cashiers": [person(p) for p in Staff.objects.filter(is_active=True).exclude(pk=user.pk) if p.can("take_payments")],
        # What they may do without asking anybody
        "limits": {
            "discount_percent": f"{bills.own_percent(user):f}",
            "discount_amount": user.discount_amount_limit,
            "refund": Restaurant.current().refund_limit,
            "cancel": Restaurant.current().cancel_limit,
        },
        "today": reports.figures(today, today, by=user),
        "earlier": [till.shift_row(s) for s in earlier],
        "cash_needs_till": Restaurant.current().cash_needs_till,
    }


@router.get("/till/today", auth=needs("take_payments"))
def read_today_at_the_till(request):
    """What came in today over all tills, and by this person."""
    today = Restaurant.current().day_of()
    all_, mine, part = reports.figures(today, today), reports.figures(today, today, by=request.user), desk.part_paid()
    settled = Bill.objects.filter(status="issued", order__is_paid=True, day=today)
    taken = [m for m in all_["methods"] if m["is_money"]]
    return {
        "collected": sum(m["taken"] for m in taken), "by_me": sum(m["taken"] for m in mine["methods"] if m["is_money"]),
        "settled": settled.count(), "tax": settled.aggregate(sum=Sum(F("cgst") + F("sgst") + F("igst")))["sum"] or 0,
        "refunds": all_["refunds"], "net": sum(m["taken"] for m in taken) - all_["refunds"]["amount"], "part_paid": part,
        "methods": [{"method": m["method"], "count": m["count"], "amount": m["taken"]} for m in all_["methods"] if m["count"]],
    }  # fmt: skip


class OpenTillIn(Schema):
    opening_cash: Paise


@router.post("/till/open", auth=needs("take_payments"))
def open_till(request, data: OpenTillIn):
    return till.shift_row(till.open_till(request, data.opening_cash))


class CashMoveIn(OnTheSpot):
    key: UUID
    is_out: bool
    amount: SomePaise
    reason: Reason


@router.post("/till/cash", auth=needs("take_payments"))
def move_cash(request, data: CashMoveIn):
    approval = till.move_cash(request, key=data.key, is_out=data.is_out, amount=data.amount, reason=data.reason, approver=with_pin(request, data))
    return {"asked": outcome(approval)}


class CountIn(Schema):
    counted: Paise
    note: Limited(300) = ""
    next_cashier_id: int | None = None  # who takes this drawer over


@router.post("/till/count", auth=needs("take_payments"))
def count_till(request, data: CountIn):
    return till.shift_row(till.count_till(request, data.counted, data.note, data.next_cashier_id))


SEES_TILLS = needs("approve_requests", "see_sales")


@router.get("/tills", auth=SEES_TILLS)
def list_tills(request, since: Day | None = None, until: Day | None = None):
    """Tills still open or waiting for approval, whatever their day, then those of the chosen days."""
    since, until = period(since, until)
    running = till.with_counts(Shift.objects.exclude(status="closed"))
    done = till.shifts_between(since, until).filter(status="closed")
    return {
        "running": [{**till.shift_row(s), "can_decide": s.cashier_id != request.user.id} for s in running],
        "closed": [till.shift_row(s) for s in done],
    }


READS_TILL = needs("take_payments", "approve_requests", "see_sales")


def readable_till(user, shift_id):
    shift = get_object_or_404(Shift, pk=shift_id)
    if shift.cashier_id != user.id and not (user.can("approve_requests") or user.can("see_sales")):
        raise Problem(404, "not_found", "That was not found.")
    return shift


@router.get("/tills/{int:shift_id}/report.pdf", auth=READS_TILL)
def read_till_report(request, shift_id: int, download: bool = False):
    return pdf.answer(pdf.till_report(till.shift_row(readable_till(request.user, shift_id)), Restaurant.current().name), download)


@router.get("/tills/{int:shift_id}/settlement.{kind}", auth=READS_TILL)
def read_settlement(request, shift_id: int, kind: Literal["csv", "xlsx"]):
    shift = readable_till(request.user, shift_id)
    return download_sheet(f"till-{shift.day}-{shift.id}", {"Settlement": till.settlement(shift)}, kind)


@router.post("/tills/counts/{int:count_id}/decide", auth=needs("approve_requests"))
def review_count(request, count_id: int, data: DecisionIn):
    return till.shift_row(till.review_count(request, count_id, data.approve, data.note))


# ---------------------------------------------------------------- days


@router.get("/cash-close", auth=needs("close_day"))
def read_cash_close(request, day: Day | None = None):
    """What one day brought in cash, and the days that were counted already."""
    return {
        "today": (today := Restaurant.current().day_of()),
        "cash": till.cash_of(day or today),
        "closed": list(DayClose.objects.filter(reopened_at=None).order_by("-day").values("day", "expected", "counted")[:60]),
    }


class CloseIn(Schema):
    opening_cash: Paise = 0
    counted: Paise
    note: Limited(300) = ""


@router.post("/cash-close/{day}", auth=needs("close_day"))
def close_day(request, day: Day, data: CloseIn):
    till.close_day(request, day, data.opening_cash, data.counted, data.note)
    return read_cash_close(request, day)


# ---------------------------------------------------------------- reports


@router.get("/reports/refunds-today", auth=needs("see_sales"))
def read_refunds_today(request):
    return reports.refund_rows(Refund.objects.filter(day=Restaurant.current().day_of()))


@router.get("/reports/mine", auth=needs("take_orders"))
def read_my_day(request):
    """A waiter's own day: how many orders, and what the guests ordered."""
    mine = list(Order.objects.filter(waiter=request.user, day=Restaurant.current().day_of()).exclude(status="cancelled").prefetch_related("lines"))
    lines = [line for order in mine for line in order.lines.all() if line.status != "cancelled"]
    running = [order for order in mine if order.status == "open"]
    return {
        "orders": len(mine), "open": len(running), "sales": sum(line.amount for line in lines),
        "dine_in": sum(order.kind == "dine_in" for order in mine), "takeaway": sum(order.kind == "takeaway" for order in mine),
        "settled": sum(order.is_paid for order in mine), "bill_asked": sum(bool(order.bill_asked_at) and not order.is_paid for order in running),
        "served": sum(line.quantity for line in lines if line.status == "served" and not line.is_meal), "guests": sum(order.guests or 0 for order in mine),
    }  # fmt: skip


# ---------------------------------------------------------------- the Owner's rules


class MoneyRulesIn(Schema):
    cash_needs_till: bool
    refund_limit: Paise
    owner_approves_discount_percent: Percent | None
    owner_approves_refund: Paise | None
    owner_approves_prices: bool = False
    most_discount_percent: Percent = Decimal(20)
    discount_needs_reason: bool = True
    cancel_limit: Paise = 0
    owner_approves_expense: Paise | None = None
    expense_limit: Paise = 0
    day_starts_at: Annotated[int, Field(ge=0, le=8)]
    prices_with_gst: bool = False
    online_price_percent: Annotated[Decimal, Field(ge=-90, le=100, max_digits=5, decimal_places=2)] = Decimal(0)
    online_price_amount: Annotated[int, Field(ge=-100_000, le=100_000)] = 0
    upi_address: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^([A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,34})?$")] = ""
    upi_name: Limited(60) = ""

    @model_validator(mode="after")
    def _one_change(self):
        if self.online_price_percent and self.online_price_amount:
            raise ValueError("Choose a percentage or an amount for each dish, not both.")
        return self


@router.get("/money-rules", auth=needs("edit_money_rules"))
def read_money_rules(request):
    people = Staff.objects.filter(is_active=True)
    return {
        "rules": read_settings(MoneyRulesIn),
        "people": [
            {
                **person(p), "role_name": p.get_role_display(), "discount_percent_limit": None if p.discount_percent_limit is None else f"{p.discount_percent_limit:.2f}",
                "discount_amount_limit": p.discount_amount_limit,
            }
            for p in people
            if p.can("give_discounts")
        ],
    }  # fmt: skip


@router.put("/money-rules", auth=needs("edit_money_rules"))
@transaction.atomic
def change_money_rules(request, data: MoneyRulesIn):
    if (
        data.prices_with_gst != Restaurant.objects.select_for_update().get().prices_with_gst
        and Order.objects.filter(status="open").exclude(bills__status="issued").exists()
    ):
        # What was ordered at a price keeps its meaning.
        raise Problem(409, "orders_open", "Orders are still open. Finish them first, then say whether prices have GST inside.")
    save(request, data, "money_rules_changed")
    return read_money_rules(request)


class LimitsIn(Schema):
    discount_percent_limit: Percent | None = None  # empty: the limit of the restaurant
    discount_amount_limit: Paise | None = None


@router.put("/money-rules/people/{int:staff_id}", auth=needs("edit_money_rules"))
@transaction.atomic
def change_limits(request, staff_id: int, data: LimitsIn):
    who = get_object_or_404(Staff.objects.select_for_update(), pk=staff_id, is_active=True)
    fields = ("discount_percent_limit", "discount_amount_limit")
    changed = changes(*({k: f"{v:.2f}" if k == fields[0] and v is not None else v for k, v in values.items()} for values in (
        {f: getattr(who, f) for f in fields}, data.dict())))  # fmt: skip
    if changed:
        who.discount_percent_limit, who.discount_amount_limit = data.discount_percent_limit, data.discount_amount_limit
        who.save(update_fields=list(changed))
        record(request, "discount_limit_changed", subject=who, **changed)
    return read_money_rules(request)


@router.get("/refund-limit", auth=needs("approve_requests"))
def read_refund_limit(request):
    return {"refund_limit": Restaurant.current().refund_limit}


class AskLimitIn(Schema):
    amount: Paise
    reason: Reason


@router.post("/refund-limit/ask", auth=needs("approve_requests"))
@transaction.atomic
def ask_refund_limit(request, data: AskLimitIn):
    if request.user.role == Role.OWNER:
        raise Problem(409, "own_rule", "You can change this limit yourself.")
    now = Restaurant.current().refund_limit
    return outcome(
        approvals.ask(
            request, Approval.Kind.REFUND_LIMIT, reason=data.reason, amount=data.amount, details={"amount": data.amount}, needs_owner=True,
            summary=f"Change the refund limit for cashiers from {rupees(now)} to {rupees(data.amount)}",
        )
    )  # fmt: skip


@approvals.when_approved(Approval.Kind.REFUND_LIMIT)
def change_refund_limit(request, approval):
    Restaurant.objects.filter(pk=1).update(refund_limit=approval.details["amount"])
