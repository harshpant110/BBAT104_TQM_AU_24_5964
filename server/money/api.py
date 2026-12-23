from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import AfterValidator, Field, StringConstraints, model_validator

from people import limits
from people.access import Problem, SignedIn, needs
from people.audit import changes, record
from people.fields import Day, Limited, Paise, Percent, Phone, Reason, SomePaise
from people.models import Staff
from people.permissions import Role
from restaurant.api import read as read_settings
from restaurant.api import save, valid_gstin
from restaurant.models import Restaurant
from restaurant.words import rupees
from service import orders as order_rules
from service.api import CancelLinesIn, order_row, person, ticket_dict
from service.models import Order, Ticket

from . import approvals, bills, pdf, reports, till
from .models import Approval, Bill, DayClose, Method, Refund, Shift

router = Router()
PAGE = 50


class OnTheSpot(Schema):
    """An approver standing at this screen: who, and their PIN. Optional on every request that may need approval."""

    approver_id: int | None = None
    pin: Annotated[str, StringConstraints(max_length=8)] = ""


def with_pin(request, data):
    return approvals.person_with_pin(request, data.approver_id, data.pin)


# ---------------------------------------------------------------- approvals


def approval_dict(a):
    return {
        "id": a.id, "kind": a.kind, "kind_name": a.get_kind_display(), "status": a.status, "summary": a.summary, "amount": a.amount,
        "reason": a.reason, "needs_owner": a.needs_owner, "order_id": a.order_id, "bill_id": a.bill_id,
        "asked_by": person(a.asked_by), "asked_at": a.asked_at,
        "decided_by": person(a.decided_by), "decided_at": a.decided_at, "note": a.note,
    }  # fmt: skip


def outcome(approval):
    """What a screen needs after an action that may have become a request."""
    return approval_dict(approval) if approval else None


ASKS = needs("take_orders", "take_payments", "approve_requests")


@router.get("/approvals", auth=needs("approve_requests"))
def list_approvals(request, status: Literal["waiting", "decided"] = "waiting", page: int = 1):
    found = Approval.objects.select_related("asked_by", "decided_by")
    found = found.filter(status="waiting") if status == "waiting" else found.exclude(status="waiting")
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    me = request.user
    return {
        "approvals": [
            {**approval_dict(a), "can_decide": a.asked_by_id != me.id and (not a.needs_owner or me.role == Role.OWNER)}
            for a in rows[:PAGE]
        ],
        "more": len(rows) > PAGE,
    }


@router.get("/approvals/mine", auth=ASKS)
def list_my_requests(request):
    mine = Approval.objects.filter(asked_by=request.user).select_related("asked_by", "decided_by")[:PAGE]
    return {"approvals": [approval_dict(a) for a in mine]}


class DecisionIn(Schema):
    approve: bool
    note: Limited(300) = ""


@router.post("/approvals/{int:approval_id}/decide", auth=needs("approve_requests"))
def decide(request, approval_id: int, data: DecisionIn):
    return approval_dict(approvals.decide(request, approval_id, data.approve, data.note))


@router.post("/approvals/{int:approval_id}/withdraw", auth=ASKS)
def withdraw(request, approval_id: int):
    return approval_dict(approvals.withdraw(request, approval_id))


@router.get("/approvers", auth=ASKS)
def list_approvers(request):
    """Who could approve on this screen with a PIN."""
    people = Staff.objects.filter(is_active=True).exclude(pin="").exclude(pk=request.user.pk)
    return {"approvers": [{**person(p), "is_owner": p.role == Role.OWNER} for p in people if p.can("approve_requests")]}


class PinIn(Schema):
    password: Annotated[str, StringConstraints(max_length=200)]
    pin: Annotated[str, StringConstraints(pattern=r"^[0-9]{4,8}$")]


@router.post("/me/pin", auth=needs("approve_requests"))
def change_pin(request, data: PinIn):
    key = f"password:{request.user.id}"
    if limits.too_many(key, 5):
        raise Problem(429, "too_many_tries", "Too many tries. Wait 15 minutes, then try again.")
    if not request.user.check_password(data.password):
        limits.count(key)
        raise Problem(400, "wrong_password", "Your password is not right.", {"password": "Not right."})
    approvals.set_pin(request.user, data.pin)
    record(request, "pin_changed")
    return {"saved": True}


class AskToCancelIn(CancelLinesIn, OnTheSpot):
    pass


@router.post("/orders/{int:order_id}/ask-to-cancel", auth=needs("take_orders"))
def ask_to_cancel(request, order_id: int, data: AskToCancelIn):
    """A waiter asks to cancel dishes the kitchen already has."""
    approver = with_pin(request, data)
    with transaction.atomic():
        order = order_rules.order_to_change(request.user, order_id)
        order_rules.refuse_if_billed(order)
        lines = {line.id: line for line in order.lines.exclude(status="cancelled")}
        wanted = data.wanted()
        if any(line_id not in lines or quantity > lines[line_id].quantity for line_id, quantity in wanted.items()):
            raise Problem(409, "line_gone", "Some of these dishes are already cancelled. Look at the order again.")
        dishes = ", ".join(f"{quantity} × {lines[line_id].name}" for line_id, quantity in wanted.items())
        approval = approvals.ask(
            request, Approval.Kind.CANCEL_DISHES, order=order, reason=data.reason, approver=approver,
            summary=f"Cancel {dishes} on {order}"[:300], amount=sum(lines[i].unit_price * q for i, q in wanted.items()),
            details={"dishes": {str(line_id): quantity for line_id, quantity in wanted.items()}},
        )  # fmt: skip
    return outcome(approval)


# ---------------------------------------------------------------- bills


def bill_dict(bill, user):
    """A bill with everything on it. A draft is worked out fresh each time; an issued bill is read as it was written."""
    bill = bills.with_due(Bill.objects.select_related("cashier", "issued_by", "order__table", "order__waiter")).get(pk=bill.pk)
    draft = bill.status == Bill.Status.DRAFT
    if draft:
        lines, result, came_to = bills.work_out_draft(bill)
        off = {d.id: value for d, value in came_to}
        rows = [
            {
                "id": line.id, "name": line.name, "options": line.options, "quantity": line.quantity, "unit_price": line.unit_price,
                "amount": item.amount, "discount": item.discount, "gst_rate": f"{item.rate:.2f}", "status": line.status,
            }
            for line, item in zip(lines, result.items, strict=True)
        ]  # fmt: skip
        figures = {f: getattr(result, f) for f in ("items_total", "discount", "taxable", "service_charge", "rounding", "total")}
        taxes = result.taxes
    else:
        off = {}
        rows = [
            {
                "id": line.id, "name": line.name, "options": line.options, "quantity": line.quantity, "unit_price": line.unit_price,
                "amount": line.amount, "discount": line.discount, "gst_rate": str(line.gst_rate), "status": None,
            }
            for line in bill.lines.all()
        ]  # fmt: skip
        figures = {f: getattr(bill, f) for f in ("items_total", "discount", "taxable", "service_charge", "rounding", "total")}
        taxes = bill.taxes.all()
    hide = user.role == Role.OWNER  # the Owner never sees who the guests are
    order = bill.order
    return {
        "id": bill.id,
        "number": bill.number,
        "status": bill.status,
        "day": bill.day,
        "issued_at": bill.issued_at,
        "cashier": person(bill.cashier),
        "is_mine": bill.cashier_id == user.id,
        "order": {**order_row(order, user)},
        "customer_name": "" if hide else bill.customer_name,
        "customer_phone": "" if hide else bill.customer_phone,
        "customer_gstin": "" if hide else bill.customer_gstin,
        "with_service_charge": bill.with_service_charge,
        "service_charge_percent": f"{Restaurant.current().service_charge_percent:f}",
        "lines": rows,
        "figures": figures,
        "taxes": [{"rate": f"{t.rate:.2f}", "taxable": t.taxable, "cgst": t.cgst, "sgst": t.sgst, "igst": t.igst} for t in taxes],
        "discounts": [
            {
                "id": d.id, "line_id": d.line_id, "on": d.line.name if d.line else "", "percent": d.percent and f"{d.percent:f}",
                "amount": off.get(d.id, 0) if draft else d.taken_off, "reason": d.reason, "by": d.given_by.full_name,
                "approved_by": d.approval.decided_by.full_name if d.approval else "",
            }
            for d in bill.discounts.filter(removed_at__isnull=True).select_related("line", "given_by", "approval__decided_by")
        ],
        "approvals": [approval_dict(a) for a in bill.approvals.select_related("asked_by", "decided_by")],
        "payments": [
            {
                "id": p.id, "method": p.method, "amount": p.amount, "tip": p.tip, "tendered": p.tendered, "reference": p.reference,
                "at": p.at, "by": p.by.full_name,
            }
            for p in bill.payments.select_related("by")
        ],
        "refunds": reports.refund_rows(bill.refunds),
        "received": bill.received,
        "due": 0 if draft or bill.status == Bill.Status.CANCELLED else bill.due,
        "cancel_reason": bill.cancel_reason,
    }  # fmt: skip


SEES_BILLS = needs("take_payments", "see_sales")


@router.get("/billing", auth=needs("take_payments"))
def list_billing(request):
    """Every open order, with where its bill stands. Bill requests come first."""
    orders = Order.objects.filter(status="open").select_related("table", "waiter").prefetch_related("lines")
    live = {b.order_id: b for b in bills.with_due(Bill.objects.filter(order__in=orders).exclude(status="cancelled")).select_related("cashier")}
    rows = []
    for order in orders:
        bill = live.get(order.id)
        rows.append(
            {
                **order_row(order, request.user),
                "bill_asked_at": order.bill_asked_at,
                "bill": bill and {
                    "id": bill.id, "status": bill.status, "number": bill.number, "cashier": bill.cashier.full_name,
                    "is_mine": bill.cashier_id == request.user.id, "due": bill.due, "total": bill.total,
                },
            }
        )  # fmt: skip
    rows.sort(key=lambda r: (not r["bill_asked"] or r["is_billed"], r["bill_asked_at"] or r["opened_at"]))
    return {"orders": rows}


@router.post("/orders/{int:order_id}/bill", auth=needs("take_payments"))
def start_bill(request, order_id: int):
    return bill_dict(bills.start_bill(request, order_id), request.user)


@router.get("/bills", auth=SEES_BILLS)
def list_bills(
    request, status: Literal["", "unpaid", "part_paid", "paid", "discounted", "refunded", "cancelled"] = "", since: Day | None = None, until: Day | None = None,
    text: Limited(60) = "", page: int = 1,
):  # fmt: skip
    found = bills.with_due(Bill.objects.exclude(status="draft")).select_related("order__table", "cashier")
    match status:
        case "cancelled":
            found = found.filter(status="cancelled")
        case "paid":
            found = found.filter(status="issued", due=0)
        case "unpaid":
            found = found.filter(status="issued", due__gt=0)
        case "part_paid":
            found = found.filter(status="issued", due__gt=0, received__gt=0)
        case "discounted":
            found = found.filter(status="issued", discount__gt=0)
        case "refunded":
            found = found.filter(refunded__gt=0)
    if since:
        found = found.filter(day__gte=since)
    if until:
        found = found.filter(day__lte=until)
    if text:
        match = Q(number__icontains=text)
        if request.user.role != Role.OWNER:
            match |= Q(customer_name__icontains=text) | Q(customer_phone__icontains=text)
        if text.lstrip("#").isdecimal() and len(text) < 10:
            match |= Q(order_id=int(text.lstrip("#")))
        found = found.filter(match)
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    return {
        "bills": [
            {
                "id": b.id, "number": b.number, "order_id": b.order_id, "place": b.order.place, "issued_at": b.issued_at,
                "cashier": b.cashier.full_name, "total": b.total, "received": b.received, "due": 0 if b.status == "cancelled" else b.due,
                "discount": b.discount, "refunded": b.refunded,
                "state": "cancelled" if b.status == "cancelled" else "paid" if b.due <= 0 else "part_paid" if b.received else "unpaid",
            }
            for b in rows[:PAGE]
        ],
        "more": len(rows) > PAGE,
    }  # fmt: skip


def readable_bill(bill_id, **where):
    return get_object_or_404(Bill, pk=bill_id, **where)


@router.get("/bills/{int:bill_id}", auth=SEES_BILLS)
def read_bill(request, bill_id: int):
    return bill_dict(readable_bill(bill_id), request.user)


@router.get("/bills/{int:bill_id}/invoice.pdf", auth=SEES_BILLS)
def read_invoice(request, bill_id: int, download: bool = False):
    bill = get_object_or_404(Bill.objects.exclude(status="draft"), pk=bill_id)
    return pdf.invoice(bill, hide_customer=request.user.role == Role.OWNER, download=download)


@router.get("/refunds/{int:refund_id}/credit-note.pdf", auth=SEES_BILLS)
def read_credit_note(request, refund_id: int, download: bool = False):
    refund = get_object_or_404(Refund, pk=refund_id, lowers_bill=True)
    return pdf.credit_note(refund, hide_customer=request.user.role == Role.OWNER, download=download)


@router.get("/kitchen/tickets/{int:ticket_id}/slip.pdf", auth=needs("work_kitchen", "manage_orders"))
def read_slip(request, ticket_id: int):
    return pdf.kitchen_ticket(ticket_dict(get_object_or_404(Ticket, pk=ticket_id)))


@router.post("/bills/{int:bill_id}/take-over", auth=needs("take_payments"))
def take_over(request, bill_id: int):
    return bill_dict(bills.take_over(request, bill_id), request.user)


class DraftIn(Schema):
    customer_name: Limited(120) = ""
    customer_phone: Phone = ""
    customer_gstin: Annotated[Limited(15, to_upper=True), AfterValidator(valid_gstin)] = ""
    with_service_charge: bool = False


@router.put("/bills/{int:bill_id}", auth=needs("take_payments"))
def change_draft(request, bill_id: int, data: DraftIn):
    return bill_dict(bills.change_draft(request, bill_id, data.dict()), request.user)


class DiscountIn(OnTheSpot):
    line_id: int | None = None
    percent: Annotated[Percent, Field(gt=0)] | None = None
    amount: SomePaise | None = None
    reason: Reason

    @model_validator(mode="after")
    def _one_of(self):
        if (self.percent is None) == (self.amount is None):
            raise ValueError("Enter a percentage or an amount.")
        return self


def bill_and_request(request, bill_id, approval):
    return {"bill": bill_dict(readable_bill(bill_id), request.user), "asked": outcome(approval)}


@router.post("/bills/{int:bill_id}/discounts", auth=needs("give_discounts"))
def give_discount(request, bill_id: int, data: DiscountIn):
    approval = bills.give_discount(
        request, bill_id, line_id=data.line_id, percent=data.percent, amount=data.amount, reason=data.reason, approver=with_pin(request, data)
    )
    return bill_and_request(request, bill_id, approval)


@router.post("/bills/{int:bill_id}/discounts/{int:discount_id}/remove", auth=needs("give_discounts"))
def remove_discount(request, bill_id: int, discount_id: int):
    return bill_dict(bills.remove_discount(request, bill_id, discount_id), request.user)


class IssueIn(Schema):
    total: Paise  # what the cashier saw, so a late change to the order cannot slip in


@router.post("/bills/{int:bill_id}/issue", auth=needs("take_payments"))
def issue_bill(request, bill_id: int, data: IssueIn):
    return bill_dict(bills.issue(request, bill_id, data.total), request.user)


class PaymentIn(Schema):
    key: UUID
    method: Method
    amount: SomePaise
    tip: Paise = 0
    tendered: SomePaise | None = None
    reference: Limited(60) = ""


@router.post("/bills/{int:bill_id}/payments", auth=needs("take_payments"))
def take_payment(request, bill_id: int, data: PaymentIn):
    return bill_dict(bills.pay(request, bill_id, **data.dict()), request.user)


class RefundIn(OnTheSpot):
    key: UUID
    method: Method
    amount: SomePaise
    lowers_bill: bool
    reason: Reason


@router.post("/bills/{int:bill_id}/refunds", auth=needs("give_refunds"))
def give_refund(request, bill_id: int, data: RefundIn):
    approval = bills.refund(
        request, bill_id, key=data.key, method=data.method, amount=data.amount, lowers_bill=data.lowers_bill, reason=data.reason,
        approver=with_pin(request, data),
    )  # fmt: skip
    return bill_and_request(request, bill_id, approval)


class CancelBillIn(OnTheSpot):
    reason: Reason


@router.post("/bills/{int:bill_id}/cancel", auth=needs("take_payments", "cancel_bills"))
def cancel_bill(request, bill_id: int, data: CancelBillIn):
    approval = bills.cancel_bill(request, bill_id, data.reason, approver=with_pin(request, data))
    return bill_and_request(request, bill_id, approval)


# ---------------------------------------------------------------- tills


@router.get("/till", auth=needs("take_payments"))
def read_till(request):
    """The cashier's own till, their figures for today, and how earlier counts were judged."""
    user, today = request.user, Restaurant.current().day_of()
    shift = till.my_shift(user)
    earlier = till.shifts_between(today - timedelta(days=30), today).filter(cashier=user, status="closed")[:10]
    return {
        "shift": till.shift_row(shift) if shift else None,
        "today": reports.figures(today, today, by=user),
        "earlier": [till.shift_row(s) for s in earlier],
        "cash_needs_till": Restaurant.current().cash_needs_till,
        "day_closed": till.is_closed(today),
    }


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
    approval = till.move_cash(
        request, key=data.key, is_out=data.is_out, amount=data.amount, reason=data.reason, approver=with_pin(request, data)
    )
    return {"asked": outcome(approval)}


class CountIn(Schema):
    counted: Paise
    note: Limited(300) = ""


@router.post("/till/count", auth=needs("take_payments"))
def count_till(request, data: CountIn):
    return till.shift_row(till.count_till(request, data.counted, data.note))


SEES_TILLS = needs("approve_requests", "see_sales")


def period(since, until):
    today = Restaurant.current().day_of()
    since, until = since or today, until or today
    if since > until:
        raise Problem(422, "bad_dates", "The first day is after the last day.", {"since": "After the last day."})
    if (until - since).days > 750:
        raise Problem(422, "bad_dates", "Choose at most two years.", {"since": "Too long ago."})
    return since, until


@router.get("/tills", auth=SEES_TILLS)
def list_tills(request, since: Day | None = None, until: Day | None = None):
    """Tills still open or waiting for approval, whatever their day, then those of the chosen days."""
    since, until = period(since, until)
    running = Shift.objects.exclude(status="closed").select_related("cashier").prefetch_related("counts__reviewed_by")
    done = till.shifts_between(since, until).filter(status="closed")
    return {
        "running": [{**till.shift_row(s), "can_decide": s.cashier_id != request.user.id} for s in running],
        "closed": [till.shift_row(s) for s in done],
    }


@router.get("/tills/{int:shift_id}/report.pdf", auth=needs("take_payments", "approve_requests", "see_sales"))
def read_till_report(request, shift_id: int, download: bool = False):
    shift = get_object_or_404(Shift, pk=shift_id)
    if shift.cashier_id != request.user.id and not (request.user.can("approve_requests") or request.user.can("see_sales")):
        raise Problem(404, "not_found", "That was not found.")
    return pdf.till_report(till.shift_row(shift), Restaurant.current().name, download=download)


@router.post("/tills/counts/{int:count_id}/decide", auth=needs("approve_requests"))
def review_count(request, count_id: int, data: DecisionIn):
    return till.shift_row(till.review_count(request, count_id, data.approve, data.note))


# ---------------------------------------------------------------- days


def close_dict(closed):
    return {
        "id": closed.id, "day": closed.day, "closed_at": closed.closed_at, "closed_by": closed.closed_by.full_name, "note": closed.note,
        "summary": closed.summary, "reopened_at": closed.reopened_at,
        "reopened_by": closed.reopened_by.full_name if closed.reopened_by else "", "reopen_reason": closed.reopen_reason,
    }  # fmt: skip


@router.get("/days", auth=SEES_TILLS)
def list_days(request):
    """The last 60 days on which anything happened, and whether each is closed."""
    today = Restaurant.current().day_of()
    recent = today - timedelta(days=60)
    active = {today}
    for rows in (Bill.objects.filter(day__gte=recent), Shift.objects.filter(day__gte=recent), Order.objects.filter(day__gte=recent)):
        active |= set(rows.values_list("day", flat=True).distinct())
    closed = set(DayClose.objects.filter(reopened_at__isnull=True, day__gte=recent).values_list("day", flat=True))
    revenue = {row["from"]: row["revenue"] for row in reports.buckets(recent, today, "day")}
    return {
        "today": today,
        "days": [{"day": day, "is_closed": day in closed, "revenue": revenue[day]} for day in sorted(active, reverse=True)],
    }


@router.get("/days/{day}", auth=SEES_TILLS)
def read_day(request, day: Day):
    return {
        "day": day,
        "is_closed": till.is_closed(day),
        "figures": reports.figures(day, day),
        "orders": reports.orders(day, day),
        "discounts": reports.discounts(day, day),
        "refunds": reports.refund_rows(Refund.objects.filter(day=day)),
        "cancelled": reports.cancelled_bills(day, day),
        "tills": [till.shift_row(s) for s in till.shifts_between(day, day)],
        "open": till.what_is_open(day),
        "history": [close_dict(c) for c in DayClose.objects.filter(day=day).select_related("closed_by", "reopened_by")],
        "reopen_asked": Approval.objects.filter(kind="reopen_day", status="waiting", details__day=day.isoformat()).exists(),
    }


class NoteIn(Schema):
    note: Limited(300) = ""


@router.post("/days/{day}/close", auth=needs("close_day"))
def close_day(request, day: Day, data: NoteIn):
    return close_dict(till.close_day(request, day, data.note))


class ReasonIn(Schema):
    reason: Reason


@router.post("/days/{day}/ask-to-reopen", auth=needs("close_day"))
def ask_to_reopen(request, day: Day, data: ReasonIn):
    return outcome(till.ask_to_reopen(request, day, data.reason))


# ---------------------------------------------------------------- reports


@router.get("/reports/sales", auth=needs("see_sales"))
def read_sales(request, since: Day | None = None, until: Day | None = None, step: Literal["day", "week", "month"] = "day"):
    since, until = period(since, until)
    return {
        "since": since,
        "until": until,
        "figures": reports.figures(since, until),
        "steps": reports.buckets(since, until, step),
        "gst": reports.gst_by_rate(since, until),
        "discounts": reports.discounts(since, until),
        "refunds": reports.refund_rows(Refund.objects.filter(day__range=(since, until))),
        "cancelled": reports.cancelled_bills(since, until),
    }


@router.get("/reports/orders", auth=needs("see_sales"))
def read_orders_report(request, since: Day | None = None, until: Day | None = None):
    return reports.orders(*period(since, until))


@router.get("/reports/mine", auth=needs("take_orders"))
def read_my_day(request):
    """A waiter's own day: how many orders, and what the guests ordered."""
    mine = Order.objects.filter(waiter=request.user, day=Restaurant.current().day_of()).exclude(status="cancelled")
    lines = [line for order in mine.prefetch_related("lines") for line in order.lines.all() if line.status != "cancelled"]
    return {"orders": mine.count(), "open": mine.filter(status="open").count(), "sales": sum(line.amount for line in lines)}


# ---------------------------------------------------------------- the Owner's rules


class MoneyRulesIn(Schema):
    cash_needs_till: bool
    refund_limit: Paise
    owner_approves_discount_percent: Percent | None
    owner_approves_refund: Paise | None
    day_starts_at: Annotated[int, Field(ge=0, le=8)]


@router.get("/money-rules", auth=needs("edit_money_rules"))
def read_money_rules(request):
    people = Staff.objects.filter(is_active=True)
    return {
        "rules": read_settings(MoneyRulesIn),
        "people": [
            {
                **person(p), "role_name": p.get_role_display(), "discount_percent_limit": f"{p.discount_percent_limit:.2f}",
                "discount_amount_limit": p.discount_amount_limit,
            }
            for p in people
            if p.can("give_discounts")
        ],
    }  # fmt: skip


@router.put("/money-rules", auth=needs("edit_money_rules"))
def change_money_rules(request, data: MoneyRulesIn):
    save(request, data, "money_rules_changed")
    return read_money_rules(request)


class LimitsIn(Schema):
    discount_percent_limit: Percent
    discount_amount_limit: Paise | None = None


@router.put("/money-rules/people/{int:staff_id}", auth=needs("edit_money_rules"))
@transaction.atomic
def change_limits(request, staff_id: int, data: LimitsIn):
    who = get_object_or_404(Staff.objects.select_for_update(), pk=staff_id, is_active=True)
    if not who.can("give_discounts"):
        raise Problem(409, "no_discounts", f"{who} does not give discounts.")
    fields = ("discount_percent_limit", "discount_amount_limit")
    changed = changes(*({k: f"{v:.2f}" if k == fields[0] else v for k, v in values.items()} for values in (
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


# ---------------------------------------------------------------- what needs your attention


@router.get("/alerts", auth=SignedIn())
def read_alerts(request):
    """What this person should act on now. Each has a key, so a screen can tell new ones from old."""
    user, found = request.user, []

    def add(key, kind, text, to):
        found.append({"key": key, "kind": kind, "text": text, "to": to})

    if user.can("take_orders"):
        for order in Order.objects.filter(waiter=user, status="open").select_related("table").prefetch_related("lines"):
            ready = [line for line in order.lines.all() if line.status == "ready"]
            if ready:
                what = ", ".join(f"{line.quantity} × {line.name}" for line in ready)
                add(f"ready-{max(line.id for line in ready)}-{len(ready)}", "ready", f"{order.place}: {what}", f"/orders/{order.id}")
    if user.can("work_kitchen"):
        new = Ticket.objects.filter(lines__status="new").distinct().select_related("order__table")
        for ticket in new:
            add(f"ticket-{ticket.id}", "ticket", f"KOT {ticket.number}, {ticket.order.place}", "/kitchen")
    if user.can("take_payments"):
        for order in Order.objects.filter(status="open", bill_asked_at__isnull=False, is_billed=False).select_related("table"):
            add(f"bill-{order.id}-{order.bill_asked_at:%H%M%S}", "bill", f"{order.place} asks for the bill", f"/billing/{order.id}")
    if user.can("approve_requests"):
        waiting = Approval.objects.filter(status="waiting").exclude(asked_by=user).select_related("asked_by")
        if user.role != Role.OWNER:
            waiting = waiting.filter(needs_owner=False)
        for a in waiting:
            add(f"approval-{a.id}", "approval", f"{a.asked_by}: {a.summary}", "/approvals")
        for s in Shift.objects.filter(status="counted").exclude(cashier=user).select_related("cashier"):
            add(f"count-{s.id}-{s.counts.count()}", "approval", f"{s} is counted", "/tills")
    recent = timezone.now() - timedelta(minutes=15)
    for a in Approval.objects.filter(asked_by=user, status__in=["approved", "rejected"], decided_at__gt=recent):
        said = "Approved" if a.status == "approved" else "Rejected"
        to = f"/bills/{a.bill_id}" if a.bill_id else f"/orders/{a.order_id}" if a.order_id else "/requests"
        add(f"decided-{a.id}", "decided", f"{said}: {a.summary}" + (f" ({a.note})" if a.note else ""), to)
    mine = till.my_shift(user) if user.can("take_payments") else None
    if mine and mine.status == Shift.Status.RECOUNT:
        last = mine.counts.last()
        add(f"recount-{last.id}", "till", f"Count your till again: {last.review_note}", "/till")
    return {"alerts": found}
