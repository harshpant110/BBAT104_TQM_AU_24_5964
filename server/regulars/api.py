"""Customers, points, vouchers, happy hours, gift cards and messages."""

from datetime import date, time
from typing import Annotated, Literal
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.db.models import Count, Q, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import AfterValidator, Field, model_validator

from guests.models import Customer
from money import pdf
from money.api import VoucherCode
from money.bills import uses, why_not, with_due
from money.models import BY_HAND, Bill, HappyHour, Voucher
from people.access import Problem, needs
from people.audit import record
from people.fields import Day, Email, Limited, Name, Paise, Percent, Phone, Reason, SomePaise
from restaurant.api import read, save
from restaurant.models import Restaurant
from restaurant.sheets import download
from restaurant.words import percent as percent_text
from restaurant.words import rupees, whatsapp
from service.api import order_dict

from . import ledger, letters, records
from .models import GiftCard, KeptLetter, Letter, Move

router = Router()
SEES, OFFERS, RULES = needs("see_customers"), needs("manage_offers"), needs("edit_money_rules")
PAGE = 50
SomePercent = Annotated[Percent, Field(gt=0)]

# ---------------------------------------------------------------- customers


def customer_row(c):
    return {
        "id": c.id, "name": c.name, "phone": c.phone, "email": c.email, "points": c.points, "credit": c.credit, "is_active": c.is_active,
        "has_account": bool(c.password),
    }  # fmt: skip


def visits_row(c):
    return {**customer_row(c), "visits": c.visits, "last_visit": c.last_visit}


@router.get("/customers", auth=SEES)
def list_customers(request, text: Limited(60) = "", state: Literal["active", "closed"] = "active", page: int = 1):
    found = records.known().filter(is_active=state == "active")
    if text:
        found = found.filter(records.matching(text))
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(records.with_visits(found.order_by("name", "id"))[start : start + PAGE + 1])
    return {"customers": [visits_row(c) for c in rows[:PAGE]], "more": len(rows) > PAGE}


@router.get("/customers/find", auth=SEES)
def find_customers(request, text: Limited(60, 3)):
    """While somebody types a number or a name."""
    found = records.known().filter(is_active=True).filter(records.matching(text)).order_by("name", "id")
    return {"customers": [customer_row(c) for c in found[:8]]}


@router.get("/customers/rules", auth=SEES)
def read_customer_rules(request):
    """What the screens need to know of the Owner's rules."""
    r = Restaurant.current()
    return {"friends_on": r.friends_on, "points_per": r.points_per, "point_worth": r.point_worth}


def in_the_past(day):
    if day and day > timezone.localdate():
        raise ValueError("This day is still to come.")
    return day


Birthday = Annotated[date, Field(ge=date(1900, 1, 1)), AfterValidator(in_the_past)]


class AddressIn(Schema):
    name: Limited(40) = ""
    text: Limited(300, 3)


class CustomerIn(Schema):
    name: Name
    phone: Phone = ""
    email: Email = ""
    birthday: Birthday | None = None
    anniversary: Birthday | None = None
    allergies: Limited(300) = ""
    note: Limited(500) = ""
    addresses: list[AddressIn] = Field([], max_length=records.MOST_ADDRESSES)
    is_active: bool = True
    no_adverts: bool = False


class NewCustomerIn(CustomerIn):
    friend_code: Limited(12) = ""


def move_dict(m):
    return {
        "id": m.id, "what": m.what, "why": m.get_why_display(), "change": m.change, "after": m.after, "note": m.note, "at": m.at,
        "by": m.by.full_name if m.by else "", "bill": m.bill and {"id": m.bill_id, "number": m.bill.number},
    }  # fmt: skip


def customer_dict(c):
    c = records.with_visits(Customer.objects.select_related("brought_by")).get(pk=c.pk)
    restaurant = Restaurant.current()
    bills = with_due(Bill.objects.filter(order__customer=c, status="issued")).select_related("order__table").order_by("-id")
    used = Voucher.objects.filter(discounts__bill__order__customer=c, discounts__bill__status="issued", discounts__taken_off__gt=0, discounts__removed_at=None)
    twins = records.known().filter(phone=c.phone).exclude(pk=c.pk) if c.phone else []
    return {
        **visits_row(c), "birthday": c.birthday, "anniversary": c.anniversary, "allergies": c.allergies, "note": c.note, "addresses": c.addresses,
        "no_adverts": c.no_adverts, "since": c.created_at, "spent": records.spent(c), "worth": c.points * restaurant.point_worth,
        "owes": sum(b.due for b in bills if b.due > 0),
        "bills": [{"id": b.id, "number": b.number, "day": b.day, "place": b.order.place, "total": b.total, "due": b.due} for b in bills[:20]],
        "moves": [move_dict(m) for m in c.moves.select_related("by", "bill")[:50]],
        "vouchers": list(used.values("code").order_by("code").annotate(times=Count("discounts"), off=Sum("discounts__taken_off"))),
        "gift_cards": [card_dict(card) for card in c.gift_cards.select_related("customer", "by")],
        "friends_on": restaurant.friends_on, "friend_code": records.friend_code(c) if restaurant.friends_on and c.is_active else "",
        "brought_by": c.brought_by and c.brought_by.name, "brought_at": c.brought_at, "brought": c.brought.count(),
        "twins": [{"id": t.id, "name": t.name} for t in twins],
    }  # fmt: skip


@router.post("/customers", auth=SEES)
def add_customer(request, data: NewCustomerIn):
    values = data.dict()
    return customer_dict(records.save_customer(request, None, values, friend_code=values.pop("friend_code")))


def live_customer(customer_id):
    """A record that was joined with another one leads to that one."""
    found = get_object_or_404(Customer, pk=customer_id)
    return get_object_or_404(records.known(), pk=found.joined_into_id or found.pk)


@router.get("/customers/{int:customer_id}", auth=SEES)
def read_customer(request, customer_id: int):
    return customer_dict(live_customer(customer_id))


@router.put("/customers/{int:customer_id}", auth=SEES)
def change_customer(request, customer_id: int, data: CustomerIn):
    return customer_dict(records.save_customer(request, get_object_or_404(records.known(), pk=customer_id), data.dict()))


class FriendIn(Schema):
    friend_code: Limited(12, 1)


@router.post("/customers/{int:customer_id}/friend", auth=SEES)
def name_friend(request, customer_id: int, data: FriendIn):
    return customer_dict(records.brought(get_object_or_404(records.known(), pk=customer_id).id, data.friend_code))


class JoinIn(Schema):
    other_id: int


@router.post("/customers/{int:customer_id}/join", auth=OFFERS)
def join_customers(request, customer_id: int, data: JoinIn):
    return customer_dict(records.join(request, customer_id, data.other_id))


@router.post("/customers/{int:customer_id}/delete", auth=OFFERS)
def delete_customer(request, customer_id: int):
    records.delete_customer(request, customer_id)
    return {"deleted": True}


class PointsIn(Schema):
    change: Annotated[int, Field(ge=-1_000_000, le=1_000_000, strict=True)]
    reason: Reason


@router.post("/customers/{int:customer_id}/points", auth=OFFERS)
@transaction.atomic
def correct_points(request, customer_id: int, data: PointsIn):
    customer = ledger.hold(get_object_or_404(records.known(), pk=customer_id).id)[customer_id]
    if not data.change:
        raise Problem(422, "no_change", "Say how many points to add or take off.", {"change": "Not zero."})
    ledger.write(customer, Move.What.POINTS, Move.Why.CORRECTED, data.change, note=data.reason, by=request.user)
    record(request, "points_corrected", subject=f"Customer {customer.id}", reason=data.reason, points=data.change)
    return customer_dict(customer)


class WhoseIn(Schema):
    customer_id: int | None


@router.put("/orders/{int:order_id}/customer", auth=SEES)
def give_order(request, order_id: int, data: WhoseIn):
    return order_dict(records.give_order(order_id, data.customer_id), request.user)


# ---------------------------------------------------------------- the rules, set by the Owner


class PointsRulesIn(Schema):
    points_per: SomePaise | None
    point_worth: Annotated[SomePaise, Field(le=100_000)]
    friends_on: bool
    friend_points: Annotated[int, Field(ge=0, le=10_000)]
    new_friend_points: Annotated[int, Field(ge=0, le=10_000)]
    friend_smallest_bill: Paise


@router.get("/points-rules", auth=RULES)
def read_points_rules(request):
    return read(PointsRulesIn)


@router.put("/points-rules", auth=RULES)
def change_points_rules(request, data: PointsRulesIn):
    return save(request, data, "points_rules_changed")


# ---------------------------------------------------------------- vouchers and happy hours


class OfferIn(Schema):
    percent: SomePercent | None = None
    amount: SomePaise | None = None
    is_on: bool = True

    @model_validator(mode="after")
    def _one_of(self):
        if (self.percent is None) == (self.amount is None):
            raise ValueError("Enter a percentage or an amount.")
        return self


def offer_dict(o):
    return {"id": o.id, "percent": o.percent and f"{o.percent:f}", "amount": o.amount, "is_on": o.is_on, "off": percent_text(o.percent) if o.percent else rupees(o.amount)}


def voucher_dict(v):
    held = uses(v)
    return {
        **offer_dict(v), "code": v.code, "smallest_bill": v.smallest_bill, "most_off": v.most_off, "first_day": v.first_day, "last_day": v.last_day,
        "most_uses": v.most_uses, "used": held.filter(bill__order__is_paid=True).count(), "held": held.filter(bill__order__is_paid=False).count(),
        "given": held.aggregate(sum=Sum("taken_off"))["sum"] or 0, "problem": why_not(v, v.smallest_bill),
    }  # fmt: skip


class VoucherIn(OfferIn):
    smallest_bill: Paise = 0
    most_off: SomePaise | None = None
    first_day: Day | None = None
    last_day: Day | None = None
    most_uses: Annotated[int, Field(ge=1, le=1_000_000)] | None = None

    @model_validator(mode="after")
    def _days_in_order(self):
        if self.first_day and self.last_day and self.last_day < self.first_day:
            raise ValueError("The last day is before the first day.")
        return self


class NewVoucherIn(VoucherIn):
    code: VoucherCode


def vouchers():
    return {"vouchers": [voucher_dict(v) for v in Voucher.objects.all()[:200]]}


@router.get("/vouchers", auth=OFFERS)
def list_vouchers(request):
    return vouchers()


@router.post("/vouchers", auth=OFFERS)
@transaction.atomic
def add_voucher(request, data: NewVoucherIn):
    voucher, made = Voucher.objects.get_or_create(code=data.code, defaults={**data.dict(exclude={"code"}), "made_by": request.user})
    if not made:
        raise Problem(409, "code_used", "This code was used before. Choose another one.", {"code": "Already used."})
    record(request, "voucher_saved", subject=voucher, off=voucher_dict(voucher)["off"])
    return vouchers()


@router.put("/vouchers/{int:voucher_id}", auth=OFFERS)
@transaction.atomic
def change_voucher(request, voucher_id: int, data: VoucherIn):
    """Bills that are issued keep what they got."""
    voucher = get_object_or_404(Voucher.objects.select_for_update(), pk=voucher_id)
    for field, value in data.dict().items():
        setattr(voucher, field, value)
    voucher.save()
    record(request, "voucher_saved", subject=voucher, off=voucher_dict(voucher)["off"], is_on=voucher.is_on)
    return vouchers()


class HappyHourIn(OfferIn):
    name: Limited(60, 2)
    days: list[Annotated[int, Field(ge=0, le=6)]] = Field(min_length=1, max_length=7)
    starts: time
    ends: time

    @model_validator(mode="after")
    def _some_time(self):
        if self.starts == self.ends:
            raise ValueError("The end has to be another time than the start.")
        self.days = sorted(set(self.days))
        return self


def happy_hours():
    return {"happy_hours": [{**offer_dict(h), "name": h.name, "days": h.days, "starts": h.starts, "ends": h.ends} for h in HappyHour.objects.all()]}


@router.get("/happy-hours", auth=OFFERS)
def list_happy_hours(request):
    return happy_hours()


@router.post("/happy-hours", auth=OFFERS)
@transaction.atomic
def add_happy_hour(request, data: HappyHourIn):
    hour = HappyHour.objects.create(**data.dict(), made_by=request.user)
    record(request, "happy_hour_saved", subject=hour, off=offer_dict(hour)["off"])
    return happy_hours()


@router.put("/happy-hours/{int:hour_id}", auth=OFFERS)
@transaction.atomic
def change_happy_hour(request, hour_id: int, data: HappyHourIn):
    hour = get_object_or_404(HappyHour.objects.select_for_update(), pk=hour_id)
    for field, value in data.dict().items():
        setattr(hour, field, value)
    hour.save()
    record(request, "happy_hour_saved", subject=hour, off=offer_dict(hour)["off"], is_on=hour.is_on)
    return happy_hours()


# ---------------------------------------------------------------- gift cards


def card_dict(card):
    return {
        "id": card.id, "ending": card.ending, "value": card.value, "left": card.left, "is_on": card.is_on, "at": card.at, "by": card.by.full_name,
        "paid_by": card.paid_by, "note": card.note, "customer": card.customer and {"id": card.customer_id, "name": card.customer.name},
    }  # fmt: skip


class CardIn(Schema):
    key: UUID
    value: Annotated[SomePaise, Field(le=10_000_000)]
    paid_by: Literal["", *BY_HAND]
    reference: Limited(60) = ""
    customer_id: int | None = None
    note: Limited(200) = ""


@router.get("/gift-cards", auth=SEES)
def list_gift_cards(request, text: Limited(60) = "", page: int = 1):
    found = GiftCard.objects.select_related("customer", "by")
    if text:
        found = found.filter(Q(ending=text.upper()[-4:]) | Q(customer__name__icontains=text) | Q(note__icontains=text))
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    return {
        "cards": [card_dict(c) for c in rows[:PAGE]], "more": len(rows) > PAGE,
        "left": GiftCard.objects.filter(is_on=True).aggregate(sum=Sum("left"))["sum"] or 0,
    }  # fmt: skip


@router.post("/gift-cards", auth=SEES)
@transaction.atomic
def make_gift_card(request, data: CardIn):
    if data.customer_id:
        get_object_or_404(records.known(), pk=data.customer_id, is_active=True)
    card = ledger.make_card(request, **data.dict())
    return {**card_dict(card), "code": ledger.written(ledger.code_for(card.key))}


class CardCodeIn(Schema):
    code: Limited(40, 4)


@router.post("/gift-cards/look", auth=needs("see_customers", "take_payments"))
def look_at_card(request, data: CardCodeIn):
    card = ledger.find_card(data.code)
    moves = card.moves.select_related("by", "bill")
    return {**card_dict(card), "customer": None, "moves": [move_dict(m) for m in moves]}


@router.get("/gift-cards/{int:card_id}/slip.pdf", auth=SEES)
def print_card(request, card_id: int, download: bool = False):
    """The card on paper, with its whole code: for whoever sold it, on that day, and for the Manager."""
    card = get_object_or_404(GiftCard.objects.select_related("by"), pk=card_id)
    if not request.user.can("manage_offers") and (card.by_id != request.user.id or card.day != Restaurant.current().day_of()):
        raise Problem(403, "not_allowed", "Ask a Manager to print this gift card again.")
    code = ledger.code_for(card.key)
    if card.code_hash != ledger.hashed(code):
        raise Problem(409, "code_lost", "The code of this card cannot be read any more, because the server got a new secret key.")
    return pdf.answer(pdf.gift_card(card, ledger.written(code)), download)


class SwitchIn(Schema):
    is_on: bool


@router.put("/gift-cards/{int:card_id}", auth=OFFERS)
@transaction.atomic
def switch_card(request, card_id: int, data: SwitchIn):
    """For a card that was lost or stolen. What is left on it stays there."""
    card = get_object_or_404(GiftCard.objects.select_for_update(), pk=card_id)
    if card.is_on != data.is_on:
        card.is_on = data.is_on
        card.save(update_fields=["is_on"])
        record(request, "gift_card_switched", subject=card, is_on=data.is_on)
    return card_dict(card)


# ---------------------------------------------------------------- messages


class LetterIn(Schema):
    group: Literal[tuple(Letter.Group)]
    way: Literal[tuple(Letter.Way)]
    subject: Limited(120) = ""
    text: Limited(600, 5)


def letter_dict(letter):
    return {
        "id": letter.id, "group": letter.get_group_display(), "group_code": letter.group, "way": letter.way, "way_name": letter.get_way_display(), "subject": letter.subject, "text": letter.text,
        "at": letter.at, "by": letter.by.full_name, "people": letter.people, "sent": letter.sent, "failed": letter.failed,
    }  # fmt: skip


@router.get("/letters", auth=OFFERS)
def list_letters(request):
    unsent = Q(recipients__sent_at=None)
    rows = Letter.objects.select_related("by").annotate(
        people=Count("recipients"), sent=Count("recipients", filter=~unsent), failed=Count("recipients", filter=unsent & Q(recipients__tries__gte=letters.MOST_TRIES))
    )
    return {
        "letters": [letter_dict(row) for row in rows[:50]],
        "kept": list(KeptLetter.objects.values("id", "name", "group", "way", "subject", "text")),
        "groups": [
            {"code": group.value, "name": group.label, **{way.value: letters.people_in(group, way).count() for way in Letter.Way}} for group in Letter.Group
        ],
        "email_works": bool(settings.EMAIL_HOST), "can_take_list": request.user.can("export_reports"), "most": letters.MOST_PEOPLE,
    }  # fmt: skip


class KeptLetterIn(LetterIn):
    name: Limited(60, 2)


@router.post("/letters/kept", auth=OFFERS)
def keep_letter(request, data: KeptLetterIn):
    """The same name again replaces what was kept under it."""
    if KeptLetter.objects.exclude(name=data.name).count() >= 50:
        raise Problem(409, "enough", "There are 50 kept messages already. Remove one first.")
    kept, _ = KeptLetter.objects.update_or_create(name=data.name, defaults=data.dict(exclude={"name"}))
    record(request, "letter_kept", subject=kept)
    return list_letters(request)


@router.delete("/letters/kept/{int:kept_id}", auth=OFFERS)
def drop_kept_letter(request, kept_id: int):
    kept = get_object_or_404(KeptLetter, pk=kept_id)
    record(request, "letter_kept", subject=kept, removed=True)
    kept.delete()
    return list_letters(request)


@router.post("/letters", auth=OFFERS)
def write_letter(request, data: LetterIn):
    letters.write_letter(request, **data.dict())
    return list_letters(request)


@router.get("/letters/{int:letter_id}/list.{kind}", auth=OFFERS)
def take_list(request, letter_id: int, kind: Literal["csv", "xlsx"]):
    """Names and numbers for an SMS service, with a link for each that opens WhatsApp with the message written."""
    letter = get_object_or_404(Letter, pk=letter_id, way=Letter.Way.PHONE)
    if not request.user.can("export_reports"):
        raise Problem(403, "not_allowed", "Only people who may download reports can get a list of phone numbers.")
    # Whoever said no since then is not on it any more.
    people = Customer.objects.filter(letters__letter=letter, no_adverts=False, is_active=True).exclude(phone="").order_by("name", "id")
    record(request, "report_taken", subject=letter, file=kind)
    rows = [["Name", "Phone", "Message", "WhatsApp"], *([c.name, c.phone, letter.text, whatsapp(c.phone, letter.text)] for c in people)]
    return download(f"message-{letter.id}", {"People": rows}, kind)

