import re
from datetime import date, time
from decimal import Decimal
from typing import Annotated, Literal

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import AfterValidator, Field, StringConstraints, model_validator

from people import audit
from people.access import Problem, needs
from people.fields import Day, Email, GstRate, Limited, Name, Paise, Percent, Phone, Text

from .gstin import STATES, is_valid_gstin
from .hours import overlap
from .models import Closure, GstStatus, Restaurant, SpecialDay

router = Router()


def valid_gstin(value):
    if value and not is_valid_gstin(value):
        raise ValueError("This is not a valid GSTIN. Check it against your certificate.")
    return value


def _slot(value):
    if value[0] == value[1]:
        raise ValueError("Opening and closing time are the same.")
    return value


def _time(value):
    time.fromisoformat(value)
    return value


Clock = Annotated[str, StringConstraints(pattern=r"^\d\d:\d\d$"), AfterValidator(_time)]
# A closing time before the opening time means after midnight.
Slot = Annotated[list[Clock], Field(min_length=2, max_length=2), AfterValidator(_slot)]


def _apart(value):
    if overlap(value):
        raise ValueError("Two periods on one day run into each other.")
    return sorted(value)


DayHours = Annotated[list[Slot], Field(max_length=3), AfterValidator(_apart)]


def _https(value):
    if value and (not re.match(r"^https://[^/\s]+\.[^\s]+$", value)):
        raise ValueError("Copy the whole address. It starts with https://")
    return value


WebAddress = Annotated[Limited(500), AfterValidator(_https)]


class RestaurantIn(Schema):
    name: Name
    legal_name: Limited(160) = ""
    trade_name: Limited(160) = ""
    branch_name: Limited(80, 1) = "Main Branch"
    address: Text = ""
    phone: Phone = ""
    email: Email = ""
    invoice_footer: Text = ""
    gstin: Annotated[Limited(15, to_upper=True), AfterValidator(valid_gstin)] = ""
    gst_status: GstStatus = GstStatus.NONE
    gst_since: Day | None = None
    supply_state: Literal["", *STATES] = ""
    hsn: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^([0-9]{4}|[0-9]{6}|[0-9]{8})$")] = "996331"
    gst_rate: GstRate = Decimal("5.00")
    no_kitchen: bool = False
    fast_kitchen: bool = False
    invoice_prefix: Annotated[Limited(3, to_upper=True), StringConstraints(pattern=r"^[A-Z0-9]*$")] = ""

    @model_validator(mode="after")
    def _registered_needs_gstin(self):
        if self.gst_status != GstStatus.NONE and not self.gstin:
            raise ValueError("Enter your GSTIN, or choose “Not registered”.")
        return self


class LinkIn(Schema):
    name: Limited(40, 1)
    url: Annotated[WebAddress, Field(min_length=1)]


class WebsiteIn(Schema):
    """What the website says. Empty fields do not show there."""

    tagline: Limited(160) = ""
    story: Limited(5000) = ""
    booking_note: Limited(500) = ""
    takeaway_note: Limited(500) = ""


class SiteAddress(Schema):
    line1: Limited(120) = ""
    line2: Limited(120) = ""
    city: Limited(80) = ""
    region: Limited(80) = ""
    postal_code: Limited(12) = ""
    country: Limited(60) = ""


class IdentityIn(Schema):
    """Who the restaurant is and where: only the Owner changes it."""

    name: Name
    phone: Phone = ""
    email: Email = ""
    site_address: SiteAddress = SiteAddress()
    latitude: Annotated[Decimal, Field(ge=-90, le=90, decimal_places=6)] | None = None
    longitude: Annotated[Decimal, Field(ge=-180, le=180, decimal_places=6)] | None = None
    directions: Limited(1000) = ""
    map_link: WebAddress = ""
    links: list[LinkIn] = Field(default=[], max_length=15)

    @model_validator(mode="after")
    def _both_or_none(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Give both latitude and longitude, or neither.")
        return self


class HoursIn(Schema):
    opening_hours: list[DayHours] = Field(min_length=7, max_length=7)


class GuestRulesIn(Schema):
    """What guests can do by themselves."""

    online_bookings: bool
    bookings_wait: bool
    booking_emails: bool
    booking_reminders: bool
    reminder_hours: Annotated[int, Field(ge=1, le=168)]
    table_ordering: bool
    first_table_order_waits: bool
    online_takeaway: bool
    takeaway_waits: bool
    smallest_takeaway: Paise


class ServiceSettingsIn(Schema):
    service_charge_percent: Percent
    service_charge_amount: Paise = 0
    round_to_rupee: bool
    kitchen_target_minutes: Annotated[int, Field(ge=1, le=240)]


def read(schema):
    restaurant = Restaurant.objects.get()
    return plain({field: getattr(restaurant, field) for field in schema.model_fields})


def plain(values):
    """The way settings travel and are compared: percentages and days as text, so 5 and 5.00 are the same."""
    return {
        k: f"{v.normalize():f}"
        if k in ("latitude", "longitude") and v is not None
        else f"{v:.2f}"
        if k.endswith(("_percent", "_rate")) and v is not None
        else v.isoformat()
        if isinstance(v, date)
        else v
        for k, v in values.items()
    }


@transaction.atomic
def save(request, data, action):
    """Saves one group of settings and records what changed."""
    restaurant = Restaurant.objects.select_for_update().get()
    new = data.dict()
    changed = audit.changes(plain({field: getattr(restaurant, field) for field in new}), plain(new))
    if changed:
        for field in changed:
            setattr(restaurant, field, new[field])
        restaurant.save(update_fields=list(changed))
        audit.record(request, action, subject=restaurant, **changed)
    return read(type(data))


@router.get("/restaurant", auth=needs("edit_restaurant"))
def read_restaurant(request):
    return {**read(RestaurantIn), "states": STATES}


@router.put("/restaurant", auth=needs("edit_restaurant"))
def change_restaurant(request, data: RestaurantIn):
    return {**save(request, data, "restaurant_changed"), "states": STATES}


@router.get("/service-settings", auth=needs("edit_service_settings"))
def read_service_settings(request):
    return read(ServiceSettingsIn)


@router.put("/service-settings", auth=needs("edit_service_settings"))
def change_service_settings(request, data: ServiceSettingsIn):
    return save(request, data, "service_settings_changed")


EDITS_SITE = needs("edit_website")


@router.get("/website", auth=EDITS_SITE)
def read_website(request):
    return {**read(WebsiteIn), "identity": read(IdentityIn)}


@router.put("/website/identity", auth=needs("edit_restaurant"))
def change_identity(request, data: IdentityIn):
    return save(request, data, "restaurant_changed")


@router.put("/website", auth=EDITS_SITE)
def change_website(request, data: WebsiteIn):
    return save(request, data, "website_changed")


def opening():
    today = timezone.localdate()
    return {
        **read(HoursIn),
        "special_days": [{"id": d.id, "day": d.day, "hours": d.hours, "note": d.note} for d in SpecialDay.objects.filter(day__gte=today)],
        "closures": [{"id": c.id, "first": c.first, "last": c.last, "note": c.note} for c in Closure.objects.filter(last__gte=today)],
    }


@router.get("/opening", auth=EDITS_SITE)
def read_opening(request):
    return opening()


@router.put("/opening/week", auth=EDITS_SITE)
def change_week(request, data: HoursIn):
    save(request, data, "opening_changed")
    return opening()


class SpecialDayIn(Schema):
    day: Day
    hours: DayHours = []
    note: Limited(160) = ""


@router.post("/opening/days", auth=EDITS_SITE)
@transaction.atomic
def set_special_day(request, data: SpecialDayIn):
    """Other hours for one date. Saving the same date again replaces them."""
    if data.day < timezone.localdate():
        raise Problem(422, "past", "Choose a day from today on.", {"day": "This day is over."})
    row, _ = SpecialDay.objects.update_or_create(day=data.day, defaults={"hours": data.hours, "note": data.note})
    audit.record(request, "opening_changed", subject=row, hours=", ".join(" to ".join(h) for h in data.hours) or "closed", note=data.note)
    return opening()


@router.delete("/opening/days/{int:day_id}", auth=EDITS_SITE)
@transaction.atomic
def remove_special_day(request, day_id: int):
    row = get_object_or_404(SpecialDay, pk=day_id)
    row.delete()
    audit.record(request, "opening_changed", subject=row, hours="as every week")
    return opening()


class ClosureIn(Schema):
    first: Day
    last: Day
    note: Limited(160) = ""


@router.post("/opening/closures", auth=EDITS_SITE)
@transaction.atomic
def add_closure(request, data: ClosureIn):
    if data.last < data.first or (data.last - data.first).days > 366:
        raise Problem(422, "bad_dates", "Check the dates.", {"last": "From the first day on, and at most a year."})
    if data.last < timezone.localdate():
        raise Problem(422, "past", "Choose days from today on.", {"last": "This day is over."})
    row = Closure.objects.create(**data.dict())
    audit.record(request, "opening_changed", subject=f"Closed {row}", note=data.note)
    return opening()


@router.delete("/opening/closures/{int:closure_id}", auth=EDITS_SITE)
@transaction.atomic
def remove_closure(request, closure_id: int):
    row = get_object_or_404(Closure, pk=closure_id)
    audit.record(request, "opening_changed", subject=f"Open again {row}")
    row.delete()
    return opening()


@router.get("/guest-rules", auth=needs("edit_restaurant"))
def read_guest_rules(request):
    return read(GuestRulesIn)


@router.put("/guest-rules", auth=needs("edit_restaurant"))
def change_guest_rules(request, data: GuestRulesIn):
    return save(request, data, "guest_rules_changed")
