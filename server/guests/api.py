"""Everything the website, the phones at the tables and the customer accounts ask for. No call here needs staff to be signed in.

Each call runs through the Guest gate, which tells whose device and account it is. What a guest may see is decided in orders.may_see.
"""

from datetime import timedelta
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import CommonPasswordValidator, NumericPasswordValidator
from django.core import signing
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.http import HttpResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import AwareDatetime, Field

from money import bills, deposits, online, pdf, upi
from money.models import Bill, OnlinePayment
from money.providers import PROVIDERS, Refused, Report
from people import limits
from people.access import Problem
from people.audit import client_address
from people.fields import Day, Email, Limited, Name, Paise, Password, Phone
from regulars import letters, records
from restaurant import hours
from restaurant.models import Closure, GstStatus, Restaurant, SpecialDay
from service.api import ItemIn
from service.bookings import AHEAD, HOLDS, book_online, cancel_by_guest, largest_party, online_times
from service.floor import add_totals, total
from service.menu import GUEST_PARTS, dish_dict, hero_photo_url
from service.models import Booking, Category, Order, OrderLine

from . import mail, orders, tags
from .models import Customer, Issue, Rating, SitePhoto
from .visitors import Guest, device_of, hashed, sign_in, sign_out, slow_down, tidy_phone

router = Router()
guest, customer_only = Guest(), Guest(signed_in=True)
S = OrderLine.Status

# ---------------------------------------------------------------- the restaurant


def photo_url(photo):
    return f"/menu/photo/{photo.photo_id}.webp"


@router.get("/site", auth=guest)
def read_site(request):
    """What the website says about the restaurant. Only what is meant for everybody."""
    r = Restaurant.current()
    csrf = get_token(request)
    if not r:
        return {"csrf": csrf, "name": None}
    today = timezone.localdate()
    book = hours.Hours(today, today + timedelta(days=60))
    running = book.open_period(timezone.now())
    largest = largest_party() if r.online_bookings else 0  # without a table nobody can book one
    photos = list(SitePhoto.objects.filter(is_shown=True))
    one = {p.place: photo_url(p) for p in photos if p.place in ("logo", "opening")}
    return {
        "csrf": csrf, "name": r.name, "tagline": r.tagline, "story": r.story, "address": r.address_for_guests, "address_lines": r.address_lines, "directions": r.directions,
        "map_link": r.map_address, "phone": r.phone, "email": r.email, "links": r.links, "booking_note": r.booking_note,
        "takeaway_note": r.takeaway_note, "allergen_names": r.allergen_names, "logo": one.get("logo"), "opening": one.get("opening") or hero_photo_url(),
        "photos": [
            {"id": p.id, "place": p.place, "url": photo_url(p), "caption": p.caption, "description": p.description}
            for p in photos if p.place not in one
        ],
        "open_until": running and running[1],
        "week": r.opening_hours,
        "today": {"day": today, "hours": book.slots(today), "note": book.note(today)},
        "special_days": [
            {"day": d.day, "hours": d.hours, "note": d.note} for d in SpecialDay.objects.filter(day__range=(today, today + timedelta(days=60)))
        ],
        "closures": [
            {"first": c.first, "last": c.last, "note": c.note}
            for c in Closure.objects.filter(last__gte=today, first__lte=today + timedelta(days=60))
        ],
        "has_hours": hours.has_any(),
        "bookings": largest > 0, "largest_party": largest, "days_ahead": AHEAD,
        "table_ordering": r.table_ordering, "takeaway": orders.takeaway_state(r), "smallest_takeaway": r.smallest_takeaway, "pay_online": online.is_ready(),
        "test_payments": not r.payments_are_live,
        "other_prices": r.online_takeaway and bool(r.online_price_percent or r.online_price_amount),
        "tax": {
            "gst": r.charges_gst, "inside": r.prices_with_gst, "rate": f"{r.gst_rate:f}", "composition": r.gst_status_now == GstStatus.COMPOSITION,
            "service_charge": f"{r.service_charge_percent:f}", "service_amount": r.service_charge_amount,
        },
        "zone": settings.TIME_ZONE,
        "email_works": bool(settings.EMAIL_HOST),
        "friends_on": r.friends_on,
        "signed_in": bool(request.customer),
    }  # fmt: skip


def online_prices(dish, restaurant):
    dish["price"] = restaurant.online_price(dish["price"])
    if dish["half_price"] is not None:
        dish["half_price"] = restaurant.online_price(dish["half_price"])
    for group in dish["option_groups"]:
        for option in group["options"]:
            option["price"] = restaurant.online_price(option["price"], is_option=True)


@router.get("/site/menu", auth=guest)
def read_guest_menu(request, at_table: bool = False, later: bool = False):
    """The menu as guests see it now. A category without anything to order now is left out. At a table the prices are those of the menu card.
    With `later`, dishes of another time of day are there too and say when they are served."""
    r, now = Restaurant.current(), timezone.localtime()
    found = []
    for category in Category.objects.filter(is_active=True, for_guests=True).prefetch_related(*GUEST_PARTS):
        if not (later or category.is_served(now)):
            continue
        dishes = []
        for dish in category.dishes.all():
            off = category if not category.is_served(now) else dish if not dish.is_served(now) else None
            if dish.is_active and (off is None or (later and dish.in_season(now))):
                rate = dish.gst_rate if dish.gst_rate is not None else category.gst_rate
                other = r.charges_gst and rate is not None and rate != r.gst_rate
                shown = dish_dict(dish)
                if r.online_takeaway and not at_table:
                    online_prices(shown, r)
                timed = off or next((one for one in (dish, category) if one.served_from), None)
                hours = {"served": [timed.served_from, timed.served_until]} if timed else {}
                dishes.append({**shown, "gst_rate": f"{rate:f}" if other else None, **hours, **({"is_available": False} if off else {})})
        if dishes:
            found.append({"id": category.id, "name": category.name, "dishes": dishes})
    return {"categories": found}


class BasketIn(Schema):
    items: list[ItemIn] = Field(min_length=1, max_length=50)


def few_enough(items):
    counts = {}
    for item in items:
        counts[item.dish_id] = counts.get(item.dish_id, 0) + item.quantity
    if max(counts.values()) > 20:
        raise Problem(422, "too_many", "More than 20 of one dish? Please call us, so we can prepare for it.")
    return items


def sums_dict(sums):
    """Of an issued bill, or of what an order comes to now."""
    taxes = sums.taxes.all() if isinstance(sums, Bill) else sums.taxes
    return {
        "dishes": sums.items_total, "discount": sums.discount, "taxable": sums.taxable if sums.gst_inside else None,  # only when GST has to be taken out
        "service_charge": sums.service_charge, "rounding": sums.rounding, "total": sums.total,
        "taxes": [{"rate": f"{t.rate:f}", "cgst": t.cgst, "sgst": t.sgst, "igst": t.igst} for t in taxes],
    }  # fmt: skip


class QuoteIn(BasketIn):
    here: bool = False  # at a table or at the kiosk


@router.post("/site/quote", auth=guest)
def quote_basket(request, data: QuoteIn):
    return sums_dict(orders.quote(few_enough(data.items), data.here)[1])


# ---------------------------------------------------------------- bookings


@router.get("/site/booking-times", auth=guest)
def read_booking_times(request, day: Day, guests: int):
    if not Restaurant.current().online_bookings:
        return {"times": [], "taken": [], "reason": "off"}
    found = online_times(day, max(1, min(guests, 500)))
    return {"times": found.times, "taken": found.taken, "reason": found.reason}


class BookingIn(Schema):
    key: UUID
    starts_at: AwareDatetime
    guests: Annotated[int, Field(ge=1, le=500)]
    name: Name
    phone: Phone
    email: Email = ""
    note: Limited(300) = ""


def booking_dict(b):
    """What the holder of the link sees."""
    deposit = deposits.deposit_dict(b, short=True)
    return {
        "code": b.code, "status": "completed" if b.order_id and b.order.status == "closed" else b.for_the_guest, "starts_at": b.starts_at,
        "guests": b.guests, "name": b.name, "note": b.note, "reason": b.end_reason if b.status == "declined" else "",
        "can_cancel": b.status in HOLDS, "is_past": b.starts_at < timezone.now(),
        "deposit": deposit and {
            "asked": deposit["asked"], "received": deposit["received"], "held": deposit["held"], "due": deposit["due"] if b.status in HOLDS else 0,
            "upi": upi.code(deposit["due"] if b.status in HOLDS else 0, f"Booking {b.id}"),
        },
    }  # fmt: skip


@router.post("/site/bookings", auth=guest)
def make_booking(request, data: BookingIn):
    if not data.phone:
        raise Problem(422, "no_phone", "Check the marked fields.", {"phone": "We need a number to reach you."})
    slow_down(request, "booking", 12, 60)
    values = data.dict() | {"phone": tidy_phone(data.phone), "email": data.email.lower()}
    return booking_dict(book_online(**values, customer=request.customer))


def booking_by_code(code):
    return get_object_or_404(Booking.objects.select_related("order"), code=code)


@router.get("/site/bookings/{code}", auth=guest)
def read_booking(request, code: str):
    return booking_dict(booking_by_code(code))


@router.post("/site/bookings/{code}/cancel", auth=guest)
def cancel_booking(request, code: str):
    return booking_dict(cancel_by_guest(code))


# ---------------------------------------------------------------- at the table


@router.get("/site/tables/{code}", auth=guest)
def read_table(request, code: str):
    """What a phone learns from the printed code: which table it is, and whether it can join. Nothing about the bill."""
    table = orders.table_by_code(code)
    order = orders.open_order(table) if Restaurant.current().table_ordering else None
    order = order if order and orders.visit_of(order) else None
    joined = bool(order and orders.seat_at(order, request.device))
    return {
        "table": table.name,
        "state": "off" if not Restaurant.current().table_ordering else "joined" if joined else "open" if order else "closed",
        "needs_code": bool(order and not joined and orders.first_seat(order) and not tags.tap_of(request.device, table)),
        "opens": not order and tags.table_to_open(request.device) == table,  # this phone tapped the table: its first order opens it
        "order_id": order.id if joined else None,
    }


class JoinIn(Schema):
    name: Limited(60, 1)
    code: Limited(12) = ""
    key: Limited(40) = ""


@router.post("/site/tables/{code}/join", auth=guest)
def join_table(request, response: HttpResponse, code: str, data: JoinIn):
    slow_down(request, "join", 120)
    seat = orders.join(orders.table_by_code(code), device_of(request, response), data.name, code=data.code, key=data.key)
    return {"order_id": seat.order_id}


# ---------------------------------------------------------------- orders


def guest_order(request, order):
    """An order as its guest sees it: the dishes, how far they are, and what is to pay."""
    order = Order.objects.select_related("table").prefetch_related("lines", "tickets", "online_payments__refunds", "seats").get(pk=order.pk)
    bill = order.bills.exclude(status="cancelled").first()
    lines = [line for line in order.lines.all() if not line.part_of_id]
    live = [line for line in lines if line.status != S.CANCELLED]
    issued = bill and bill.status == "issued"
    visit = orders.visit_of(order) if order.table_id and order.status == "open" else None
    payments = list(bill.payments.all()) if issued else []
    if issued:
        money = bills.money_on(bill)
        sums = sums_dict(bill)
        paid, due = money.received, money.due
    else:
        draft = bill or Bill(order=order, pk=0)
        sums = sums_dict(bills.work_out_draft(draft)[1]) if live else None
        paid, due = 0, sums["total"] if sums else 0
    stage, is_open = orders.stage(order), order.status == Order.Status.OPEN
    table = bool(order.table_id)
    odd = any(p.status == "odd" and not p.solved_by_id for p in order.online_payments.all())
    started = any(line.status not in (S.WAITING, S.NEW, S.CANCELLED) for line in lines)
    accepted = stage not in ("waiting", "declined")
    rating = order.ratings.first()
    pages = list(order.online_payments.all())
    return {
        "id": order.id, "number": order.number, "kind": order.kind, "in_account": bool(request.customer and order.customer_id == request.customer.id), "place": order.place, "table_code": order.table.code if table and is_open else None,
        "stage": stage, "opened_at": order.opened_at, "note": order.note, "reason": order.cancel_reason if order.ended == "declined" else "",
        "lines": [
            {
                "id": line.id, "dish_id": line.dish_id, "name": line.name, "food_type": line.food_type, "options": line.options, "quantity": line.quantity,
                "amount": line.amount, "note": line.note, "status": line.status, "waits_for": line.ticket.waits_for if line.status == S.WAITING else "",
            }
            for line in lines
        ],
        "sums": sums, "paid": paid, "due": due if is_open else 0, "is_paid": order.is_paid, "bill": bill.number if issued else "",
        "paid_by": list(dict.fromkeys(p.method for p in payments)), "paid_at": max((p.at for p in payments), default=None),
        "name": order.guest_name, "phone": order.guest_phone, "bill_asked": bool(order.bill_asked_at), "waiter_called": bool(order.waiter_called_at),
        "payment_problem": odd,
        "pay_until": order.payable_since + online.PAY_WITHIN if stage == "to_pay" and order.payable_since else None,
        "last_payment": pages[0].status if pages else None,
        "refunds": [
            {"id": r.id, "amount": r.amount, "status": r.status, "at": r.at} for p in pages for r in p.refunds.all()
        ],
        "can": {
            "order": bool(visit) and not order.is_billed and Restaurant.current().table_ordering,
            "call": table and is_open,
            "ask_bill": table and is_open and bool(live) and not order.bill_asked_at and not issued,
            "pay": is_open and due > 0 and accepted and not odd and online.is_ready() and not (bill and bill.status == "draft" and bill.cashier_id),
            "cancel": not table and order.source == "website" and is_open and not started and not orders.paid_or_paying_now(order),
            "rate": order.is_paid and not rating and order.status == "closed" and order.closed_at > timezone.now() - orders.FOLLOW,
            "receipt": bool(issued),
        },
        "rating": rating and {"stars": rating.stars, "text": rating.text},
        "phones": [seat.name for seat in order.seats.all() if seat.name] if table and is_open else [],
        "join_code": visit.code if visit else "",
    }  # fmt: skip


@router.get("/site/orders", auth=guest)
def list_guest_orders(request):
    """The orders of this phone that still matter: for the way back after closing the page."""
    if not request.device:
        return {"orders": [], "tapped": None}
    table = tags.table_to_open(request.device)
    recent = Order.objects.filter(seats__device=request.device).filter(Q(status="open") | Q(closed_at__gt=timezone.now() - timedelta(hours=12)))
    return {
        "orders": [short_order(o) for o in add_totals(list(with_lines(recent)[:10]))],
        "tapped": table and {"code": table.code, "place": f"Table {table.name}"},
    }


def with_lines(found):
    return found.select_related("table").prefetch_related("lines", "tickets", "bills")


def short_order(order):
    bill = next((b for b in order.bills.all() if b.status == "issued"), None)
    whole = [line for line in order.lines.all() if not line.part_of_id]
    dishes = [line for line in whole if line.status != S.CANCELLED] or whole
    return {
        "id": order.id, "number": order.number, "kind": order.kind, "place": order.place, "stage": orders.stage(order), "opened_at": order.opened_at,
        "dishes": ", ".join(f"{line.quantity} × {line.name}" for line in dishes), "total": bill.total if bill else total(order) or sum(line.amount for line in dishes),
        "is_paid": order.is_paid, "bill": bill.number if bill else "", "count": sum(line.quantity for line in dishes),
        "table_code": order.table.code if order.table_id and order.status == "open" else None,
    }  # fmt: skip


class TakeawayIn(BasketIn):
    key: UUID
    total: Paise
    name: Name
    phone: Phone
    note: Limited(200) = ""


@router.post("/site/takeaway", auth=guest)
def order_takeaway(request, response: HttpResponse, data: TakeawayIn):
    if not data.phone:
        raise Problem(422, "no_phone", "Check the marked fields.", {"phone": "We need a number to reach you."})
    slow_down(request, "takeaway", 20)
    order = orders.order_takeaway(
        request, device_of(request, response), key=data.key, items=few_enough(data.items), total=data.total, name=data.name,
        phone=tidy_phone(data.phone), note=data.note,
    )  # fmt: skip
    return guest_order(request, order)


@router.get("/site/orders/{int:order_id}", auth=guest)
def read_guest_order(request, order_id: int):
    order = orders.order_for(request, order_id)
    online.look_again(order)
    return guest_order(request, order)


class SendIn(BasketIn):
    key: UUID
    pay_now: bool = False  # on the phone, before the kitchen starts


@router.post("/site/orders/{int:order_id}/send", auth=guest)
def send_more(request, order_id: int, data: SendIn):
    slow_down(request, "send", 200)
    orders.order_at_table(request, order_id, key=data.key, items=few_enough(data.items), pay_now=data.pay_now)
    return guest_order(request, orders.order_for(request, order_id))


@router.post("/site/orders/{int:order_id}/pay-at-register", auth=guest)
def pay_at_register(request, order_id: int):
    return guest_order(request, orders.pay_at_register(request, order_id))


class OpenIn(SendIn):
    name: Limited(60, 1)


@router.post("/site/tables/{code}/order", auth=guest)
def open_with_order(request, code: str, data: OpenIn):
    slow_down(request, "send", 200)
    order = tags.order_by_tap(request, code, name=data.name, key=data.key, items=few_enough(data.items), pay_now=data.pay_now)
    return guest_order(request, order)


class WhyIn(Schema):
    reason: Limited(200) = ""


@router.post("/site/orders/{int:order_id}/cancel", auth=guest)
def cancel_order(request, order_id: int, data: WhyIn):
    return guest_order(request, orders.cancel_by_guest(request, order_id, data.reason))


@router.post("/site/orders/{int:order_id}/call", auth=guest)
def call_waiter(request, order_id: int):
    return guest_order(request, orders.call_waiter(request, order_id))


@router.post("/site/orders/{int:order_id}/ask-bill", auth=guest)
def ask_for_bill(request, order_id: int):
    return guest_order(request, orders.ask_for_bill(request, order_id))


class PayIn(Schema):
    method: Literal["upi", "card"]


@router.post("/site/orders/{int:order_id}/pay", auth=guest)
def pay_order(request, order_id: int, data: PayIn):
    slow_down(request, "pay", 60)
    with transaction.atomic():
        order = orders.order_for(request, order_id, lock=True)
        if orders.stage(order) == "waiting":
            raise Problem(409, "not_accepted", "The restaurant has not accepted this order yet.")
        page = online.start_page(request, order, data.method, f"{settings.PUBLIC_URL}/orders/{order.id}", device=request.device)
    return {"url": page.page_url}


class RatingIn(Schema):
    stars: Annotated[int, Field(ge=1, le=5)]
    text: Limited(500) = ""


@router.post("/site/orders/{int:order_id}/rate", auth=guest)
def rate_order(request, order_id: int, data: RatingIn):
    order = orders.order_for(request, order_id)
    if not order.is_paid or order.status != "closed" or order.closed_at < timezone.now() - orders.FOLLOW:
        raise Problem(409, "cannot_rate", "You can rate an order for 14 days after it is paid.")
    Rating.objects.get_or_create(order=order, defaults={"stars": data.stars, "text": data.text, "device": request.device})
    return guest_order(request, order)


@router.get("/site/orders/{int:order_id}/invoice.pdf", auth=guest)
def read_guest_invoice(request, order_id: int):
    order = orders.order_for(request, order_id)
    return pdf.answer(pdf.invoice(get_object_or_404(Bill, order=order, status="issued")), download=True)


# ---------------------------------------------------------------- one bill, from the code on a staff screen or a printed bill


@router.get("/site/bills/{token}", auth=guest)
def read_bill(request, token: str):
    bill = get_object_or_404(Bill, pk=orders.bill_from_link(token))
    if bill.status == "draft":
        return bill_so_far(bill)
    online.look_again(bill.order)
    money = bills.money_on(bill)
    owes = bill.status == "issued" and money.due > 0
    can_pay = owes and online.is_ready() and bill.order.status == "open"
    return {
        "number": bill.number, "order": bill.order.number, "opened_at": bill.order.opened_at, "status": bill.status, "issued_at": bill.issued_at, "place": bill.order.place,
        "lines": [
            {"id": line.id, "name": line.name, "options": line.options, "quantity": line.quantity, "amount": line.amount} for line in bill.lines.all()
        ],
        "sums": sums_dict(bill),
        "paid": money.received, "due": 0 if bill.status == "cancelled" else money.due,
        "can_pay": can_pay,
        "upi": upi.code(money.due, str(bill)) if owes and not can_pay else None,
    }  # fmt: skip


def bill_so_far(bill):
    """The guests look at the sums before the bill is issued. The same page becomes the bill then."""
    lines, sums, _ = bills.work_out_draft(get_object_or_404(Bill, pk=bill.pk, order__status="open"))
    return {
        "number": "", "order": bill.order.number, "opened_at": bill.order.opened_at, "status": "draft", "issued_at": None, "place": bill.order.place, "paid": 0, "due": 0, "can_pay": False, "upi": None,
        "lines": [{"id": line.id, "name": line.name, "options": line.options, "quantity": line.quantity, "amount": line.amount} for line in lines],
        "sums": sums_dict(sums),
    }  # fmt: skip


@router.get("/site/bills/{token}/bill.pdf", auth=guest)
def read_bill_pdf(request, token: str):
    return pdf.answer(pdf.invoice(get_object_or_404(Bill.objects.exclude(status="draft"), pk=orders.bill_from_link(token))), download=True)


@router.post("/site/bills/{token}/pay", auth=guest)
def pay_bill(request, token: str, data: PayIn):
    slow_down(request, "pay", 60)
    bill = get_object_or_404(Bill, pk=orders.bill_from_link(token), status="issued")
    with transaction.atomic():
        order = Order.objects.select_for_update(of=("self",)).get(pk=bill.order_id)
        page = online.start_page(request, order, data.method, f"{settings.PUBLIC_URL}/bill/{quote(token)}", device=request.device)
    return {"url": page.page_url}


# ---------------------------------------------------------------- the payment provider


@router.post("/pay/message/{provider}", auth=None)
def provider_message(request, provider: str):
    """The provider says that something happened. We only take the page number from it, and then ask the provider ourselves."""
    kind = PROVIDERS.get(provider)
    talker = online.provider_for(provider, Restaurant.current().payments_are_live) if kind and kind.fields else None
    if not talker:
        raise Problem(404, "not_found", "That was not found.")
    try:
        ref = talker.page_in_message(request.headers, request.body)
    except (Refused, ValueError, KeyError, TypeError, AttributeError):
        raise Problem(400, "bad_message", "This message is not from the provider.") from None
    page = OnlinePayment.objects.filter(provider=provider, page_ref=ref).first() if ref else None
    if page:
        online.settle(page.id)
    return {"received": True}


class PractiseIn(Schema):
    pay: bool


@router.get("/site/practice/{key}", auth=guest)
def read_practice(request, key: str):
    page = practice_page(key)
    return {"amount": page.amount, "method": page.method, "status": page.status, "order_id": page.order_id}


@router.post("/site/practice/{key}", auth=guest)
def practise(request, key: str, data: PractiseIn):
    """Only on a demo server: the guest chooses what the pretend bank answers."""
    page = practice_page(key)
    if page.status == "open":
        online.settle(page.id, Report("paid", f"practice-{page.id}", page.amount) if data.pay else Report("closed"))
    return {"order_id": page.order_id}


def practice_page(key):
    if not settings.PRACTICE_PAYMENTS:
        raise Problem(404, "not_found", "That was not found.")
    return get_object_or_404(OnlinePayment, key=key, provider="practice")


# ---------------------------------------------------------------- issues


class IssueIn(Schema):
    kind: Issue.Kind
    text: Limited(1000, 5)
    order_id: int | None = None
    name: Limited(120) = ""
    contact: Limited(254) = ""


def issue_dict(issue):
    return {
        "id": issue.id, "kind": issue.kind, "kind_name": issue.get_kind_display(), "text": issue.text, "at": issue.at, "order_id": issue.order_id,
        "solved_at": issue.solved_at, "answer": issue.answer,
    }  # fmt: skip


@router.post("/site/issues", auth=guest)
def report_issue(request, response: HttpResponse, data: IssueIn):
    slow_down(request, "issue", 10, 60)
    order = orders.order_for(request, data.order_id) if data.order_id else None
    issue = Issue.objects.create(
        kind=data.kind, text=data.text, order=order, name=data.name, contact=data.contact, customer=request.customer,
        device=device_of(request, response),
    )  # fmt: skip
    return issue_dict(issue)


@router.get("/site/issues", auth=guest)
def list_my_issues(request):
    mine = Q(pk=None)
    if request.device:
        mine |= Q(device=request.device)
    if request.customer:
        mine |= Q(customer=request.customer)
    return {"issues": [issue_dict(i) for i in Issue.objects.filter(mine)[:50]]}


# ---------------------------------------------------------------- the account


class SignUpIn(Schema):
    name: Name
    phone: Phone = ""
    email: Email = ""
    password: Password
    agree: bool
    keep: bool = False
    friend_code: Limited(12) = ""


def check_strength(password, field="password"):
    try:
        if len(password) < 8:
            raise ValidationError("Use at least 8 characters.")
        for rule in (CommonPasswordValidator(), NumericPasswordValidator()):
            rule.validate(password)
    except ValidationError as error:
        raise Problem(422, "weak_password", "Choose a stronger password.", {field: " ".join(error.messages)}) from None


def save_account(customer):
    try:
        with transaction.atomic():
            customer.save()
    except IntegrityError as error:
        field, what = ("phone", "number") if "phone" in str(error) else ("email", "address")
        raise Problem(409, "taken", f"There is already an account with this {what}. Sign in instead.", {field: "Already used."}) from None


def adopt(request):
    """What this phone ordered and booked before signing in now also shows in the account."""
    if request.device:
        Order.objects.filter(seats__device=request.device, customer=None).update(customer=request.customer)


@router.post("/site/account", auth=guest)
def sign_up(request, response: HttpResponse, data: SignUpIn):
    slow_down(request, "sign-up", 10, 60)
    records.reachable(data.phone, data.email)
    check_strength(data.password)
    if not data.agree:
        raise Problem(422, "not_agreed", "Please agree to the terms first.", {"agree": "Needed for an account."})
    customer = Customer(name=data.name, phone=tidy_phone(data.phone), email=data.email.lower(), password=make_password(data.password), agreed_at=timezone.now())
    with transaction.atomic():
        save_account(customer)
        if data.friend_code:
            records.brought(customer.id, data.friend_code)
    sign_in(request, response, customer, data.keep)
    adopt(request)
    return account_dict(request.customer)


class SignInIn(Schema):
    login: Limited(254, 1)
    password: Password
    keep: bool = False


def by_login(login):
    accounts = Customer.objects.exclude(password="")
    return (accounts.filter(email=login.lower()) if "@" in login else accounts.filter(phone=tidy_phone(login)).exclude(phone="")).first()


@router.post("/site/account/sign-in", auth=guest)
def customer_sign_in(request, response: HttpResponse, data: SignInIn):
    address = client_address(request)
    login = data.login.lower() if "@" in data.login else tidy_phone(data.login)
    name, place = f"customer:{hashed(login)[:40]}|{address}", f"customer:{address}"
    tries = limits.take((name, 10), (place, 60))
    if not tries:
        raise Problem(429, "slow_down", "Too many tries. Please wait 15 minutes.")
    customer = by_login(data.login)
    # The same work and the same answer, whether the account exists or not.
    if not check_password(data.password, customer.password if customer else DUMMY) or not customer:
        raise Problem(400, "wrong_sign_in", "That number or address and password do not match.")
    limits.give_back(tries)
    limits.forget(name)
    sign_in(request, response, customer, data.keep)
    adopt(request)
    return account_dict(customer)


DUMMY = make_password("nobody has this password")


@router.post("/site/account/sign-out", auth=guest)
def customer_sign_out(request, response: HttpResponse):
    sign_out(request, response)
    return {"signed_out": True}


def account_dict(customer):
    restaurant = Restaurant.current()
    return {
        "name": customer.name, "phone": customer.phone, "email": customer.email, "no_adverts": customer.no_adverts,
        "points": customer.points, "points_worth": customer.points * restaurant.point_worth, "credit": customer.credit,
        "friend_code": records.friend_code(customer) if restaurant.friends_on else "",
        "friend_rules": {
            "for_you": restaurant.friend_points, "for_them": restaurant.new_friend_points, "from": restaurant.friend_smallest_bill,
        } if restaurant.friends_on else None,
    }  # fmt: skip


@router.get("/site/account", auth=customer_only)
def read_account(request):
    """The person's own details, orders and bookings, nobody else's."""
    me = request.customer
    return {
        **account_dict(me),
        "orders": [short_order(o) for o in add_totals(list(with_lines(me.orders.all())[:50]))],
        "bookings": [booking_dict(b) for b in deposits.with_deposits(me.bookings.select_related("order")).order_by("-starts_at")[:50]],
    }


class AccountIn(Schema):
    name: Name
    phone: Phone = ""
    email: Email = ""
    password: Password = ""  # needed for a new number or address
    no_adverts: bool = False


def confirm(request, password, field):
    tries = limits.take((f"customer-password:{request.customer.id}", 10))
    if not tries:
        raise Problem(429, "slow_down", "Too many tries. Please wait 15 minutes.")
    if not check_password(password, request.customer.password):
        raise Problem(400, "wrong_password", "Your password is not right.", {field: "Not right."})
    limits.give_back(tries)


@router.put("/site/account", auth=customer_only)
def change_account(request, data: AccountIn):
    me, phone, email = request.customer, tidy_phone(data.phone), data.email.lower()
    records.reachable(phone, email)
    if (phone, email) != (me.phone, me.email):
        confirm(request, data.password, "password")
    me.name, me.phone, me.email, me.no_adverts = data.name, phone, email, data.no_adverts
    save_account(me)
    return account_dict(me)


class NewPasswordIn(Schema):
    current: Password
    new: Password


@router.post("/site/account/password", auth=customer_only)
def change_password(request, data: NewPasswordIn):
    confirm(request, data.current, "current")
    check_strength(data.new, "new")
    me = request.customer
    me.password = make_password(data.new)
    me.save(update_fields=["password"])
    me.sign_ins.exclude(pk=request.sign_in.pk).delete()  # every other phone has to sign in again
    return {"saved": True}


class ForgotIn(Schema):
    email: Email


@router.post("/site/account/forgot", auth=guest)
def forgot_password(request, data: ForgotIn):
    slow_down(request, "forgot", 5)
    if not settings.EMAIL_HOST:
        raise Problem(409, "no_email", "We cannot send email at the moment. Please call us.")
    customer = by_login(data.email) if "@" in data.email else None
    if customer:
        token = signing.dumps([customer.id, customer.password[-16:]], salt="restroflow.customer-reset")
        mail.in_background(mail.password_link, customer, f"{settings.PUBLIC_URL}/account/reset/{quote(token)}")
    return {"sent": True}


class ResetIn(Schema):
    token: Limited(400)
    new: Password


@router.post("/site/account/reset", auth=guest)
def reset_password(request, data: ResetIn):
    slow_down(request, "reset", 20)
    try:
        customer_id, was = signing.loads(data.token, salt="restroflow.customer-reset", max_age=30 * 60)
        customer = Customer.objects.filter(pk=customer_id).first()
    except signing.BadSignature:
        customer = None
    if not customer or not customer.password or customer.password[-16:] != was:  # a new password ends the link
        raise Problem(400, "bad_link", "This link has ended or was already used. Ask for a new one.")
    check_strength(data.new, "new")
    customer.password = make_password(data.new)
    customer.save(update_fields=["password"])
    customer.sign_ins.all().delete()
    return {"changed": True}


@router.post("/site/no-more/{token}", auth=guest)
def no_more_letters(request, token: Limited(200)):
    slow_down(request, "no-more", 20)
    letters.stop(token)
    return {"stopped": True}


class DeleteIn(Schema):
    password: Password


@router.post("/site/account/delete", auth=customer_only)
@transaction.atomic
def delete_account(request, response: HttpResponse, data: DeleteIn):
    """Takes the person out of our records. Issued bills keep what the tax law wants kept."""
    me = request.customer
    if not check_password(data.password, me.password):
        raise Problem(400, "wrong_password", "Your password is not right.", {"password": "Not right."})
    if me.orders.filter(status="open").exists():
        raise Problem(409, "order_open", "You have an open order. Please finish it first.")
    for booking in me.bookings.filter(status__in=HOLDS):
        cancel_by_guest(booking.code)
    records.erase(me)
    sign_out(request, response)
    return {"deleted": True}
