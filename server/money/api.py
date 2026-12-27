from datetime import timedelta
from decimal import Decimal
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.db.models import F, Q, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.crypto import salted_hmac
from ninja import Router, Schema
from pydantic import AfterValidator, Field, StringConstraints, model_validator

from people.access import Problem, SignedIn, needs
from people.audit import changes, record
from people.fields import Day, Limited, Paise, Percent, Phone, Reason, SomePaise, Text
from people.models import Staff
from people.permissions import Role
from reports import desk
from reports.watch import news
from restaurant.api import read as read_settings
from restaurant.api import save, valid_gstin
from restaurant.gstin import STATES
from restaurant.models import Restaurant
from restaurant.qr import qr_code
from restaurant.sheets import download as download_sheet
from restaurant.words import rupees, whatsapp
from service import menu
from service import orders as order_rules
from service.api import PRINTS_TICKETS, SEES_ORDERS, CancelLinesIn, ItemIn, OrderIn, TicketIn, order_dict, order_row, person, ticket_dict, tickets_of
from service.bookings import HOLDS, seen_by, unanswered
from service.floor import add_totals
from service.models import Booking, Order, Ticket, TicketTalk
from staffing.times import staff_alerts
from stock.alerts import stock_alerts

from . import approvals, bills, checkout, deposits, online, pdf, reports, till, upi
from .models import BY_HAND, NOT_MONEY, Approval, Bill, DayClose, Method, OnlinePayment, OnlineRefund, Refund, Shift
from .providers import PROVIDERS, Refused, Unclear

router = Router()
PAGE = 50


class OnTheSpot(Schema):
    """An approver standing at this screen: who, and their PIN or password. Optional on every request that may need approval."""

    approver_id: int | None = None
    pin: Annotated[str, StringConstraints(max_length=128)] = ""  # or their password, when they have no PIN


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
        "approvals": [{**approval_dict(a), "can_decide": a.asked_by_id != me.id and (not a.needs_owner or me.role == Role.OWNER)} for a in rows[:PAGE]],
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
    """Who could approve on this screen, with their PIN or, without one, their password."""
    people = Staff.objects.filter(is_active=True, must_change_password=False).exclude(pk=request.user.pk)
    return {"approvers": [{**person(p), "is_owner": p.role == Role.OWNER, "has_pin": bool(p.pin)} for p in people if p.can("approve_requests")]}


class AskToCancelIn(CancelLinesIn, OnTheSpot):
    whole: bool = False  # and the order itself, once nothing is left on it


@router.post("/orders/{int:order_id}/ask-to-cancel", auth=needs("take_orders"))
def ask_to_cancel(request, order_id: int, data: AskToCancelIn):
    """A waiter asks to cancel dishes the kitchen already has. Up to the Owner's limit for one order it happens at once: null."""
    approver = with_pin(request, data)
    with transaction.atomic():
        order = order_rules.order_to_change(request.user, order_id)
        order_rules.refuse_if_billed(order)
        lines = {line.id: line for line in order.lines.filter(part_of=None).exclude(status="cancelled")}
        wanted = data.wanted()
        if any(line_id not in lines or quantity > lines[line_id].quantity for line_id, quantity in wanted.items()):
            raise Problem(409, "line_gone", "Some of these dishes are already cancelled. Look at the order again.")
        dishes = ", ".join(f"{quantity} × {lines[line_id].name}" for line_id, quantity in wanted.items())
        gone = order.lines.filter(status="cancelled", refused=False, part_of=None).exclude(ticket__number=None)
        amount = sum(lines[i].unit_price * q for i, q in wanted.items())
        if sum(line.amount for line in gone) + amount <= Restaurant.current().cancel_limit:
            order_rules.cancel_lines(request, order, wanted, data.reason)
            if data.whole:
                order_rules.end_if_empty(request, order, data.reason)
            return None
        approval = approvals.ask(
            request, Approval.Kind.CANCEL_DISHES, order=order, reason=data.reason, approver=approver,
            summary=f"Cancel {dishes} on {order}"[:300], amount=amount,
            details={"dishes": {str(line_id): quantity for line_id, quantity in wanted.items()}, "whole": data.whole},
        )  # fmt: skip
    return outcome(approval)


@approvals.when_approved(Approval.Kind.MOVE_TABLE)
def move_approved(request, approval):
    """Waiters used to ask for this. Now they do it themselves; requests from before can still be answered."""
    order_rules.put_at_table(request, still_open(approval.order), approval.details["table"])


class AskToHandOverIn(OnTheSpot):
    waiter_id: int
    reason: Reason


@router.post("/orders/{int:order_id}/ask-to-hand-over", auth=needs("take_orders"))
def ask_to_hand_over(request, order_id: int, data: AskToHandOverIn):
    """A waiter asks that someone else looks after an order."""
    approver = with_pin(request, data)
    with transaction.atomic():
        order, waiter = order_rules.order_to_change(request.user, order_id), order_rules.waiter_for(data.waiter_id)
        approval = approvals.ask(
            request, Approval.Kind.HAND_OVER, order=order, reason=data.reason, approver=approver, details={"waiter": waiter.id},
            summary=f"Give {order} to {waiter}",
        )  # fmt: skip
    return outcome(approval)


@approvals.when_approved(Approval.Kind.HAND_OVER)
def hand_over_approved(request, approval):
    order_rules.hand_over(request, still_open(approval.order), approval.details["waiter"], approval.reason)


def still_open(order):
    if order.status != Order.Status.OPEN:
        raise Problem(409, "order_finished", "This order is already finished.")
    return order


@approvals.when_approved(Approval.Kind.PRICE_CHANGE)
def prices_approved(request, approval):
    menu.set_prices({int(dish_id): new for dish_id, new in approval.details["prices"].items()})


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
        figures = {f: getattr(result, f) for f in ("items_total", "discount", "gst_inside", "taxable", "service_charge", "rounding", "total")}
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
        figures = {f: getattr(bill, f) for f in ("items_total", "discount", "gst_inside", "taxable", "service_charge", "rounding", "total")}
        taxes = bill.taxes.all()
    hide, restaurant = user.role == Role.OWNER, Restaurant.current()  # the Owner never sees who the guests are
    order = bill.order
    customer = order.customer if user.can("see_customers") else None
    return {
        "id": bill.id,
        "number": bill.number,
        "status": bill.status,
        "day": bill.day,
        "issued_at": bill.issued_at,
        "paid_offline_at": bill.paid_offline_at,
        "cashier": person(bill.cashier),
        "is_mine": bill.cashier_id == user.id,
        "order": {**order_row(order, user)},
        "customer_name": "" if hide else bill.customer_name,
        "customer_phone": "" if hide else bill.customer_phone,
        "customer_gstin": "" if hide else bill.customer_gstin,
        "customer_firm": "" if hide else bill.customer_firm,
        "customer_state": "" if hide else STATES.get(bill.customer_gstin[:2], ""),
        "customer": customer and not customer.erased_at and {
            "id": customer.id, "name": customer.name, "points": customer.points, "worth": customer.points * restaurant.point_worth, "credit": customer.credit,
        } or None,
        "with_service_charge": bill.with_service_charge,
        "service_charge_percent": f"{restaurant.service_charge_percent:f}",
        "service_charge_amount": restaurant.service_charge_amount,
        "on_account_at": bill.on_account_at,
        "lines": rows,
        "figures": figures,
        "taxes": [{"rate": f"{t.rate:.2f}", "taxable": t.taxable, "cgst": t.cgst, "sgst": t.sgst, "igst": t.igst} for t in taxes],
        "discounts": [
            {
                "id": d.id, "line_id": d.line_id, "on": d.line.name if d.line else "", "percent": d.percent and f"{d.percent:f}",
                "amount": off.get(d.id, 0) if draft else d.taken_off, "reason": d.reason, "by": d.given_by.full_name if d.given_by else "",
                "is_offer": bool(d.offer),
                "approved_by": d.approval.decided_by.full_name if d.approval else "",
            }
            for d in bill.discounts.filter(removed_at__isnull=True).select_related("line", "given_by", "approval__decided_by", "voucher", "happy_hour")
        ],
        "approvals": [approval_dict(a) for a in bill.approvals.select_related("asked_by", "decided_by")],
        "payments": [
            {
                "id": p.id, "method": p.method, "amount": p.amount, "tip": p.tip, "tendered": p.tendered, "reference": p.reference,
                "at": p.at, "by": bills.name_of(p.by),
            }
            for p in bill.payments.select_related("by")
        ],
        "refunds": reports.refund_rows(bill.refunds),
        "online_refunds": [online_refund_dict(r) for r in OnlineRefund.objects.filter(Q(refund=None) | Q(status="failed"), online__payment__bill=bill)],
        "deposit": deposits.held_for(order),
        "has_upi": bool(restaurant.upi_address),
        "online_open": bill.order.online_payments.filter(status="open").exists(),
        "received": bill.received,
        "due": 0 if draft or bill.status == Bill.Status.CANCELLED else bill.due,
        "is_void": bill.cancelled_at is not None,
        "cancel_reason": bill.cancel_reason,
    }  # fmt: skip


SEES_BILLS = needs("take_payments", "see_sales")


@router.get("/billing", auth=needs("take_payments", "take_orders"))
def list_billing(request):
    """Every order that is not paid yet, with where its bill stands. Bill requests come first. A waiter gets their own."""
    unpaid = Q(status="open") | Q(status="closed", is_billed=True, is_paid=False)
    orders = order_rules.visible_orders(request.user).filter(unpaid).select_related("table", "waiter").prefetch_related("lines")
    live = {b.order_id: b for b in bills.with_due(Bill.objects.filter(order__in=orders).exclude(status="cancelled")).select_related("cashier")}
    rows = []
    for order in add_totals(list(orders)):
        bill = live.get(order.id)
        rows.append(
            {
                **order_row(order, request.user),
                "bill": bill and {
                    "id": bill.id, "status": bill.status, "number": bill.number, "cashier": bills.name_of(bill.cashier),
                    "is_mine": bill.cashier_id == request.user.id, "due": bill.due, "total": bill.total, "received": bill.received,
                },
            }
        )  # fmt: skip
    rows.sort(key=lambda r: (not r["bill_asked"] or r["is_billed"], r["bill_asked_at"] or r["opened_at"]))
    return {"orders": rows}


HISTORY = 500


@router.get("/orders/history", auth=SEES_ORDERS)
def list_history(request, of: Literal["", *order_rules.OF] = "", since: Day | None = None, until: Day | None = None, text: Limited(60) = ""):
    """Paid and cancelled orders with their sums: of the last seven days, or of the days asked for."""
    since = since or until or Restaurant.current().day_of() - timedelta(days=6)
    found = order_rules.search_orders(request.user, of=of, since=since, until=until, text=text).filter(Q(is_paid=True) | Q(status="cancelled"))
    orders = list(found.order_by("-opened_at")[: HISTORY + 1])
    sums = {b.order_id: b for b in Bill.objects.filter(order__in=orders).exclude(status="draft").order_by("id")}
    rows = []
    for order in add_totals(orders[:HISTORY]):
        bill = sums.get(order.id)
        rows.append(
            {
                **order_row(order, request.user),
                "bill": bill and {
                    "id": bill.id, "number": bill.number, "is_void": bill.cancelled_at is not None, "subtotal": bill.items_total, "discount": bill.discount,
                    "gst": bill.cgst + bill.sgst + bill.igst, "total": bill.total,
                },
            }
        )  # fmt: skip
    return {"orders": rows, "more": len(orders) > HISTORY}


@router.get("/orders/{int:order_id}/sums", auth=SEES_ORDERS)
def read_sums(request, order_id: int):
    """What the order comes to now, with the tax in it. Its bill, or the one it would get."""
    order = get_object_or_404(order_rules.visible_orders(request.user), pk=order_id)
    bill = order.bills.exclude(status="cancelled").first() or Bill(order=order)
    figures = checkout.figures(bill if bill.number else bills.work_out_draft(bill)[1])
    return {
        "items_total": figures["items_total"],
        "discount": figures["discount"],
        "tax": figures["cgst"] + figures["sgst"] + figures["igst"],
        "service_charge": figures["service_charge"],
        "total": figures["total"],
    }


@router.get("/orders/{int:order_id}/bill", auth=SEES_BILLS)
def read_order_bill(request, order_id: int):
    bill = Bill.objects.filter(order_id=order_id).exclude(status="cancelled").first()
    return {"bill": bill and bill_dict(bill, request.user)}


@router.post("/orders/{int:order_id}/bill", auth=needs("take_payments"))
def start_bill(request, order_id: int):
    return bill_dict(bills.start_bill(order_id, request.user), request.user)


@router.get("/bills", auth=SEES_BILLS)
def list_bills(
    request, status: Literal["", "unpaid", "part_paid", "paid", "discounted", "refunded", "cancelled"] = "", since: Day | None = None, until: Day | None = None,
    of: Literal["", *order_rules.OF] = "", text: Limited(60) = "", page: int = 1,
):  # fmt: skip
    found = bills.with_due(Bill.objects.exclude(status="draft")).select_related("order__table", "cashier")
    if of:
        found = found.filter(order__in=Order.objects.filter(order_rules.OF[of]))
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
        match |= Q(order__number__icontains=text.lstrip("#"))
        found = found.filter(match)
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    return {
        "bills": [
            {
                "id": b.id, "number": b.number, "order_id": b.order_id, "place": b.order.place, "source": b.order.source, "issued_at": b.issued_at,
                "cashier": bills.name_of(b.cashier), "total": b.total, "received": b.received, "due": 0 if b.status == "cancelled" else b.due,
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


@router.get("/bills/{int:bill_id}/invoice.pdf", auth=needs("take_payments", "see_sales", "take_orders"))
def read_invoice(request, bill_id: int, download: bool = False):
    """A waiter hands out the bills of their own orders."""
    found = Bill.objects.exclude(status="draft")
    if not (request.user.can("take_payments") or request.user.can("see_sales")):
        found = found.filter(order__in=order_rules.visible_orders(request.user))
    bill = get_object_or_404(found, pk=bill_id)
    return pdf.answer(pdf.invoice(bill, hide_customer=request.user.role == Role.OWNER), download)


@router.get("/orders/{int:order_id}/so-far.pdf", auth=needs("take_orders", "watch_service", "manage_orders", "handle_guest_orders", "take_payments"))
def read_so_far(request, order_id: int):
    """For guests who want to see the sums while their order is still open."""
    seen = Order.objects.all() if request.user.can("take_payments") else order_rules.visible_orders(request.user)
    order = get_object_or_404(seen.filter(status="open", is_billed=False), pk=order_id)
    return pdf.answer(pdf.so_far(order))


@router.get("/refunds/{int:refund_id}/credit-note.pdf", auth=SEES_BILLS)
def read_credit_note(request, refund_id: int, download: bool = False):
    refund = get_object_or_404(Refund, pk=refund_id, lowers_bill=True)
    return pdf.answer(pdf.credit_note(refund, hide_customer=request.user.role == Role.OWNER), download)


@router.get("/kitchen/tickets/{int:ticket_id}/slip.pdf", auth=PRINTS_TICKETS)
def read_slip(request, ticket_id: int):
    return pdf.answer(pdf.kitchen_ticket(ticket_dict(get_object_or_404(tickets_of(request.user), pk=ticket_id))))


@router.post("/bills/{int:bill_id}/take-over", auth=needs("take_payments"))
def take_over(request, bill_id: int):
    return bill_dict(bills.take_over(request, bill_id), request.user)


class DraftIn(Schema):
    customer_name: Limited(120) = ""
    customer_phone: Phone = ""
    customer_gstin: Annotated[Limited(15, to_upper=True), AfterValidator(valid_gstin)] = ""
    customer_firm: Limited(120) = ""
    with_service_charge: bool = True


@router.put("/bills/{int:bill_id}", auth=needs("take_payments"))
def change_draft(request, bill_id: int, data: DraftIn):
    return bill_dict(bills.change_draft(request, bill_id, data.dict()), request.user)


class DiscountIn(OnTheSpot):
    line_id: int | None = None
    percent: Annotated[Percent, Field(gt=0)] | None = None
    amount: SomePaise | None = None
    reason: Text = ""  # whether it may stay empty is one of the money rules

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


@router.post("/bills/{int:bill_id}/discounts/{int:discount_id}/remove", auth=needs("give_discounts", "take_payments"))
def remove_discount(request, bill_id: int, discount_id: int):
    return bill_dict(bills.remove_discount(request, bill_id, discount_id), request.user)


VoucherCode = Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[A-Za-z0-9_-]{3,24}$")]


class VoucherIn(Schema):
    code: VoucherCode


@router.post("/bills/{int:bill_id}/voucher", auth=needs("take_payments"))
def enter_voucher(request, bill_id: int, data: VoucherIn):
    return bill_dict(bills.enter_voucher(request, bill_id, data.code), request.user)


class IssueIn(Schema):
    total: Paise  # what the cashier saw, so a late change to the order cannot slip in


@router.post("/bills/{int:bill_id}/issue", auth=needs("take_payments"))
def issue_bill(request, bill_id: int, data: IssueIn):
    return bill_dict(bills.issue(request, bill_id, data.total), request.user)


class PaymentIn(Schema):
    key: UUID
    method: Literal[tuple(BY_HAND + NOT_MONEY)]
    amount: SomePaise
    tip: Paise = 0
    tendered: SomePaise | None = None
    reference: Limited(60) = ""
    gift_code: Limited(40) = ""


@router.post("/bills/{int:bill_id}/payments", auth=needs("take_payments"))
def take_payment(request, bill_id: int, data: PaymentIn):
    return bill_dict(bills.pay(request, bill_id, **data.dict()), request.user)


@router.get("/bills/{int:bill_id}/upi-code", auth=needs("take_payments"))
def read_upi_code(request, bill_id: int, amount: Annotated[int, Field(gt=0, le=100_000_000)]):
    """The code for what one guest pays now: a part of the bill, or the bill with a tip."""
    return {"upi": upi.code(amount, str(get_object_or_404(Bill, pk=bill_id, status=Bill.Status.ISSUED)))}


class OneDiscountIn(Schema):
    line_id: int | None = None
    percent: Annotated[Percent, Field(gt=0)] | None = None
    amount: SomePaise | None = None

    @model_validator(mode="after")
    def _one_of(self):
        if (self.percent is None) == (self.amount is None):
            raise ValueError("Enter a percentage or an amount.")
        return self


class CheckoutIn(OnTheSpot):
    discounts: Annotated[list[OneDiscountIn], Field(max_length=200)] = []
    reason: Text = ""
    voucher: VoucherCode | Literal[""] = ""
    with_service_charge: bool = True
    payments: Annotated[list[PaymentIn], Field(max_length=4)] = []
    total: Paise = 0  # what the cashier saw


@router.get("/orders/{int:order_id}/checkout", auth=needs("take_payments"))
def read_checkout(request, order_id: int):
    order = get_object_or_404(Order.objects.select_related("customer", "table", "waiter"), pk=order_id)
    asked = Approval.objects.filter(bill__order=order, kind="discount").select_related("asked_by", "decided_by").first()
    return {"order": order_dict(order, request.user), **checkout.around(order, request.user), "asked": outcome(asked)}


@router.post("/orders/{int:order_id}/checkout/look", auth=needs("take_payments"))
def look_at_checkout(request, order_id: int, data: CheckoutIn):
    return checkout.look(request, order_id, data.dict())


@router.post("/orders/{int:order_id}/checkout", auth=needs("take_payments"))
def finish_checkout(request, order_id: int, data: CheckoutIn):
    """The bill is issued and paid in one step. Without payments it is only issued."""
    payments = [payment.dict() for payment in data.payments]
    bill = checkout.finish(request, order_id, data.dict(), payments, data.total, approver=with_pin(request, data))
    return bill_dict(bill, request.user)


@router.get("/orders/{int:order_id}/online", auth=needs("take_payments"))
def read_online(request, order_id: int):
    """Whether this order can be paid on the provider's page, and what became of the last page."""
    order = get_object_or_404(Order, pk=order_id)
    online.look_again(order)
    provider, page = online.is_ready() and online.current(), order.online_payments.first()
    return {
        "provider": provider.label if provider else "", "is_test": bool(provider) and not provider.is_live,
        "page": page and {"method": page.method, "amount": page.amount, "status": page.status, "problem": page.problem, "url": page.page_url, "qr": qr_code(page.page_url)},
    }  # fmt: skip


class OnlineIn(Schema):
    method: Literal["upi", "card"]


@router.post("/orders/{int:order_id}/online", auth=needs("take_payments"))
def open_online(request, order_id: int, data: OnlineIn):
    """Opens the provider's page here at the till, for the guest's phone. The money counts once the provider confirms it."""
    from guests.orders import bill_link

    with transaction.atomic():
        order = get_object_or_404(Order.objects.select_for_update(of=("self",)), pk=order_id)
        bill = bills.start_bill(order.id, request.user)
        online.start_page(request, order, data.method, f"{settings.PUBLIC_URL}/bill/{quote(bill_link(bill.id))}", person=request.user)
    return read_online(request, order_id)


@router.get("/orders/{int:order_id}/upi-code", auth=needs("take_payments"))
def read_order_upi_code(request, order_id: int, amount: Annotated[int, Field(gt=0, le=100_000_000)]):
    return {"upi": upi.code(amount, str(get_object_or_404(Order, pk=order_id)))}


@router.post("/bills/{int:bill_id}/pay-later", auth=needs("take_payments"))
def pay_later(request, bill_id: int):
    return bill_dict(bills.pay_later(request, bill_id), request.user)


@router.get("/owed", auth=SEES_BILLS)
def list_owed(
    request, state: Literal["", "unpaid", "part_paid", "paid"] = "", since: Day | None = None, until: Day | None = None
):  # fmt: skip
    """Who owes money, with their bills, the largest amount first. Bills of guests nobody knows are not here. The Owner sees the amounts without names."""
    known = Q(order__customer__isnull=False) | ~Q(customer_name="") | ~Q(customer_phone="")
    found = bills.with_due(Bill.objects.filter(known, status="issued")).select_related("order__table", "order__customer").prefetch_related("payments")
    match state:
        case "paid":
            found = found.filter(due__lte=0)
        case "part_paid":
            found = found.filter(due__gt=0, received__gt=0)
        case "unpaid":
            found = found.filter(due__gt=0, received__lte=0)
        case _:
            found = found.filter(due__gt=0)
    if since:
        found = found.filter(day__gte=since)
    if until:
        found = found.filter(day__lte=until)
    hide = request.user.role == Role.OWNER
    people, restaurant = {}, Restaurant.current().name
    # Of what is owed the oldest first, of what was paid the newest.
    for b in found.order_by("-id" if state == "paid" else "id")[:2000]:
        name, phone = (
            b.customer_name or (b.order.customer.name if b.order.customer else ""),
            b.customer_phone or (b.order.customer.phone if b.order.customer else ""),
        )
        who = "".join(c for c in phone if c.isdigit())[-10:] or name.lower()
        # The same guest has the same key in every answer, and the key says nothing about them.
        one = people.setdefault(who, {"key": salted_hmac("owed", who).hexdigest()[:16], "name": "", "phone": "", "owed": 0, "bills": []})
        if not hide:
            one["name"], one["phone"] = name or one["name"], phone or one["phone"]
        one["owed"] += b.due
        text = f"Hello {name or 'there'}, a friendly reminder from {restaurant}: {rupees(b.due)} of bill {b.number} is still due. Please pay when you can. Thank you!"
        one["bills"].append(
            {
                "id": b.id, "number": b.number, "day": b.day, "order_id": b.order_id, "kind": b.order.kind, "total": b.total, "received": b.received, "due": b.due,
                "reminder": whatsapp(phone, text) if phone and b.due > 0 and not hide else "",
                "payments": [{"id": p.id, "at": p.at, "method": p.method, "amount": p.amount} for p in b.payments.all()],
            }
        )  # fmt: skip
    rows = sorted(people.values(), key=lambda one: -one["owed"])
    return {"owed": sum(one["owed"] for one in rows), "people": rows}


class QuickIn(OrderIn, TicketIn):
    """A whole order in one go. Without a method it is only sent, and a cashier takes the payment later."""

    method: Literal["", "upi", "card"] = ""  # never cash here
    reference: Limited(60) = ""
    total: Paise = 0  # what the screen showed
    customer_id: int | None = None


@router.post("/quick-orders", auth=needs("take_orders"))
@transaction.atomic
def order_quickly(request, data: QuickIn):
    """Opens a table or a takeaway, sends the dishes, and takes the payment: all of it or nothing, and only once per key."""
    if data.method and not request.user.can("take_payments"):
        raise Problem(403, "not_allowed", "A cashier takes the payment.")
    if data.customer_id and not request.user.can("see_customers"):
        raise Problem(403, "not_allowed", "Your role does not allow this.")
    order = order_rules.open_order(request, **data.dict(include=set(OrderIn.model_fields)))
    bill = order.bills.exclude(status="cancelled").first()
    if order.status == "open" and not bill:
        if data.customer_id:
            from regulars import records

            records.give_order(order.id, data.customer_id)
        order_rules.send_to_kitchen(request, order.id, items=data.items, **data.sending())
        if data.method:
            bill = bills.issue(request, bills.start_bill(order.id, request.user).id, data.total)
            bill = bills.pay(request, bill.id, key=data.key, method=data.method, amount=bill.total, reference=data.reference)
    return {"order": order_dict(order, request.user), "bill": bill_dict(bill, request.user) if bill else None}


class BasketIn(Schema):
    items: list[ItemIn] = Field(min_length=1, max_length=100)


@router.post("/quick-orders/sum", auth=needs("take_orders"))
@transaction.atomic
def add_up(request, data: BasketIn):
    """What picked dishes come to, worked out exactly like the bill later."""
    sums = bills.work_out_with(order_rules.priced_lines(data.items), bills.happy_now())[1]
    return {
        "items_total": sums.items_total, "discount": sums.discount, "gst_inside": sums.gst_inside, "gst": sums.tax("cgst") + sums.tax("sgst") + sums.tax("igst"),
        "service_charge": sums.service_charge, "rounding": sums.rounding,
        "total": sums.total, "upi": upi.code(sums.total, f"Order at {Restaurant.current().name}"),
    }  # fmt: skip


class RefundIn(OnTheSpot):
    key: UUID
    method: Method
    amount: SomePaise
    lowers_bill: bool
    as_credit: bool = False  # it stays here as store credit of the customer
    reason: Reason


@router.post("/bills/{int:bill_id}/refunds", auth=needs("give_refunds"))
def give_refund(request, bill_id: int, data: RefundIn):
    approval = bills.refund(
        request, bill_id, key=data.key, method=data.method, amount=data.amount, lowers_bill=data.lowers_bill, reason=data.reason, as_credit=data.as_credit,
        approver=with_pin(request, data),
    )  # fmt: skip
    return bill_and_request(request, bill_id, approval)


class CancelBillIn(OnTheSpot):
    reason: Reason


@router.post("/bills/{int:bill_id}/cancel", auth=needs("take_payments", "cancel_bills"))
def cancel_bill(request, bill_id: int, data: CancelBillIn):
    approval = bills.cancel_bill(request, bill_id, data.reason, approver=with_pin(request, data))
    return bill_and_request(request, bill_id, approval)


# ---------------------------------------------------------------- deposits for bookings

KEEPS_BOOKINGS = needs("manage_bookings")


def deposit_and_request(booking_id, approval=None):
    booking = get_object_or_404(deposits.with_deposits(Booking.objects), pk=booking_id)
    waiting = Approval.objects.filter(kind=Approval.Kind.DEPOSIT, status="waiting", details__booking=booking_id).select_related("asked_by", "decided_by")
    return {"deposit": deposits.deposit_dict(booking), "waiting": [approval_dict(a) for a in waiting], "asked": outcome(approval)}


@router.get("/bookings/{int:booking_id}/deposit", auth=KEEPS_BOOKINGS)
def read_deposit(request, booking_id: int):
    return deposit_and_request(booking_id)


class AskDepositIn(Schema):
    amount: Paise


@router.put("/bookings/{int:booking_id}/deposit", auth=KEEPS_BOOKINGS)
def ask_for_deposit(request, booking_id: int, data: AskDepositIn):
    deposits.ask_for(request, booking_id, data.amount)
    return deposit_and_request(booking_id)


class DepositIn(Schema):
    key: UUID
    method: Literal[tuple(BY_HAND)]
    amount: SomePaise
    reference: Limited(60) = ""


@router.post("/bookings/{int:booking_id}/deposit/payments", auth=KEEPS_BOOKINGS)
def take_deposit(request, booking_id: int, data: DepositIn):
    deposits.take(request, booking_id, **data.dict())
    return deposit_and_request(booking_id)


class DepositOnIn(Schema):
    order_id: int


@router.post("/bookings/{int:booking_id}/deposit/apply", auth=KEEPS_BOOKINGS)
def apply_deposit(request, booking_id: int, data: DepositOnIn):
    deposits.put_on(request, booking_id, data.order_id)
    return deposit_and_request(booking_id)


class DepositBackIn(OnTheSpot):
    key: UUID
    method: Literal[tuple(BY_HAND)]
    amount: SomePaise
    reason: Reason


@router.post("/bookings/{int:booking_id}/deposit/refunds", auth=needs("give_refunds"))
def give_deposit_back(request, booking_id: int, data: DepositBackIn):
    get_object_or_404(seen_by(request.user), pk=booking_id)
    approval = deposits.give_back(
        request, booking_id, key=data.key, method=data.method, amount=data.amount, reason=data.reason, approver=with_pin(request, data)
    )
    return deposit_and_request(booking_id, approval)


# ---------------------------------------------------------------- online payments


def online_refund_dict(r):
    return {"id": r.id, "amount": r.amount, "status": r.status, "status_name": r.get_status_display(), "problem": r.problem, "reason": r.reason, "at": r.at}


def online_dict(p):
    return {
        "id": p.id, "key": p.key, "order_id": p.order_id, "place": p.order.place, "bill_id": p.payment and p.payment.bill_id,
        "bill": p.payment.bill.number if p.payment else "", "provider": PROVIDERS[p.provider].label, "is_live": p.is_live,
        "method": p.get_method_display(), "amount": p.amount, "status": p.status, "status_name": p.get_status_display(), "made_at": p.made_at,
        "paid_at": p.paid_at, "paid_amount": p.paid_amount, "paid_ref": p.paid_ref, "problem": p.problem,
        "solved_by": bills.name_of(p.solved_by) if p.solved_by else "", "solved_note": p.solved_note,
        "refunds": [online_refund_dict(r) for r in p.refunds.all()],
    }  # fmt: skip


@router.get("/online-payments", auth=needs("take_payments", "see_sales"))
def list_online_payments(request, status: Literal["", "open", "paid", "closed", "odd", "returned"] = "", text: Limited(60) = "", page: int = 1):
    """Payments that need a look come first."""
    rows = OnlinePayment.objects.select_related("order__table", "payment__bill", "solved_by").prefetch_related("refunds")
    if status:
        rows = rows.filter(status=status)
    if text:
        match = Q(paid_ref__icontains=text) | Q(key__iexact=text) | Q(payment__bill__number__icontains=text)
        rows = rows.filter(match | Q(order__number__icontains=text.lstrip("#")))
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    found = list(rows[start : start + PAGE + 1])
    odd = OnlinePayment.objects.filter(status="odd", solved_by=None).select_related("order__table", "payment__bill", "solved_by")
    refused = [
        {
            "id": r.id, "amount": r.amount, "provider": PROVIDERS[r.online.provider].label, "provider_ref": r.provider_ref, "problem": r.problem, "at": r.at,
            "order_id": r.online.order_id, "place": r.online.order.place, "is_counted": bool(r.refund_id),
        }
        for r in OnlineRefund.objects.filter(status="failed", solved_by=None).select_related("online__order__table")
    ]  # fmt: skip
    return {
        "refused": refused,
        "odd": [online_dict(p) for p in odd.prefetch_related("refunds")],
        "payments": [online_dict(p) for p in found[:PAGE]],
        "more": len(found) > PAGE,
    }


@router.post("/online-payments/{int:page_id}/ask", auth=needs("take_payments"))
def ask_provider(request, page_id: int):
    """Asks the provider now, for a guest who is standing at the counter."""
    return online_dict(online.settle(get_object_or_404(OnlinePayment, pk=page_id).id))


class SolveIn(Schema):
    give_back: bool
    note: Reason


SETTLES = needs("give_refunds", "edit_money_rules")


@router.post("/online-payments/{int:page_id}/solve", auth=SETTLES)
def solve_odd(request, page_id: int, data: SolveIn):
    return online_dict(online.settle_odd(request, page_id, data.give_back, data.note))


class NoteIn(Schema):
    note: Reason


@router.post("/online-refunds/{int:refund_id}/solve", auth=SETTLES)
@transaction.atomic
def solve_refused_refund(request, refund_id: int, data: NoteIn):
    """Somebody checked it at the provider. Moves no money."""
    row = get_object_or_404(OnlineRefund.objects.select_for_update(of=("self",)).select_related("online__order"), pk=refund_id)
    if row.status != "failed" or row.solved_by_id:
        raise Problem(409, "already_decided", "This was already settled.")
    row.solved_by, row.solved_note = request.user, data.note
    row.save(update_fields=["solved_by", "solved_note"])
    record(request, "online_refund_solved", subject=row.online.order, reason=data.note, amount=rupees(row.amount))
    return {}


def provider_state():
    restaurant = Restaurant.current()
    saved = {(k.provider, k.is_live): k for k in online.ProviderKeys.objects.all()}
    return {
        "provider": restaurant.payment_provider,
        "is_live": restaurant.payments_are_live,
        "is_ready": online.is_ready(),
        "practice_server": settings.PRACTICE_PAYMENTS,
        "address": f"{settings.PUBLIC_URL}/api/pay/message/",
        "providers": [
            {
                "code": code, "name": kind.label, "fields": [{"code": field, "name": label, "hint": kind.hints.get(field, "")} for field, label in kind.fields.items()],
                "how": kind.how, "limits": kind.limits, "docs": kind.docs,
                **{
                    side: {"saved": bool(saved.get((code, live))), "checked_at": saved[code, live].checked_at if (code, live) in saved else None}
                    for side, live in (("test", False), ("live", True))
                },
            }
            for code, kind in PROVIDERS.items()
            if kind.fields or settings.PRACTICE_PAYMENTS
        ],
        "others": restaurant.other_gateways,
    }  # fmt: skip


OWNER_MONEY = needs("edit_money_rules")


@router.get("/payment-provider", auth=OWNER_MONEY)
def read_provider(request):
    """Which provider is connected. Saved keys are never shown again."""
    return provider_state()


def accepted(provider):
    """Asks the provider whether it knows these keys."""
    try:
        provider.check()
    except Refused as why:
        raise Problem(409, "keys_refused", f"{provider.label} did not accept these keys: {why}") from None
    except Unclear:
        raise Problem(503, "provider_silent", f"{provider.label} does not answer at the moment. Nothing was changed. Try again soon.") from None


class KeysIn(Schema):
    provider: Literal[tuple(code for code, kind in PROVIDERS.items() if kind.fields)]
    is_live: bool
    keys: dict[str, Limited(300, 1)]


@router.put("/payment-provider/keys", auth=OWNER_MONEY)
@transaction.atomic
def save_provider_keys(request, data: KeysIn):
    """Saves a set of keys after the provider accepted them."""
    kind, before = PROVIDERS[data.provider], online.provider_for(data.provider, data.is_live)
    keys = {**(before.keys if before else {}), **{f: key for f, key in data.keys.items() if f in kind.fields}}  # what is left out stays
    if missing := {f: "Fill this in." for f in kind.fields if f not in keys}:
        raise Problem(422, "keys_missing", "Fill in every key.", missing)
    accepted(kind(keys, data.is_live))
    online.save_keys(data.provider, data.is_live, keys)
    online.ProviderKeys.objects.filter(provider=data.provider, is_live=data.is_live).update(checked_at=timezone.now())
    record(request, "provider_keys_saved", subject=kind.label, kind="real money" if data.is_live else "test")
    return provider_state()


Side = Literal["test", "live"]


@router.post("/payment-provider/{provider}/{side}/check", auth=OWNER_MONEY)
def check_provider_keys(request, provider: str, side: Side):
    keys = online.provider_for(provider, side == "live")
    if not keys:
        raise Problem(404, "no_keys", "There are no such keys.")
    accepted(keys)
    online.ProviderKeys.objects.filter(provider=provider, is_live=side == "live").update(checked_at=timezone.now())
    return provider_state()


@router.delete("/payment-provider/{provider}/{side}", auth=OWNER_MONEY)
@transaction.atomic
def forget_provider_keys(request, provider: str, side: Literal["test", "live", "all"]):
    """The keys that are in use can go too: then guests cannot pay online any more."""
    restaurant = Restaurant.objects.select_for_update().get()
    rows = online.ProviderKeys.objects.filter(provider=provider, **({} if side == "all" else {"is_live": side == "live"}))
    if not rows:
        raise Problem(404, "no_keys", "There are no such keys.")
    if restaurant.payment_provider == provider and rows.filter(is_live=restaurant.payments_are_live).exists():
        restaurant.payment_provider, restaurant.payments_are_live = "", False
        restaurant.save(update_fields=["payment_provider", "payments_are_live"])
    sides = [row.is_live for row in rows]
    pages = OnlinePayment.objects.filter(provider=provider, is_live__in=sides)
    if pages.filter(Q(status="open") | Q(refunds__status__in=["asked", "accepted"])).exists():
        raise Problem(
            409, "in_use", "A payment or a refund is still on its way through these keys. Try again later."
        )  # without them nobody could ask what became of it
    rows.delete()
    record(request, "provider_keys_removed", subject=PROVIDERS[provider].label, kind=side)
    return provider_state()


class GatewayIn(Schema):
    name: Limited(60, 2)
    url: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300, pattern=r"^https://[^\s]+$")]


class GatewaysIn(Schema):
    others: list[GatewayIn] = Field(max_length=20)


@router.put("/payment-provider/others", auth=OWNER_MONEY)
def change_other_gateways(request, data: GatewaysIn):
    """Only names with a link, to remember them. No payments go through them."""
    Restaurant.objects.update(other_gateways=data.dict()["others"])
    return provider_state()


GO_LIVE = "ENABLE LIVE PAYMENTS"


class ChooseProviderIn(Schema):
    provider: Literal["", *PROVIDERS]
    is_live: bool = False
    confirm: Limited(30) = ""


@router.put("/payment-provider", auth=OWNER_MONEY)
@transaction.atomic
def choose_provider(request, data: ChooseProviderIn):
    restaurant = Restaurant.objects.select_for_update().get()
    kind = PROVIDERS.get(data.provider)
    if kind and not kind.fields and not settings.PRACTICE_PAYMENTS:
        raise Problem(409, "no_practice", "The practice provider only works on a demo server.")
    if data.is_live and (not kind or not kind.fields):
        raise Problem(409, "no_practice", "This provider has no real payments.")
    if kind and not online.provider_for(data.provider, data.is_live):
        raise Problem(409, "no_keys", f"Save the {'live' if data.is_live else 'test'} keys of {kind.label} first.")
    if data.is_live and not restaurant.payments_are_live and data.confirm != GO_LIVE:
        raise Problem(422, "not_confirmed", f"Type {GO_LIVE} to take real money.", {"confirm": f"Type {GO_LIVE}."})
    if data.is_live and not restaurant.payments_are_live:
        accepted(online.provider_for(data.provider, True))
    before = {"provider": restaurant.payment_provider or "none", "real_money": restaurant.payments_are_live}
    restaurant.payment_provider, restaurant.payments_are_live = data.provider, data.is_live
    restaurant.save(update_fields=["payment_provider", "payments_are_live"])
    changed = changes(before, {"provider": data.provider or "none", "real_money": data.is_live})
    if changed:
        record(request, "provider_changed", subject=kind.label if kind else "No provider", **changed)
    return provider_state()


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


# ---------------------------------------------------------------- what needs your attention


@router.get("/alerts", auth=SignedIn())
def read_alerts(request):
    from office.notes import note_down, unread

    found = alerts_for(request.user)
    note_down(request.user, found)
    return {"alerts": found, "unread": unread(request.user)}


def alerts_for(user):
    """What this person should act on now. Each has a key, so a screen can tell new ones from old."""
    from connections.messages import in_trouble
    from connections.platforms import not_taken
    from devices.printing import printing_alerts
    from office.papers import office_alerts

    found, now = [], timezone.now()
    called = Order.objects.filter(status="open", waiter_called_at__isnull=False).select_related("table")

    def add(key, kind, text, to):
        found.append({"key": key, "kind": kind, "text": text, "to": to})

    if user.can("take_orders"):
        for order in Order.objects.filter(waiter=user, status="open").select_related("table").prefetch_related("lines"):
            ready = [line for line in order.lines.all() if line.status == "ready" and not line.is_meal]
            if ready:
                what = ", ".join(f"{line.quantity} × {line.name}" for line in ready)
                add(f"ready-{max(line.id for line in ready)}-{len(ready)}", "ready", f"{order.place}: {what}", f"/orders/{order.id}")
        for order in called.filter(waiter=user):
            add(f"call-{order.id}-{order.waiter_called_at:%H%M%S}", "call", f"{order.place} asks for you", f"/orders/{order.id}")
    if user.can("manage_orders"):
        for order in called.exclude(waiter=user):
            add(f"call-{order.id}-{order.waiter_called_at:%H%M%S}", "call", f"{order.place} asks for a waiter", f"/orders/{order.id}")
    waiting = Ticket.objects.filter(waits_for="staff", order__status="open").select_related("order__table")
    cooks = not user.can("handle_guest_orders") and not user.can("manage_orders") and user.can("work_kitchen")
    if not cooks and not user.can("handle_guest_orders") and not user.can("manage_orders"):
        waiting = waiting.filter(order__waiter=user) if user.can("take_orders") else waiting.none()
    for ticket in waiting:
        staff = ticket.order.source == "staff"  # a phone at a table that staff opened
        where = ticket.order.place if staff else ticket.order.came_from or f"the {ticket.order.get_source_display().lower()}"
        add(f"guest-{ticket.id}", "guest", f"New order from {where}", "/kitchen" if cooks else f"/orders/{ticket.order_id}" if staff else "/guest-orders")
    if user.can("handle_guest_orders"):
        for row in not_taken():
            add(
                f"not-taken-{row['id']}-{row['at']:%H%M%S}",
                "guest",
                f"Order {row['number']} from {row['platform']} was not taken: {row['why']}",
                "/guest-orders",
            )
    if user.can("edit_restaurant"):
        for address in in_trouble():
            add(f"messages-{address.id}", "unusual", f"{address.name} does not get our messages", "/connections")
    if user.can("manage_bookings") or user.can("take_orders"):
        for b in seen_by(user).filter(status__in=HOLDS, starts_at__range=(now - timedelta(minutes=30), now + timedelta(minutes=30))).select_related("table"):
            add(
                f"booking-{b.id}-{b.starts_at:%d%H%M}",
                "booking",
                f"{b.table or 'No table yet'}: booked for {timezone.localtime(b.starts_at):%I:%M %p}, {b.guests} guests",
                f"/reservations?booking={b.id}" if user.can("manage_bookings") else "/reservations/calendar",
            )
    if user.can("manage_bookings"):
        for b in unanswered().filter(starts_at__gt=now):
            add(
                f"asked-{b.id}",
                "booking",
                f"Booking request for {b.guests} guests on {timezone.localtime(b.starts_at):%d %b, %I:%M %p}",
                f"/reservations?booking={b.id}",
            )
    if user.can("take_payments"):
        for p in OnlinePayment.objects.filter(status="odd", solved_by=None).select_related("order"):
            add(f"odd-{p.id}", "till", f"Online payment for order {p.order.number} needs a look", "/online-payments")
        for refund in OnlineRefund.objects.filter(status="failed", solved_by=None):  # also one that was accepted first
            add(f"refund-{refund.id}", "till", f"The provider refused a refund of {rupees(refund.amount)}", "/online-payments")
    talks = TicketTalk.objects.filter(ticket__order__status="open").select_related("ticket__order__table")
    if user.can("take_orders") or user.can("manage_orders"):
        own = talks if user.can("manage_orders") else talks.filter(ticket__order__waiter=user)
        for t in own.filter(kind="question", answered_at=None):
            add(
                f"question-{t.id}",
                "question",
                f"The kitchen asks about {t.ticket.order.place}, KOT {t.ticket.number}: {t.text}",
                f"/orders/{t.ticket.order_id}",
            )
        for t in own.filter(kind="delay", at__gt=now - timedelta(minutes=15)):
            add(f"delay-{t.id}", "question", f"{t.ticket.order.place} takes longer: {t.text}", f"/orders/{t.ticket.order_id}")
        for t in own.filter(kind="change", by=user, answered_at__gt=now - timedelta(minutes=15)):
            add(f"answer-{t.id}", "question", f"The kitchen says about {t.ticket.order.place}: {t.answer}", f"/orders/{t.ticket.order_id}")
        gone = Ticket.objects.filter(lines__refused=True, lines__cancelled_by__isnull=False, sent_at__gt=now - timedelta(hours=3))
        for t in (gone if user.can("manage_orders") else gone.filter(order__waiter=user)).distinct().select_related("order__table"):
            add(f"refused-{t.id}", "question", f"The kitchen cannot make KOT {t.number}, {t.order.place}", f"/orders/{t.order_id}")
        planned = Ticket.objects.filter(due_at__isnull=False, waits_for="", sent_at__gt=now - timedelta(minutes=15), order__status="open").select_related(
            "order__table"
        )
        for t in planned if user.can("manage_orders") else planned.filter(order__waiter=user):
            add(f"planned-{t.id}", "planned", f"The planned order of {t.order.place} is with the kitchen now", f"/orders/{t.order_id}")
    if user.can("work_kitchen"):
        for t in talks.filter(kind="change", answered_at=None):
            add(f"change-{t.id}", "question", f"KOT {t.ticket.number}, {t.ticket.order.place}: {t.text}", "/kitchen")
        for t in talks.filter(kind="question", answered_at__gt=now - timedelta(minutes=15)):
            add(f"answer-{t.id}", "question", f"KOT {t.ticket.number}, {t.ticket.order.place}: {t.answer}", "/kitchen")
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
    found += stock_alerts(user) + staff_alerts(user) + printing_alerts(user) + office_alerts(user)
    if user.can("edit_money_rules"):
        for row in news():
            add(row["key"], "unusual", f"{row['kind']}: {row['text']}", "/reports")
    recent = now - timedelta(minutes=15)
    for a in Approval.objects.filter(asked_by=user, status__in=["approved", "rejected"], decided_at__gt=recent):
        said = "Approved" if a.status == "approved" else "Rejected"
        to = f"/bills/{a.bill_id}" if a.bill_id else f"/orders/{a.order_id}" if a.order_id else "/requests"
        add(f"decided-{a.id}", "decided", f"{said}: {a.summary}" + (f" ({a.note})" if a.note else ""), to)
    again = Shift.objects.filter(cashier=user, status="recount").first() if user.can("take_payments") else None
    if again:
        last = again.counts.last()
        add(f"recount-{last.id}", "till", f"Count your till again: {last.review_note}", "/till")
    return found
