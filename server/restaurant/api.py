from datetime import time
from decimal import Decimal
from typing import Annotated

from django.db import transaction
from ninja import Router, Schema
from pydantic import AfterValidator, Field, StringConstraints, model_validator

from people import audit
from people.access import needs
from people.fields import Email, GstRate, Limited, Name, Phone, Text

from .gstin import is_valid_gstin
from .models import Backup, GstSplit, GstStatus, Restaurant, closed_all_week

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


class RestaurantIn(Schema):
    name: Name
    legal_name: Limited(160) = ""
    address: Text = ""
    phone: Phone = ""
    email: Email = ""
    invoice_footer: Text = ""
    opening_hours: list[Annotated[list[Slot], Field(max_length=3)]] = Field(default_factory=closed_all_week, min_length=7, max_length=7)
    gstin: Annotated[Limited(15, to_upper=True), AfterValidator(valid_gstin)] = ""
    gst_status: GstStatus = GstStatus.NONE
    gst_split: GstSplit = GstSplit.CGST_SGST
    gst_rate: GstRate = Decimal("5.00")
    invoice_prefix: Annotated[Limited(3, to_upper=True), StringConstraints(pattern=r"^[A-Z0-9]*$")] = ""

    @model_validator(mode="after")
    def _registered_needs_gstin(self):
        if self.gst_status != GstStatus.NONE and not self.gstin:
            raise ValueError("Enter your GSTIN, or choose “Not registered”.")
        return self


class ServiceSettingsIn(Schema):
    service_charge_percent: Annotated[GstRate, Field(le=20)]
    round_to_rupee: bool
    kitchen_target_minutes: Annotated[int, Field(ge=1, le=240)]


def read(schema):
    restaurant = Restaurant.objects.get()
    return plain({field: getattr(restaurant, field) for field in schema.model_fields})


def plain(values):
    """The way settings travel and are compared: percentages as text, so 5 and 5.00 are the same."""
    return {k: f"{v:.2f}" if k.endswith(("_percent", "_rate")) and v is not None else v for k, v in values.items()}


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
    return read(RestaurantIn)


@router.put("/restaurant", auth=needs("edit_restaurant"))
def change_restaurant(request, data: RestaurantIn):
    return save(request, data, "restaurant_changed")


@router.get("/service-settings", auth=needs("edit_service_settings"))
def read_service_settings(request):
    return read(ServiceSettingsIn)


@router.put("/service-settings", auth=needs("edit_service_settings"))
def change_service_settings(request, data: ServiceSettingsIn):
    return save(request, data, "service_settings_changed")


@router.get("/backups/last", auth=needs("edit_restaurant"))
def read_last_backup(request):
    """The last tested backup, so the Owner notices when they stop."""
    good = Backup.objects.filter(is_good=True).order_by("-id").first()
    last = Backup.objects.order_by("-id").first()
    return {"last_good": good and good.at, "last_failed": None if not last or last.is_good else {"at": last.at, "note": last.note}}
