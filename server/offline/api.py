"""Working without a connection: what a device takes along, and what it brings back later."""

import hashlib
import json
from datetime import timedelta
from types import SimpleNamespace
from typing import Literal

from django.db import transaction
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field

from books.models import Category, Expense
from books.spending import write_expense
from money import bills, deposits, till, upi
from money.models import BY_HAND, Bill
from office.models import Note
from people.access import Problem, SignedIn, needs
from people.audit import record
from people.fields import Limited, Paise, Reason, SomePaise
from people.models import Staff
from restaurant.models import Restaurant
from restaurant.words import rupees
from service import kitchen
from service.api import TICKETS, ItemIn, ticket_dict
from service.menu import PARTS, menu_state
from service.models import Dish, Order, OrderLine, Ticket
from service.orders import priced_lines

from .models import PriceList
from .once import time_of

router = Router()
TAKES = needs("take_payments")

# ---------------------------------------------------------------- what a device takes along


def price_list(dishes):
    data = {
        "dishes": {str(d.id): [d.price, d.half_price] for d in dishes},
        "options": {str(o.id): o.price for d in dishes for group in d.groups for o in group.options.all()},
    }
    code, now = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest(), timezone.now()
    found, is_new = PriceList.objects.get_or_create(code=code, defaults={"data": data, "used_at": now})
    if not is_new and now - found.used_at > timedelta(days=1):
        PriceList.objects.filter(pk=code).update(used_at=now)
    return code


def for_sale(restaurant):
    dishes = list(Dish.objects.filter(is_active=True, category__is_active=True).select_related("category").prefetch_related(*PARTS))
    return {
        "menu": menu_state(),
        "prices": price_list(dishes),
        "rates": {d.id: str(bills.rate_of(SimpleNamespace(order_id=None, dish=d), restaurant)) for d in dishes},
        "is_igst": restaurant.gst_split == "igst",
        "with_gst": restaurant.prices_with_gst,
        "round_to_rupee": restaurant.round_to_rupee,
    }


def to_collect(user):
    """What guests here still have to pay, as far as this person may take it. Never with names."""
    # Someone who is paying online, or who left a deposit, needs a connection: only then it is known what is left to pay.
    orders = (
        Order.objects.filter(status="open", is_paid=False).exclude(source=Order.Source.PLATFORM).exclude(online_payments__status="open").select_related("table")
    )
    live = {b.order_id: b for b in bills.with_due(Bill.objects.filter(order__in=orders).exclude(status="cancelled"))}
    rows = []
    for order in orders:
        bill = live.get(order.id)
        if bill and (bill.cashier_id not in (None, user.id) or bill.on_account_at or bill.approvals.filter(status="waiting").exists()):
            continue
        if deposits.held_for(order):
            continue
        if bill:
            bill.order = order
        due = bill.due if bill and bill.status == Bill.Status.ISSUED else bills.work_out_draft(bill or Bill(order=order))[1].total
        if due > 0:
            rows.append({"order_id": order.id, "place": order.place, "bill": bill.number if bill else "", "due": due})
    return rows


def to_refund(restaurant):
    """The paid bills of today and yesterday, with what can go back by each way."""
    rows, since = [], restaurant.day_of() - timedelta(days=1)
    found = Bill.objects.filter(status="issued", day__gte=since).select_related("order__table").prefetch_related("payments", "refunds")
    for bill in bills.with_due(found).filter(due=0).order_by("-id")[:200]:
        left = {}
        for payment in bill.payments.all():
            left[payment.method] = left.get(payment.method, 0) + payment.amount
        for refund in bill.refunds.all():
            way = refund.instead_of or refund.method
            left[way] = left.get(way, 0) - refund.amount
        left = {way: amount for way, amount in left.items() if way in BY_HAND and amount > 0}
        if left:
            rows.append({"bill_id": bill.id, "bill": bill.number, "place": bill.order.place, "refunded": bill.refunded, "left": left})
    return rows


@router.get("/offline/pack", auth=needs("take_payments", "give_refunds", "record_expenses", "work_kitchen"))
def read_pack(request):
    """Everything a device needs to go on when the connection breaks, for what this person may do."""
    user, restaurant = request.user, Restaurant.current()
    pack = {"now": timezone.now(), "person_id": user.id, "person": user.full_name, "restaurant": restaurant.name}
    if user.can("take_payments"):
        shift = till.my_shift(user)
        pack["till"] = {"is_open": bool(shift and shift.status == "open"), "is_needed": restaurant.cash_needs_till}
        pack["collect"] = to_collect(user)
        pack["upi"] = upi.code(None, restaurant.name)
        if user.can("take_orders"):
            pack["sell"] = for_sale(restaurant)
    if user.can("give_refunds"):
        limits = [restaurant.owner_approves_refund, None if user.can("approve_requests") else restaurant.refund_limit]
        pack["refund"] = {"bills": to_refund(restaurant), "limit": min((limit for limit in limits if limit is not None), default=None)}
    if user.can("record_expenses"):
        pack["expense"] = {"categories": list(Category.objects.filter(is_active=True).values_list("name", flat=True))}
    if user.can("work_kitchen"):
        active = OrderLine.objects.filter(status__in=kitchen.STEPS).values("ticket")
        pack["kitchen"] = [ticket_dict(ticket) | {"guest": ""} for ticket in TICKETS.filter(id__in=active)]
    return pack


# ---------------------------------------------------------------- what it brings back


def kept(request):
    """The key and the time of something that a device kept. Only the program for that sends them, see once.py."""
    if not getattr(request, "once", None):
        raise Problem(422, "check_fields", "This is only for what was kept without a connection.")
    return request.once, request.made_at


class PaidIn(Schema):
    total: SomePaise  # what the guest paid
    method: Literal["cash", "upi", "card"]
    tendered: SomePaise | None = None
    reference: Limited(60) = ""


def make_bill(request, bill, data):
    """The bill gets its number now, so that there is never a gap, and says when it was paid."""
    key, made_at = kept(request)
    if bill.status == Bill.Status.DRAFT:
        Bill.objects.filter(pk=bill.pk).update(paid_offline_at=made_at)
        bill = bills.issue(request, bill.id, data.total)
    elif (due := bills.money_on(bill).due) != data.total:
        raise Problem(
            409, "total_changed", f"Now {rupees(due)} is left to pay on this bill, not {rupees(data.total)}." if due else "This bill is already paid."
        )
    return bills.pay(request, bill.id, key=key, method=data.method, amount=data.total, tendered=data.tendered, reference=data.reference)


class SaleIn(PaidIn):
    prices: Limited(64)
    items: list[ItemIn] = Field(min_length=1, max_length=100)
    note: Limited(60) = ""  # whom it was for, such as “Table 5”


@router.post("/offline/sales", auth=TAKES)
@transaction.atomic
def add_sale(request, data: SaleIn):
    """Eaten and paid already: the kitchen gets nothing, and the prices are those the device had, without happy hours."""
    (key, _), user = kept(request), request.user
    if not user.can("take_orders"):
        raise Problem(403, "not_allowed", "Your role does not allow this.")
    prices = PriceList.objects.filter(pk=data.prices).first()
    if not prices:
        raise Problem(409, "old_prices", "These prices are too old to be known here.")
    order = Order.objects.create(kind=Order.Kind.TAKEAWAY, key=key, waiter=user, opened_by=user, guest_name=data.note, day=Restaurant.current().day_of())
    ticket = kitchen.new_ticket(order, priced_lines(data.items, prices=prices), key=key, sent_by=user, waits_for=Ticket.Wait.HOLD)
    order.lines.update(status=OrderLine.Status.SERVED, served_at=timezone.now())
    ticket.waits_for = ""
    ticket.save(update_fields=["waits_for"])
    bill = Bill.objects.create(order=order, cashier=user, with_service_charge=False)
    total = bills.work_out_draft(bill)[1].total
    if total != data.total:
        raise Problem(409, "total_changed", f"This comes to {rupees(total)}, not {rupees(data.total)}. GST or rounding may have changed since.")
    return {"bill": make_bill(request, bill, data).number}


class CollectIn(PaidIn):
    seen_at: Limited(40)  # when the device learned what there is to pay: the happy hours of then count


@router.post("/offline/orders/{int:order_id}/collect", auth=TAKES)
@transaction.atomic
def collect(request, order_id: int, data: CollectIn):
    kept(request)
    return {"bill": make_bill(request, bills.start_bill(order_id, request.user, at=time_of(data.seen_at)), data).number}


class ExpenseIn(Schema):
    category: Limited(60, 1)
    amount: SomePaise
    paid_from: Literal["till", "box"]
    note: Reason


@router.post("/offline/expenses", auth=needs("record_expenses"))
@transaction.atomic
def add_expense(request, data: ExpenseIn):
    """On the day it was paid, but money from a till counts today."""
    key, made_at = kept(request)
    restaurant = Restaurant.current()
    day = restaurant.day_of() if data.paid_from == Expense.Source.TILL else restaurant.day_of(made_at)
    write_expense(request, key=key, day=day, category=data.category, amount=data.amount, paid_from=data.paid_from, note=data.note)
    return {}


class AsideIn(Schema):
    kind: Literal["sale", "payment", "refund", "expense", "count", "ticket"]
    amount: Paise = 0
    about: Limited(80) = ""  # the table, the bill, what the expense was for, or the ticket
    refused: Limited(400) = ""  # what the server said
    reason: Reason

    def what(self):
        money = rupees(self.amount)
        return {
            "sale": f"Sale without a connection, {money}", "payment": f"Payment without a connection, {self.about}, {money}",
            "refund": f"Refund without a connection, {self.about}, {money}", "expense": f"Expense without a connection, {self.about}, {money}",
            "count": f"Till count without a connection, {money}", "ticket": f"Kitchen step without a connection, {self.about}",
        }[self.kind]  # fmt: skip


@router.post("/offline/set-aside", auth=SignedIn())
@transaction.atomic
def set_aside(request, data: AsideIn):
    """The device forgets something that was refused. So that no money can vanish this way, it is in the audit log and every Manager is told."""
    key, _ = kept(request)
    record(request, "offline_set_aside", subject=data.what(), reason=data.reason, refused=data.refused)
    for person in Staff.objects.filter(is_active=True).exclude(pk=request.user.pk):
        if person.can("approve_requests"):
            Note.objects.create(
                person=person, key=f"aside-{key}", kind="unusual", text=f"{request.user.full_name} set aside: {data.what()}. {data.reason}"[:400], to="/notes"
            )
    return {}
