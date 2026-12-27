"""Orders on their way to money: bills, discounts, payments and refunds."""

from datetime import timedelta
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils.crypto import salted_hmac
from ninja import Router, Schema
from pydantic import AfterValidator, Field, StringConstraints, model_validator

from people.access import Problem, needs
from people.fields import Day, Limited, Paise, Percent, Phone, Reason, SomePaise, Text
from people.permissions import Role
from restaurant.api import valid_gstin
from restaurant.gstin import STATES
from restaurant.models import Restaurant
from restaurant.qr import qr_code
from restaurant.words import rupees, whatsapp
from service import orders as order_rules
from service.api import PRINTS_TICKETS, SEES_ORDERS, ItemIn, OrderIn, TicketIn, order_dict, order_row, person, ticket_dict, tickets_of
from service.floor import add_totals
from service.models import Order

from . import bills, checkout, deposits, online, pdf, reports, upi
from .api import PAGE, OnTheSpot, approval_dict, outcome, with_pin
from .models import BY_HAND, NOT_MONEY, Approval, Bill, Method, OnlineRefund, Refund
from .online_api import online_refund_dict

router = Router()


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
