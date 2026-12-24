"""What staff do for guests: website orders, phones at the tables, bookings, ratings and complaints."""

from datetime import timedelta
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.db.models import Avg, Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field

from money import deposits
from people.access import Problem, needs
from people.audit import record
from people.fields import Day, Email, Limited, Moment, Name, Phone, Reason
from people.permissions import Role
from restaurant import hours
from restaurant.models import Restaurant
from restaurant.qr import qr_code
from restaurant.words import whatsapp
from service import bookings
from service import orders as rules
from service.api import contact, order_dict, order_row
from service.menu import drop_unused_photo, keep_photo, read_upload
from service.models import Booking, Order, Table, new_table_code

from . import orders
from .mail import about_booking
from .models import Issue, Rating, SitePhoto
from .visitors import tidy_phone

router = Router()
PAGE = 50

# ---------------------------------------------------------------- orders from guests

HANDLES = needs("handle_guest_orders", "take_orders", "manage_orders")


@router.get("/guest-orders", auth=needs("handle_guest_orders"))
def list_guest_orders(request):
    """Open orders from the website, the kiosk, delivery apps and other software, with what waits for an answer first."""
    from connections.platforms import not_taken

    found = Order.objects.filter(status="open").exclude(source="staff").select_related("table", "waiter").prefetch_related("lines", "tickets")
    rows = []
    for order in found:
        waiting = next((t for t in order.tickets.all() if t.waits_for in ("staff", "payment")), None)
        rows.append(
            {
                **order_row(order, request.user), **contact(order, request.user), "note": order.note, "stage": orders.stage(order),
                "ticket_id": waiting and waiting.id, "waits_for": waiting.waits_for if waiting else "",
                "dishes": [
                    {"name": line.name, "quantity": line.quantity, "options": line.options, "note": line.note}
                    for line in order.lines.all() if not line.part_of_id
                ],
            }
        )  # fmt: skip
    rank = {"staff": 0, "payment": 2, "": 1}
    rows.sort(key=lambda r: (rank[r["waits_for"]], r["opened_at"]))
    return {"orders": rows, "is_paused": Restaurant.current().is_paused, "not_taken": not_taken()}


class AnswerIn(Schema):
    accept: bool
    reason: Limited(300) = ""
    without_payment: bool = False


@router.post("/tickets/{int:ticket_id}/answer", auth=HANDLES)
def answer_ticket(request, ticket_id: int, data: AnswerIn):
    return order_dict(orders.answer_ticket(request, ticket_id, data.accept, data.reason, data.without_payment), request.user)


class PauseIn(Schema):
    paused: bool


@router.post("/guest-orders/pause", auth=needs("handle_guest_orders"))
def pause(request, data: PauseIn):
    if Restaurant.objects.filter(pk=1).exclude(is_paused=data.paused).update(is_paused=data.paused):
        record(request, "online_orders_paused" if data.paused else "online_orders_resumed")
    return {"is_paused": data.paused}


# ---------------------------------------------------------------- phones at a table


def visit_dict(order):
    visit = orders.visit_of(order)
    link = f"{settings.PUBLIC_URL}/t/{order.table.code}?k={orders.screen_key(order)}"
    return {
        "code": visit.code, "locked": visit.wrong_tries >= orders.MOST_TRIES, "qr": qr_code(link),
        "phones": [
            {"id": seat.id, "name": seat.name, "way": seat.get_way_display(), "joined_at": seat.joined_at} for seat in order.seats.order_by("id")
        ],
    }  # fmt: skip


def table_order(user, order_id):
    order = rules.order_to_change(user, order_id)
    if not order.table_id or not Restaurant.current().table_ordering:
        raise Problem(409, "no_table_ordering", "Guests cannot order at the table. The Owner can switch that on.")
    return order


@router.get("/orders/{int:order_id}/phones", auth=HANDLES)
@transaction.atomic
def read_phones(request, order_id: int):
    """The code for the guests at this table, and which phones have joined."""
    return visit_dict(table_order(request.user, order_id))


@router.post("/orders/{int:order_id}/phones/reset", auth=HANDLES)
@transaction.atomic
def reset_phones(request, order_id: int):
    order = table_order(request.user, order_id)
    orders.reset_visit(request, order)
    return visit_dict(order)


@router.post("/tables/{int:table_id}/new-code", auth=needs("manage_tables"))
@transaction.atomic
def replace_table_code(request, table_id: int):
    """The printed code of this table stops working at once."""
    table = get_object_or_404(Table.objects.select_for_update(of=("self",)), pk=table_id, is_active=True)
    table.code = new_table_code()
    table.save(update_fields=["code"])
    record(request, "table_code_changed", subject=table)
    return table_card(table)


def table_card(table):
    link = f"{settings.PUBLIC_URL}/t/{table.code}"
    return {"id": table.id, "name": table.name, "section": table.section, "seats": table.seats, "link": link, "qr": qr_code(link)}


@router.get("/table-cards", auth=needs("manage_tables", "edit_website"))
def list_table_cards(request):
    """For printing: a code for every table, and one for the menu."""
    menu = f"{settings.PUBLIC_URL}/menu"
    return {
        "restaurant": Restaurant.current().name, "table_ordering": Restaurant.current().table_ordering, "menu": {"link": menu, "qr": qr_code(menu)},
        "tables": [table_card(t) for t in Table.objects.filter(is_active=True)],
    }  # fmt: skip


@router.get("/bills/{int:bill_id}/guest-link", auth=needs("take_payments"))
def read_bill_link(request, bill_id: int):
    """A code the guests scan to see this bill and pay it on their phone."""
    from money.models import Bill

    bill = get_object_or_404(Bill, pk=bill_id)
    link = f"{settings.PUBLIC_URL}/bill/{quote(orders.bill_link(bill.id))}"
    return {"link": link, "qr": qr_code(link)}


# ---------------------------------------------------------------- bookings


def booking_dict(b, user):
    hide = user.role == Role.OWNER or not (user.can("manage_bookings") or user.can("take_orders"))  # the kitchen only needs to know how many come
    return {
        "id": b.id, "status": b.status, "status_name": b.get_status_display(), "starts_at": b.starts_at, "guests": b.guests,
        "table": {"id": b.table_id, "name": b.table.name, "seats": b.table.seats}, "name": "" if hide else b.name, "phone": "" if hide else b.phone,
        "email": "" if hide else b.email, "note": "" if hide and user.role != Role.OWNER else b.note, "by_guest": b.made_by_id is None,
        "whatsapp": "" if hide or not b.phone else whatsapp(b.phone, about_booking(b)), "made_at": b.made_at, "made_by": b.made_by.full_name if b.made_by else "Website",
        "order_id": b.order_id, "end_reason": b.end_reason, "ended_by_guest": b.ended_by_guest, "is_held": bookings.is_held(b),
        "deposit": deposits.deposit_dict(b) if user.can("manage_bookings") else None,
    }  # fmt: skip


SEES_BOOKINGS = needs("manage_bookings", "take_orders", "work_kitchen")


@router.get("/bookings", auth=SEES_BOOKINGS)
def list_bookings(
    request, since: Day | None = None, until: Day | None = None, text: Limited(60) = "", asked: bool = False, of: Literal["", "online", "staff"] = "",
):  # fmt: skip
    today = timezone.localdate()
    since, until = since or today, until or since or today
    found = deposits.with_deposits(bookings.seen_by(request.user)).select_related("table", "made_by").order_by("starts_at")
    if of:
        found = found.filter(made_by__isnull=of == "online")
    can_change = request.user.can("manage_bookings")
    if not can_change and not request.user.can("take_orders"):
        text = ""  # a search would tell the kitchen who comes
    asked_too = found.filter(status="asked", starts_at__gt=timezone.now())
    if text:
        found = found.filter(Q(name__icontains=text) | Q(phone__contains=text.replace(" ", "")) | Q(table__name__iexact=text)).order_by("-starts_at")
    elif not asked:
        found = found.filter(starts_at__gte=hours.at(since, "00:00"), starts_at__lt=hours.at(until + timedelta(days=1), "00:00"))
    else:
        found = asked_too
    return {
        "bookings": [booking_dict(b, request.user) for b in found[:300]],
        "asked": asked_too.count(),
        "money_left": [booking_dict(b, request.user) for b in deposits.with_deposits(bookings.seen_by(request.user).select_related("table", "made_by")).filter(pk__in=deposits.forgotten())] if can_change else [],
        "can_change": can_change,
    }


@router.get("/bookings/month", auth=SEES_BOOKINGS)
def read_month(request, month: Day):
    """How many come on each day of a month. Cancelled bookings do not count."""
    return {"days": bookings.per_day(bookings.seen_by(request.user), month.replace(day=1))}


@router.get("/bookings/free-tables", auth=needs("manage_bookings"))
def list_free_tables(request, starts_at: Moment, booking: int | None = None):
    but = Booking.objects.filter(pk=booking).first() if booking else None
    return {"tables": [{"id": t.id, "name": t.name, "section": t.section, "seats": t.seats} for t in bookings.free_tables(starts_at, but)]}


class BookingIn(Schema):
    starts_at: Moment
    guests: Annotated[int, Field(ge=1, le=500)]
    table_id: int | None = None
    name: Name
    phone: Phone = ""
    email: Email = ""
    note: Limited(300) = ""

    def values(self):
        return self.dict(exclude={"key"}) | {"phone": tidy_phone(self.phone), "email": self.email.lower()}


class NewBookingIn(BookingIn):
    key: UUID


@router.post("/bookings", auth=needs("manage_bookings"))
def make_booking(request, data: NewBookingIn):
    return booking_dict(bookings.book_by_staff(request, key=data.key, **data.values()), request.user)


@router.put("/bookings/{int:booking_id}", auth=needs("manage_bookings"))
def change_booking(request, booking_id: int, data: BookingIn):
    return booking_dict(bookings.change_booking(request, booking_id, **data.values()), request.user)


class SayIn(Schema):
    yes: bool
    reason: Limited(200) = ""


@router.post("/bookings/{int:booking_id}/answer", auth=needs("manage_bookings"))
def answer_booking(request, booking_id: int, data: SayIn):
    return booking_dict(bookings.answer_booking(request, booking_id, data.yes, data.reason), request.user)


class EndIn(Schema):
    how: Literal["cancelled", "no_show"]
    reason: Limited(200) = ""


@router.post("/bookings/{int:booking_id}/end", auth=needs("manage_bookings"))
def end_booking(request, booking_id: int, data: EndIn):
    return booking_dict(bookings.close_booking(request, booking_id, data.how, data.reason), request.user)


class SeatIn(Schema):
    key: UUID
    waiter_id: int | None = None


@router.post("/bookings/{int:booking_id}/seat", auth=needs("take_orders"))
def seat_booking(request, booking_id: int, data: SeatIn):
    """The guests are here: opens the order of their table."""
    get_object_or_404(bookings.seen_by(request.user), pk=booking_id)
    return order_dict(rules.seat_booking(request, booking_id, key=data.key, waiter_id=data.waiter_id), request.user)


# ---------------------------------------------------------------- ratings and issues

FEEDBACK = needs("read_feedback")


@router.get("/ratings", auth=FEEDBACK)
def list_ratings(request, stars: int | None = None, since: Day | None = None, until: Day | None = None, page: int = 1):
    found = Rating.objects.select_related("order__table")
    if since:
        found = found.filter(at__date__gte=since)
    if until:
        found = found.filter(at__date__lte=until)
    summary = found.aggregate(count=Count("id"), average=Avg("stars"))
    recent = found.filter(at__gt=timezone.now() - timedelta(days=30)).aggregate(count=Count("id"), average=Avg("stars"))
    spread = {row["stars"]: row["n"] for row in found.order_by().values("stars").annotate(n=Count("id"))}
    if stars:
        found = found.filter(stars=stars)
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    rounded = lambda figures: {**figures, "average": figures["average"] and round(figures["average"], 1)}  # noqa: E731
    return {
        "all": rounded(summary), "recent": rounded(recent), "spread": [{"stars": n, "count": spread.get(n, 0)} for n in (5, 4, 3, 2, 1)],
        "ratings": [
            {"id": r.id, "order_id": r.order_id, "kind": r.order.kind, "place": r.order.table.name if r.order.table else "Takeaway", "stars": r.stars,
             "text": r.text, "at": r.at}
            for r in rows[:PAGE]
        ],
        "more": len(rows) > PAGE,
    }  # fmt: skip


def staff_issue(i, user):
    hide = user.role == Role.OWNER
    return {
        "id": i.id, "kind": i.kind, "kind_name": i.get_kind_display(), "text": i.text, "at": i.at, "order_id": i.order_id,
        "name": "" if hide else i.name or (i.customer.name if i.customer else ""),
        "contact": "" if hide else i.contact or (i.customer.phone or i.customer.email if i.customer else ""),
        "from": "Website" if not i.made_by else i.made_by.full_name, "solved_at": i.solved_at, "solved_by": i.solved_by and i.solved_by.full_name,
        "answer": i.answer,
    }  # fmt: skip


@router.get("/issues", auth=FEEDBACK)
def list_issues(request, solved: bool = False, page: int = 1):
    found = Issue.objects.filter(solved_at__isnull=not solved).select_related("customer", "made_by", "solved_by")
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    return {"issues": [staff_issue(i, request.user) for i in rows[:PAGE]], "more": len(rows) > PAGE}


class StaffIssueIn(Schema):
    kind: Issue.Kind
    text: Limited(1000, 5)
    order_id: int | None = None
    name: Limited(120) = ""
    contact: Limited(254) = ""


@router.post("/issues", auth=needs("take_orders", "take_payments", "read_feedback"))
def note_issue(request, data: StaffIssueIn):
    """Staff write down what a guest told them."""
    order = get_object_or_404(rules.visible_orders(request.user), pk=data.order_id) if data.order_id else None
    issue = Issue.objects.create(kind=data.kind, text=data.text, order=order, name=data.name, contact=data.contact, made_by=request.user)
    record(request, "issue_noted", subject=issue)
    return staff_issue(issue, request.user)


class SolvedIn(Schema):
    answer: Reason


@router.post("/issues/{int:issue_id}/solve", auth=FEEDBACK)
@transaction.atomic
def solve_issue(request, issue_id: int, data: SolvedIn):
    issue = get_object_or_404(Issue.objects.select_for_update(), pk=issue_id)
    if issue.solved_at:
        raise Problem(409, "already_decided", "Someone has already solved this.")
    issue.solved_at, issue.solved_by, issue.answer = timezone.now(), request.user, data.answer
    issue.save()
    record(request, "issue_solved", subject=issue, reason=data.answer)
    return staff_issue(issue, request.user)


# ---------------------------------------------------------------- photos on the website

EDITS = needs("edit_website")
MOST_PHOTOS = 60


def site_photos():
    return {
        "photos": [
            {
                "id": p.id, "place": p.place, "url": f"/menu/photo/{p.photo_id}.webp", "caption": p.caption, "description": p.description,
                "is_shown": p.is_shown,
            }
            for p in SitePhoto.objects.all()
        ]
    }  # fmt: skip


@router.get("/site-photos", auth=EDITS)
def list_site_photos(request):
    return site_photos()


@router.post("/site-photos/add/{place}", auth=EDITS)
@transaction.atomic
def add_site_photo(request, place: SitePhoto.Place):
    """The logo and the opening photo replace the one before; the two collections grow up to 60 each."""
    alone = place in ("logo", "opening")
    if place == "logo" and not request.user.can("edit_restaurant"):
        raise Problem(403, "not_allowed", "Only the Owner changes the logo.")
    if not alone and SitePhoto.objects.filter(place=place).count() >= MOST_PHOTOS:
        raise Problem(409, "enough_photos", f"There are {MOST_PHOTOS} photos already. Remove one first.")
    photo = keep_photo(read_upload(request), size=(600, 600) if place == "logo" else (1800, 1800), square=False)
    old = SitePhoto.objects.filter(place=place).first() if alone else None
    if old:
        code, old.photo = old.photo_id, photo
        old.save(update_fields=["photo"])
        drop_unused_photo(code)
    else:
        SitePhoto.objects.create(place=place, photo=photo, position=SitePhoto.objects.filter(place=place).count())
    record(request, "website_photo_changed", subject=place.label)
    return site_photos()


class SitePhotoIn(Schema):
    caption: Limited(120) = ""
    description: Limited(200) = ""
    is_shown: bool = True


def photo_to_change(request, photo_id):
    photo = get_object_or_404(SitePhoto.objects.select_for_update(), pk=photo_id)
    if photo.place == "logo" and not request.user.can("edit_restaurant"):
        raise Problem(403, "not_allowed", "Only the Owner changes the logo.")
    return photo


@router.put("/site-photos/{int:photo_id}", auth=EDITS)
@transaction.atomic
def change_site_photo(request, photo_id: int, data: SitePhotoIn):
    photo = photo_to_change(request, photo_id)
    for field, value in data.dict().items():
        setattr(photo, field, value)
    photo.save()
    record(request, "website_photo_changed", subject=photo.get_place_display())
    return site_photos()


@router.delete("/site-photos/{int:photo_id}", auth=EDITS)
@transaction.atomic
def remove_site_photo(request, photo_id: int):
    photo = photo_to_change(request, photo_id)
    code, place = photo.photo_id, photo.get_place_display()
    photo.delete()
    drop_unused_photo(code)
    record(request, "website_photo_changed", subject=place)
    return site_photos()


class OrderOfPhotosIn(Schema):
    ids: list[int] = Field(max_length=200)


@router.post("/site-photos/sort", auth=EDITS)
@transaction.atomic
def sort_site_photos(request, data: OrderOfPhotosIn):
    for position, photo_id in enumerate(data.ids):
        SitePhoto.objects.filter(pk=photo_id).update(position=position)
    return site_photos()

