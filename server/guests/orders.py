"""What guests may do with orders: order at their table or for takeaway, follow it, cancel in time, call the waiter."""

import secrets
import time
from datetime import timedelta

from django.core import signing
from django.db import IntegrityError, transaction
from django.db.models import F
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac

from money.bills import happy_now, make_cancelled, work_out_lines, work_out_with
from money.online import close_page, is_ready
from people import limits
from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant
from restaurant.words import rupees
from service.floor import MOST_TRIES
from service.kitchen import S, Wait, let_through, new_ticket
from service.models import Order, Table, Ticket
from service.orders import end_order, may_change, priced_lines

from .models import Seat, TableVisit

LETTERS = "ACDEFHJKMNPQRTUVWXY34679"  # none that look like another one
MOST_PHONES = 60
OPEN_FOR = timedelta(hours=4)
FOLLOW = timedelta(days=14)  # how long a finished order stays on the guest's own screen, and can be rated

# ---------------------------------------------------------------- joining a table


def visit_of(order):
    """The visit of a table whose guests may order from their phones now."""
    return TableVisit.objects.filter(order=order, open_until__gt=timezone.now()).first()


def open_visit(order):
    """A new code, and every phone that joined with an earlier one has to join again."""
    order.seats.exclude(way=Seat.Way.ORDERED).delete()
    until = timezone.now() + OPEN_FOR
    return TableVisit.objects.update_or_create(order=order, defaults={"code": new_code(), "wrong_tries": 0, "open_until": until})[0]


def new_code():
    return "".join(secrets.choice(LETTERS) for _ in range(6))


def screen_key(order, moments_ago=0):
    """The key in the code on a staff screen. It changes every 30 seconds, so a photo of it is soon worth nothing."""
    turn = int(time.time()) // 30 - moments_ago
    return salted_hmac("restroflow.table-screen", f"{order.id}:{turn}", algorithm="sha256").hexdigest()[:20]


def table_by_code(code):
    return get_object_or_404(Table.objects.filter(is_active=True), code=code)


def open_order(table):
    return table.orders.filter(status=Order.Status.OPEN, source=Order.Source.STAFF, split_from=None).first()


def seat_at(order, device):
    return device and Seat.objects.filter(order=order, device=device).first()


def first_seat(order):
    """The phone that is in already. The first one needs only the printed code, every other one the code of the table."""
    return order.seats.exclude(way=Seat.Way.ORDERED).first()


def join(table, device, name, *, code="", key=""):
    """Lets a phone into the order of its table, once staff have opened the table for its guests."""
    # Counted here and before the code is looked at: a refusal undoes everything else, and many at once could pass the limit together.
    visit = TableVisit.objects.filter(order=open_order(table))
    tries = limits.take((f"tablecode:{device.id}", 8), window=timedelta(minutes=10)) if code else None
    is_open = bool(tries and visit.filter(wrong_tries__lt=MOST_TRIES).update(wrong_tries=F("wrong_tries") + 1))
    is_wrong = False
    try:
        return let_in(table, device, name, code, key, has_tries=bool(tries), is_open=is_open)
    except Problem as problem:
        is_wrong = problem.code == "wrong_code"
        raise
    finally:
        if not is_wrong:
            limits.give_back(tries)
            if is_open:
                visit.filter(wrong_tries__gt=0).update(wrong_tries=F("wrong_tries") - 1)


@transaction.atomic
def let_in(table, device, name, code, key, *, has_tries, is_open):
    from . import tags

    if not Restaurant.current().table_ordering:
        raise Problem(409, "no_table_ordering", "Please order with your waiter.")
    order = open_order(table)
    if not order or not visit_of(order):
        raise Problem(409, "table_closed", "This table is not open yet. Please ask your waiter to open it.")
    order = Order.objects.select_for_update(of=("self",)).get(pk=order.pk)
    seat = seat_at(order, device)
    if seat:
        return seat
    visit = visit_of(order)
    if order.seats.count() >= MOST_PHONES:
        raise Problem(409, "table_full", "Too many phones have joined this table. Please ask your waiter.")
    tap = tags.tap_of(device, table)
    if key and any(constant_time_compare(key, screen_key(order, ago)) for ago in (0, 1)):
        way = Seat.Way.SCREEN
    elif tap:
        way = Seat.Way.TAG
        tap.delete()
    elif not code and not first_seat(order):
        way = Seat.Way.FIRST
    elif not code:
        raise Problem(409, "needs_code", "Another guest is already ordering for this table. Please ask our staff for the table code.")
    else:
        way = Seat.Way.CODE
        if not has_tries:
            raise Problem(429, "slow_down", "Too many wrong codes. Please wait 10 minutes, or ask your waiter.")
        if not is_open:
            raise Problem(409, "code_locked", "This code no longer works. Please ask your waiter for a new one.")
        if not constant_time_compare(code.upper().replace(" ", ""), visit.code):
            raise Problem(400, "wrong_code", "That code is not right.", {"code": "Not right."})
    return Seat.objects.create(order=order, device=device, name=name, way=way)


def may_see(request, order):
    """A guest sees an order from the phone that ordered or joined, or from the account it was made with."""
    if request.customer and order.customer_id == request.customer.id:
        return True
    return bool(seat_at(order, request.device)) and (order.status == Order.Status.OPEN or order.closed_at > timezone.now() - FOLLOW)


def order_for(request, order_id, lock=False):
    rows = Order.objects.select_related("table", "waiter")
    if lock:
        rows = Order.objects.select_for_update(of=("self",))
    order = rows.filter(pk=order_id).first()
    if not order or not may_see(request, order):
        raise Problem(404, "not_found", "This order was not found on this phone.")
    return order


# ---------------------------------------------------------------- ordering


def refuse_if_paused(restaurant):
    if restaurant.is_paused:
        raise Problem(409, "paused", "The kitchen is very busy and takes no new online orders at the moment. Please try again soon.")


@transaction.atomic
def order_at_table(request, order_id, *, key, items, pay_now=False):
    """With `pay_now` the kitchen waits for the payment."""
    order = order_for(request, order_id, lock=True)
    already = Ticket.objects.filter(key=key, order=order).first()
    if already:
        return already
    restaurant = Restaurant.current()
    if order.status != Order.Status.OPEN or not restaurant.table_ordering or not visit_of(order):
        raise Problem(409, "table_closed", "This table is closed. Please ask your waiter.")
    refuse_if_paused(restaurant)
    if order.is_billed:
        raise Problem(409, "already_billed", "Your bill is ready. To order more, please ask your waiter.")
    if not order.tickets.exists():
        seat = seat_at(order, request.device)
        order.by_guest, order.guest_name = True, order.guest_name or (seat.name if seat else request.customer.name)
    order.customer = order.customer or request.customer or None
    order.save(update_fields=["by_guest", "guest_name", "customer"])
    unseen = not order.tickets.filter(sent_by=None, waits_for="").exists()
    waits = restaurant.first_table_order_waits and unseen
    ticket = new_ticket(order, priced_lines(items, by_guest=True), key=key, waits_for=waiting_for(waits, pay_now))
    if waits and pay_now and is_ready():
        ticket.pays_first = True
        ticket.save(update_fields=["pays_first"])
    return ticket


def waiting_for(staff, pay_now):
    return Wait.STAFF if staff else Wait.PAYMENT if pay_now and is_ready() else ""


@transaction.atomic
def pay_at_register(request, order_id):
    """The guests changed their mind about paying on the phone: the kitchen starts, and staff take the money."""
    order = order_for(request, order_id, lock=True)
    held = Ticket.objects.select_for_update().filter(order=order, waits_for=Wait.PAYMENT) if order.table_id else []
    if order.status != Order.Status.OPEN or not held:
        raise Problem(409, "nothing_held", "This order is already with the kitchen.")
    page = order.online_payments.filter(status="open").first()
    if page:
        close_page(page)  # if the payment was faster, it counts and has let the order through
        order.refresh_from_db(fields=["is_paid"])
    for ticket in Ticket.objects.filter(order=order, waits_for=Wait.PAYMENT):
        let_through(ticket)
    # Only their payment page made the bill. Without it they can go on ordering, and staff make the bill at the end.
    bill = order.bills.select_for_update(of=("self",)).filter(status="issued", issued_by=None, payments=None).first()
    if bill and not order.is_paid:
        bill.order = order
        make_cancelled(request, bill, None, "The guest pays at the register instead")
    return order


def takeaway_state(restaurant):
    """Whether guests can order takeaway now, and if not, why."""
    if not restaurant.online_takeaway:
        return "off"
    if restaurant.is_paused:
        return "paused"
    return "open"


@transaction.atomic
def quote(items, here=False):
    """What a basket comes to, with GST: the lines and the sum, worked out exactly like the bill later.
    Whoever orders in the restaurant pays the prices of the menu, less a happy hour. Website takeaway has its own prices."""
    if here:
        lines = priced_lines(items, by_guest=True)
        return lines, work_out_with(lines, happy_now())[1]
    lines = priced_lines(items, by_guest=True, price=Restaurant.current().online_price)
    return lines, work_out_lines(lines)


@transaction.atomic
def order_takeaway(request, device, *, key, items, total, name, phone, note):
    already = Order.objects.filter(key=key).first()
    if already:
        if not seat_at(already, device):
            raise Problem(409, "try_again", "That did not work. Please try again.")
        return already
    restaurant = Restaurant.current()
    match takeaway_state(restaurant):
        case "off":
            raise Problem(409, "no_takeaway", "We do not take orders online at the moment. Please call us.")
        case "paused":
            refuse_if_paused(restaurant)
    if is_ready() and not request.customer:
        raise Problem(409, "sign_in_first", "Please sign in first. Then you can pay online and follow your order.")
    lines, sums = quote(items)
    if sums.items_total < restaurant.smallest_takeaway:
        raise Problem(409, "too_small", f"Takeaway starts at {rupees(restaurant.smallest_takeaway)} before GST.")
    if sums.total != total:
        raise Problem(409, "total_changed", f"A price changed. The total is now {rupees(sums.total)}. Check it and order again.")
    pays_first = is_ready()
    waits = Wait.STAFF if restaurant.takeaway_waits else Wait.PAYMENT if pays_first else ""
    try:
        with transaction.atomic():
            order = Order.objects.create(
                key=key, kind=Order.Kind.TAKEAWAY, source=Order.Source.WEBSITE, day=restaurant.day_of(), guest_name=name, guest_phone=phone,
                note=note, customer=request.customer, payable_since=timezone.now() if waits == Wait.PAYMENT else None,
            )  # fmt: skip
    except IntegrityError:  # the same tap, arriving twice at the same moment
        raise Problem(409, "try_again", "Please try again.") from None
    new_ticket(order, lines, key=key, waits_for=waits)
    Seat.objects.create(order=order, device=device, name=name[:60], way=Seat.Way.ORDERED)
    return order


def paid_or_paying_now(order):
    """Whether money arrived. An open page does not count: cancelling closes it first."""
    return order.is_paid or any(p.status in ("paid", "odd") for p in order.online_payments.all())


@transaction.atomic
def cancel_by_guest(request, order_id, reason):
    """Until the kitchen accepts it. Money that is on its way decides for itself: then the restaurant has to help."""
    order = order_for(request, order_id, lock=True)
    if order.status == Order.Status.CANCELLED:
        return order
    if order.kind != Order.Kind.TAKEAWAY or order.source != Order.Source.WEBSITE:
        raise Problem(409, "ask_waiter", "Please ask your waiter.")
    if order.status != Order.Status.OPEN or order.lines.exclude(status__in=[S.WAITING, S.NEW, S.CANCELLED]).exists():
        raise Problem(409, "too_late", "The kitchen has already started. Please call us.")
    page = order.online_payments.filter(status="open").first()
    if page:
        close_page(page)
        order = Order.objects.get(pk=order.pk)
    if paid_or_paying_now(order):
        raise Problem(409, "already_paid", "This order is paid. Please call us to cancel it.")
    end_order(order, Order.Ended.GUEST, reason or "Cancelled by the guest")
    record(request, "order_cancelled", who="Guest", subject=order, reason=reason)
    return order


@transaction.atomic
def call_waiter(request, order_id):
    order = order_for(request, order_id, lock=True)
    if order.status != Order.Status.OPEN or order.kind != Order.Kind.DINE_IN:
        raise Problem(409, "table_closed", "This table is closed.")
    if not order.waiter_called_at:
        order.waiter_called_at = timezone.now()
        order.save(update_fields=["waiter_called_at"])
    return order


@transaction.atomic
def ask_for_bill(request, order_id):
    order = order_for(request, order_id, lock=True)
    if order.status != Order.Status.OPEN or not order.lines.exclude(status=S.CANCELLED).exists():
        raise Problem(409, "nothing_ordered", "Nothing has been ordered yet.")
    if not order.bill_asked_at:
        order.bill_asked_at = timezone.now()
        order.save(update_fields=["bill_asked_at"])
    return order


# ---------------------------------------------------------------- what the guest reads


def stage(order):
    """The order in one word, for its guest."""
    if order.status == Order.Status.CANCELLED:
        return {"declined": "declined", "unpaid": "unpaid"}.get(order.ended, "cancelled")
    lines = [line for line in order.lines.all() if line.status != S.CANCELLED]
    if order.status == Order.Status.CLOSED:
        return "collected" if order.kind == Order.Kind.TAKEAWAY else "finished"
    waits = {ticket.waits_for for ticket in order.tickets.all()}
    if Wait.STAFF in waits:
        return "waiting"
    if Wait.PAYMENT in waits:
        return "to_pay"
    if not lines:
        return "nothing"
    states = {line.status for line in lines}
    if Restaurant.current().no_kitchen and states <= {S.READY}:
        return "accepted"  # nobody says when it is ready
    if states <= {S.SERVED}:
        return "collected" if order.kind == Order.Kind.TAKEAWAY else "served"
    if states <= {S.READY, S.SERVED}:
        return "ready"
    return "cooking" if states & {S.COOKING, S.READY, S.SERVED} else "accepted" if S.ACCEPTED in states else "received"


# ---------------------------------------------------------------- staff side


@transaction.atomic
def answer_ticket(request, ticket_id, say_yes, reason, skip_payment=False, kitchen=False):
    """Someone looks at what a guest ordered before it is cooked. The kitchen may answer too, but never about the payment."""
    ticket = get_object_or_404(Ticket, pk=ticket_id)
    order = Order.objects.select_for_update(of=("self",)).get(pk=ticket.order_id)
    if not kitchen and not may_change(request.user, order):
        raise Problem(403, "not_your_order", f"This order belongs to {order.answerer}.")
    ticket = Ticket.objects.select_for_update().get(pk=ticket_id)
    if ticket.waits_for not in ([Wait.STAFF] if kitchen else [Wait.STAFF, Wait.PAYMENT]) or order.status != Order.Status.OPEN:
        raise Problem(409, "already_decided", "Someone has already answered this order.")
    if not say_yes:
        if len(reason) < 3:
            raise Problem(422, "no_reason", "Say why. The guest reads it.", {"reason": "At least 3 letters."})
        page = order.online_payments.filter(status="open").first()
        if page:
            close_page(page)
        if order.is_paid or order.online_payments.filter(status__in=["paid", "odd"]).exists():
            raise Problem(409, "already_paid", "This order is paid. Give the money back first.")
        if order.is_billed:
            raise Problem(409, "already_billed", "The bill for these dishes is issued. Void it first.")
        if order.source != Order.Source.STAFF:
            end_order(order, Order.Ended.DECLINED, reason, actor=request.user)
        else:
            ticket.lines.filter(status=S.WAITING).update(status=S.CANCELLED, cancelled_by=request.user, cancel_reason=reason)
            ticket.waits_for = ""
            ticket.save(update_fields=["waits_for"])
        record(request, "guest_order_declined", subject=order, reason=reason)
        return order
    from_site = order.source == Order.Source.WEBSITE
    if (from_site or ticket.pays_first) and ticket.waits_for == Wait.STAFF and is_ready() and not skip_payment:
        ticket.waits_for = Wait.PAYMENT
        ticket.save(update_fields=["waits_for"])
        if from_site:  # the clock ends these when nobody pays; people at a table are still there to ask
            order.payable_since = timezone.now()
            order.save(update_fields=["payable_since"])
    else:
        # Staff may also send an order to the kitchen before it is paid. That is written down.
        skip_payment = skip_payment or ticket.waits_for == Wait.PAYMENT
        let_through(ticket)
    record(request, "guest_order_accepted", subject=order, **({"without_payment": True} if skip_payment else {}))
    return order


# ---------------------------------------------------------------- the bill on a guest's phone

BILL_LINK_LASTS = timedelta(hours=2)


def bill_link(bill_id):
    return signing.dumps(bill_id, salt="restroflow.bill")


def bill_from_link(token):
    try:
        return signing.loads(token, salt="restroflow.bill", max_age=BILL_LINK_LASTS)
    except signing.BadSignature:
        raise Problem(404, "link_ended", "This link has ended. Please ask for a new one.") from None
