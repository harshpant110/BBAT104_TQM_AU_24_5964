"""What staff do for guests: website orders, phones at the tables, bookings, ratings and complaints."""

from datetime import timedelta
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.db.models import Avg, Count
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field

from money import deposits
from people.access import Problem, SignedIn, needs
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
from service.floor import add_totals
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
OPENS_TABLES = needs("handle_guest_orders", "take_orders")


@router.get("/guest-orders", auth=needs("handle_guest_orders"))
def list_guest_orders(request):
    """Open orders from the website, the kiosk, delivery apps and other software, with what waits for an answer first."""
    from connections.platforms import not_taken

    found = Order.objects.filter(status="open").exclude(source="staff").select_related("table", "waiter").prefetch_related("lines", "tickets")
    rows = []
    for order in add_totals(list(found)):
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


@router.get("/guest-setup", auth=needs("edit_restaurant"))
def read_guest_setup(request):
    """Why nobody can book on the website, and whether guests may order now."""
    return {"setup": bookings.setup_problem(), "is_paused": Restaurant.current().is_paused}


@router.post("/guest-orders/pause", auth=needs("handle_guest_orders", "edit_restaurant"))
def pause(request, data: PauseIn):
    if Restaurant.objects.filter(pk=1).exclude(is_paused=data.paused).update(is_paused=data.paused):
        record(request, "online_orders_paused" if data.paused else "online_orders_resumed")
    return {"is_paused": data.paused}


# ---------------------------------------------------------------- phones at a table


def visit_dict(order, visit):
    """`qr` is what guests scan from the staff screen. It is new every 30 seconds, so the screen asks again and again."""
    link = f"{settings.PUBLIC_URL}/t/{order.table.code}?k={orders.screen_key(order)}"
    return {"qr": qr_code(link), "code": visit.code, "open_until": visit.open_until, "locked": visit.wrong_tries >= orders.MOST_TRIES}


def table_for_guests(table_id):
    if not Restaurant.current().table_ordering:
        raise Problem(409, "no_table_ordering", "Guests cannot order at the table. The Owner can switch that on.")
    return get_object_or_404(Table.objects.select_for_update(of=("self",)), pk=table_id, is_active=True)


def visit_at(table):
    order = orders.open_order(table)
    visit = order and orders.visit_of(order)
    if not visit:
        raise Problem(409, "table_closed", f"{table} is not open for guests.")
    return order, visit


@router.post("/tables/{int:table_id}/guests/open", auth=OPENS_TABLES)
@transaction.atomic
def open_for_guests(request, table_id: int):
    """Lets the guests of a table order from their phones, or starts that again with a new code."""
    table = table_for_guests(table_id)
    order = rules.occupy(request, table)
    visit = orders.open_visit(order)
    record(request, "table_visit_opened", subject=table)
    return visit_dict(order, visit)


@router.get("/tables/{int:table_id}/guests", auth=OPENS_TABLES)
@transaction.atomic
def read_guest_code(request, table_id: int):
    return visit_dict(*visit_at(table_for_guests(table_id)))


@router.post("/tables/{int:table_id}/guests/close", auth=OPENS_TABLES)
@transaction.atomic
def close_for_guests(request, table_id: int):
    """No phone can order at this table any more. If nobody ordered anything, the table is free again."""
    table = table_for_guests(table_id)
    order, visit = visit_at(table)
    visit.open_until = timezone.now()
    visit.save(update_fields=["open_until"])
    record(request, "table_visit_closed", subject=table)
    rules.end_if_empty(request, order, "Closed for guests")
    return {"ok": True}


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


@router.get("/tables/{int:table_id}/card", auth=needs("take_orders", "watch_service", "manage_tables"))
def read_table_card(request, table_id: int):
    """The printed code of one table."""
    return table_card(get_object_or_404(Table, pk=table_id, is_active=True))


@router.get("/table-cards", auth=needs("manage_tables", "edit_website"))
def list_table_cards(request):
    """For printing: a code for every table, and one for the menu."""
    menu = f"{settings.PUBLIC_URL}/our-menu"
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
    full = user.can("manage_bookings")  # everybody else reads who comes and when, but not how to reach them
    return {
        "id": b.id, "status": b.status, "status_name": b.get_status_display(), "starts_at": b.starts_at, "guests": b.guests,
        "table": b.table and {"id": b.table_id, "name": b.table.name, "label": b.table.label, "seats": b.table.seats}, "name": b.name, "phone": b.phone if full else "",
        "email": b.email if full else "", "note": b.note, "by_guest": b.made_by_id is None,
        "whatsapp": whatsapp(b.phone, about_booking(b)) if full and b.phone else "", "made_at": b.made_at, "made_by": b.made_by.full_name if b.made_by else "Website",
        "order_id": b.order_id, "order_number": b.order.number if b.order else "", "end_reason": b.end_reason, "ended_by_guest": b.ended_by_guest,
        "deposit": deposits.deposit_dict(b) if full else None,
    }  # fmt: skip


SEES_BOOKINGS = needs("manage_bookings", "take_orders", "take_payments", "watch_service", "manage_tables")
MOST = 500


def with_people(found, user):
    found = found.select_related("table", "made_by", "order")
    return [booking_dict(b, user) for b in (deposits.with_deposits(found) if user.can("manage_bookings") else found)]


@router.get("/bookings", auth=SEES_BOOKINGS)
def list_bookings(request, since: Day | None = None, until: Day | None = None, all_days: bool = False):
    """The bookings of some days, today if nobody says which, or the newest of all days."""
    found, today = Booking.objects.order_by("starts_at", "id"), timezone.localdate()
    if all_days:
        found = found.filter(pk__in=list(Booking.objects.order_by("-starts_at").values_list("id", flat=True)[:MOST]))
    else:
        since, until = since or today, until or since or today
        found = found.filter(starts_at__gte=hours.at(since, "00:00"), starts_at__lt=hours.at(until + timedelta(days=1), "00:00"))
    can_change = request.user.can("manage_bookings")
    return {"bookings": with_people(found, request.user), "can_change": can_change, "setup": bookings.setup_problem() if can_change else ""}


@router.get("/bookings/month", auth=SignedIn())
def read_month(request, month: Day):
    """A month of bookings. Everybody reads how many come; who comes is for those who welcome them."""
    first, user = month.replace(day=1), request.user
    start, end = bookings.month_of(first)
    access = "full" if user.can("manage_bookings") else "operational" if any(user.can(code) for code in SEES_BOOKINGS.any_of) else "summary"
    found = Booking.objects.filter(starts_at__gte=start, starts_at__lt=end).order_by("starts_at", "id")
    return {"access": access, "days": bookings.per_day(first), "bookings": with_people(found, user) if access != "summary" else []}


@router.get("/bookings/{int:booking_id}", auth=needs("manage_bookings"))
def read_booking(request, booking_id: int):
    get_object_or_404(Booking, pk=booking_id)
    return with_people(Booking.objects.filter(pk=booking_id), request.user)[0]


@router.get("/bookings/free-tables", auth=needs("manage_bookings"))
def list_free_tables(request, starts_at: Moment, booking: int | None = None):
    """Every table, and whether it is taken around that time."""
    but = Booking.objects.filter(pk=booking).first() if booking else None
    free = {table.id for table in bookings.free_tables(starts_at, but)}
    tables = Table.objects.filter(is_active=True, is_hidden=False)
    return {"tables": [{"id": t.id, "name": t.name, "label": t.label, "section": t.section, "seats": t.seats, "taken": t.id not in free} for t in tables]}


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


class StatusIn(Schema):
    status: Literal["confirmed", "seated", "completed", "cancelled", "no_show"]
    reason: Limited(200) = ""


@router.post("/bookings/{int:booking_id}/status", auth=needs("manage_bookings"))
def set_booking_status(request, booking_id: int, data: StatusIn):
    return booking_dict(rules.set_booking(request, booking_id, data.status, data.reason), request.user)


# ---------------------------------------------------------------- ratings and issues

FEEDBACK = needs("read_feedback")


@router.get("/ratings", auth=FEEDBACK)
def list_ratings(request, since: Day | None = None, until: Day | None = None):
    """How many stars guests gave in this time, and the newest 300 ratings. The Owner reads them without names."""
    found = Rating.objects.select_related("order__customer")
    if since:
        found = found.filter(at__date__gte=since)
    if until:
        found = found.filter(at__date__lte=until)
    sums = found.aggregate(count=Count("id"), average=Avg("stars"))
    spread = {row["stars"]: row["n"] for row in found.order_by().values("stars").annotate(n=Count("id"))}
    hide = request.user.role == Role.OWNER
    return {
        "count": sums["count"], "average": sums["average"] and round(sums["average"], 1), "spread": [{"stars": n, "count": spread.get(n, 0)} for n in (5, 4, 3, 2, 1)],
        "ratings": [
            {"id": r.id, "order_id": r.order_id, "number": r.order.number, "stars": r.stars, "text": r.text, "at": r.at,
             "guest": "" if hide else r.order.customer.name if r.order.customer else r.order.guest_name}
            for r in found[:300]
        ],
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


def only_the_owner(request, place):
    if place in ("logo", "opening") and not request.user.can("edit_restaurant"):
        raise Problem(403, "not_allowed", "Only the Owner changes the logo and the first photo.")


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
    only_the_owner(request, place)
    if not alone and SitePhoto.objects.filter(place=place).count() >= MOST_PHOTOS:
        raise Problem(409, "enough_photos", f"There are {MOST_PHOTOS} photos already. Remove one first.")
    photo = keep_photo(read_upload(request), size=(600, 600) if place == "logo" else (1800, 1800), square=False, least=0 if place == "logo" else 200)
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
    only_the_owner(request, photo.place)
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

