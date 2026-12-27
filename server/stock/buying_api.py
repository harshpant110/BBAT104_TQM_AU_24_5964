"""Suppliers, requests, offers, orders, goods in, supplier invoices, and what to buy."""

from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import AfterValidator, Field, StringConstraints

from money.api import period
from people.access import Problem
from people.audit import changes, record
from people.fields import Day, Email, Limited, Paise, Percent, Phone, Reason, SomePaise
from restaurant.api import valid_gstin
from restaurant.models import Restaurant
from service.api import person

from . import buying
from .api import PAGE, RUN, WRITE, Qty, Unit
from .models import Delivery, Invoice, Offer, PayWay, Purchase, Supplier, Wanted

router = Router()


def line_dict(line, **more):
    return {
        "id": line.id, "item_id": line.item_id, "item": line.item.name, "stock_unit": line.item.unit, "amount": line.typed, "unit": line.typed_unit,
        "in_stock_unit": line.amount, "price": line.price, "value": line.value, **more,
    }  # fmt: skip


class LineIn(Schema):
    item_id: int
    amount: Qty
    unit: Unit = ""
    price: Paise | None = None


class GoodsLineIn(LineIn):
    order_line_id: int | None = None
    place_id: int | None = None
    batch_number: Limited(60) = ""
    use_by: Day | None = None


Lines = Annotated[list[LineIn], Field(min_length=1, max_length=200)]


def typed(lines):
    return [buying.Line(**line.dict()) for line in lines]


# ---------------------------------------------------------------- suppliers

DETAILS = ("name", "contact", "phone", "email", "address", "gstin", "notes", "is_active")


def supplier_dict(supplier, figures):
    return {"id": supplier.id, **{field: getattr(supplier, field) for field in DETAILS}, **figures[supplier.id]}


@router.get("/suppliers", auth=RUN)
def list_suppliers(request):
    figures = buying.supplier_figures()
    return [supplier_dict(supplier, figures) for supplier in Supplier.objects.all()]


class SupplierIn(Schema):
    name: Limited(120, 1)
    contact: Limited(120) = ""
    phone: Phone = ""
    email: Email = ""
    address: Limited(300) = ""
    gstin: Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, max_length=15), AfterValidator(valid_gstin)] = ""
    notes: Limited(500) = ""
    is_active: bool = True


def save_supplier(request, supplier, data, action):
    before = {field: getattr(supplier, field) for field in DETAILS}
    for field, value in data.dict().items():
        setattr(supplier, field, value)
    try:
        with transaction.atomic():
            supplier.save()
    except IntegrityError:
        raise Problem(409, "name_taken", "Another supplier already has this name.", {"name": "Used already."}) from None
    record(request, action, subject=supplier, **({} if action == "supplier_added" else changes(before, data.dict())))
    return supplier_dict(supplier, buying.supplier_figures())


@router.post("/suppliers", auth=RUN)
@transaction.atomic
def add_supplier(request, data: SupplierIn):
    return save_supplier(request, Supplier(), data, "supplier_added")


@router.put("/suppliers/{int:supplier_id}", auth=RUN)
@transaction.atomic
def change_supplier(request, supplier_id: int, data: SupplierIn):
    return save_supplier(request, get_object_or_404(Supplier.objects.select_for_update(), pk=supplier_id), data, "supplier_changed")


# ---------------------------------------------------------------- requests


def wanted_dict(wanted):
    return {
        "id": wanted.id, "status": wanted.status, "status_name": wanted.get_status_display(), "is_urgent": wanted.is_urgent, "note": wanted.note,
        "asked_by": person(wanted.asked_by), "asked_at": wanted.asked_at, "decided_by": person(wanted.decided_by), "decided_at": wanted.decided_at,
        "answer": wanted.answer,
        "lines": [
            {
                "id": line.id, "item_id": line.item_id, "item": line.item.name, "amount": line.typed, "unit": line.typed_unit, "purchase_id": line.purchase_id,
                "supplier_id": line.item.supplier_id,
            }
            for line in wanted.lines.all()
        ],
    }  # fmt: skip


def seen_wanted(user):
    found = Wanted.objects.select_related("asked_by", "decided_by").prefetch_related("lines__item")
    return found if user.can("manage_stock") else found.filter(asked_by=user)


@router.get("/stock/wanted", auth=WRITE)
def list_wanted(request, page: int = 1):
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(seen_wanted(request.user)[start : start + PAGE + 1])
    return {"rows": [wanted_dict(wanted) for wanted in rows[:PAGE]], "more": len(rows) > PAGE}


class WantedIn(Schema):
    key: UUID
    lines: Lines
    is_urgent: bool = False
    note: Limited(300) = ""


@router.post("/stock/wanted", auth=WRITE)
def ask_for_goods(request, data: WantedIn):
    return wanted_dict(buying.want(request, data.key, typed(data.lines), data.is_urgent, data.note))


class AnswerIn(Schema):
    approve: bool
    note: Limited(300) = ""


@router.post("/stock/wanted/{int:wanted_id}/decide", auth=RUN)
def decide_wanted(request, wanted_id: int, data: AnswerIn):
    return wanted_dict(buying.answer(request, wanted_id, data.approve, data.note))


# ---------------------------------------------------------------- offers


def offer_dict(offer):
    return {
        "id": offer.id, "supplier_id": offer.supplier_id, "supplier": offer.supplier.name, "holds_until": offer.holds_until, "note": offer.note,
        "at": offer.at, "by": person(offer.by), "is_active": offer.is_active, "purchase_id": offer.purchase_id,
        "is_late": offer.holds_until is not None and offer.holds_until < timezone.localdate(),
        # Prices are compared for one of the item's own units, whatever pack the supplier named.
        "lines": [line_dict(line, each=round(buying.per_unit(line), 2)) for line in offer.lines.all()],
    }  # fmt: skip


@router.get("/stock/offers", auth=RUN)
def list_offers(request, closed: bool | None = None):
    found = Offer.objects.filter(**({} if closed is None else {"is_active": not closed})).select_related("supplier", "by").prefetch_related("lines__item")
    return [offer_dict(offer) for offer in found[:200]]


class OfferIn(Schema):
    supplier_id: int
    holds_until: Day | None = None
    note: Limited(300) = ""
    lines: Lines


@router.post("/stock/offers", auth=RUN)
def add_offer(request, data: OfferIn):
    return offer_dict(buying.note_offer(request, data.supplier_id, data.holds_until, data.note, typed(data.lines)))


class AcceptIn(Schema):
    expected: Day | None = None


@router.post("/stock/offers/{int:offer_id}/accept", auth=RUN)
def accept_offer(request, offer_id: int, data: AcceptIn):
    return read_purchase(request, buying.accept_offer(request, offer_id, data.expected).id)


@router.post("/stock/offers/{int:offer_id}/close", auth=RUN)
def close_offer(request, offer_id: int):
    get_object_or_404(Offer, pk=offer_id)
    Offer.objects.filter(pk=offer_id).update(is_active=False)
    return {"ok": True}


# ---------------------------------------------------------------- orders


def purchase_row(purchase):
    lines = purchase.lines.all()
    values = [line.value for line in lines]
    return {
        "id": purchase.id, "supplier_id": purchase.supplier_id, "supplier": purchase.supplier.name, "status": purchase.status,
        "status_name": purchase.get_status_display(), "expected": purchase.expected, "note": purchase.note, "made_by": person(purchase.made_by),
        "made_at": purchase.made_at, "sent_at": purchase.sent_at, "ended_at": purchase.ended_at, "items": len(values),
        "value": None if None in values else sum(values), "is_late": purchase.status in buying.OPEN and bool(purchase.expected) and purchase.expected < timezone.localdate(),
    }  # fmt: skip


@router.get("/stock/purchases", auth=RUN)
def list_purchases(request, status: Literal["", "open", *Purchase.Status.values] = "", supplier_id: int | None = None, page: int = 1):
    found = Purchase.objects.select_related("supplier", "made_by").prefetch_related("lines")
    if status:
        found = found.filter(status__in=buying.OPEN if status == "open" else [status])
    if supplier_id:
        found = found.filter(supplier=supplier_id)
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    return {"rows": [purchase_row(purchase) for purchase in rows[:PAGE]], "more": len(rows) > PAGE}


@router.get("/stock/purchases/{int:purchase_id}", auth=RUN)
def read_purchase(request, purchase_id: int):
    purchase = get_object_or_404(
        Purchase.objects.select_related("supplier", "made_by").prefetch_related("lines__item", "deliveries__by", "deliveries__lines"), pk=purchase_id
    )
    return {
        **purchase_row(purchase),
        "contact": {field: getattr(purchase.supplier, field) for field in ("contact", "phone", "email", "address", "gstin")},
        "lines": [line_dict(line, received=line.received, place_id=line.item.place_id) for line in purchase.lines.all()],
        "deliveries": [{"id": d.id, "day": d.day, "by": person(d.by), "note": d.note, "invoice_id": d.invoice_id, "items": len(d.lines.all())} for d in purchase.deliveries.all()],
    }  # fmt: skip


class PurchaseIn(Schema):
    supplier_id: int
    expected: Day | None = None
    note: Limited(500) = ""
    lines: Lines
    wanted_line_ids: list[int] = Field(default=[], max_length=200)


@router.post("/stock/purchases", auth=RUN)
def add_purchase(request, data: PurchaseIn):
    made = buying.write_purchase(request, None, data.supplier_id, data.expected, data.note, typed(data.lines), data.wanted_line_ids)
    return read_purchase(request, made.id)


@router.put("/stock/purchases/{int:purchase_id}", auth=RUN)
def change_purchase(request, purchase_id: int, data: PurchaseIn):
    buying.write_purchase(request, purchase_id, data.supplier_id, data.expected, data.note, typed(data.lines))
    return read_purchase(request, purchase_id)


class StepIn(Schema):
    to: Literal["sent", "cancelled", "received"]
    reason: Limited(300) = ""


@router.post("/stock/purchases/{int:purchase_id}/move", auth=RUN)
def move_purchase(request, purchase_id: int, data: StepIn):
    buying.move_purchase(request, purchase_id, data.to, data.reason)
    return read_purchase(request, purchase_id)


# ---------------------------------------------------------------- goods in, and back


def delivery_row(delivery):
    return {
        "id": delivery.id, "supplier_id": delivery.supplier_id, "supplier": str(delivery.supplier or ""), "purchase_id": delivery.purchase_id,
        "invoice_id": delivery.invoice_id, "invoice": delivery.invoice.number if delivery.invoice else "", "day": delivery.day, "note": delivery.note,
        "by": person(delivery.by), "at": delivery.at, "value": sum(line.value or 0 for line in delivery.lines.all()), "items": len(delivery.lines.all()),
    }  # fmt: skip


@router.get("/stock/deliveries", auth=RUN)
def list_deliveries(request, supplier_id: int | None = None, page: int = 1):
    found = Delivery.objects.select_related("supplier", "invoice", "by").prefetch_related("lines")
    if supplier_id:
        found = found.filter(supplier=supplier_id)
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    return {"rows": [delivery_row(delivery) for delivery in rows[:PAGE]], "more": len(rows) > PAGE}


@router.get("/stock/deliveries/{int:delivery_id}", auth=RUN)
def read_delivery(request, delivery_id: int):
    found = Delivery.objects.select_related("supplier", "invoice", "by").prefetch_related(
        "lines__item", "lines__place", "lines__batch", "returns__by", "returns__lines__line__item"
    )
    delivery = get_object_or_404(found, pk=delivery_id)
    return {
        **delivery_row(delivery),
        "lines": [
            line_dict(
                line, went_back=line.went_back, place=str(line.place or ""), batch_number=line.batch.number if line.batch else "",
                use_by=line.batch.use_by if line.batch else None,
            )
            for line in delivery.lines.all()
        ],
        "returns": [
            {
                "id": gone.id, "day": gone.day, "by": person(gone.by), "reason": gone.reason, "value": gone.value, "off_invoice": gone.off_invoice,
                "lines": [{"item": line.line.item.name, "unit": line.line.item.unit, "amount": line.amount} for line in gone.lines.all()],
            }
            for gone in delivery.returns.all()
        ],
    }  # fmt: skip


class InvoiceIn(Schema):
    number: Limited(60, 1)
    day: Day
    due: Day | None = None
    total: SomePaise
    gst: Paise = 0
    note: Limited(300) = ""


class DeliveryIn(Schema):
    key: UUID
    purchase_id: int | None = None
    supplier_id: int | None = None
    day: Day | None = None
    note: Limited(300) = ""
    lines: Annotated[list[GoodsLineIn], Field(min_length=1, max_length=200)]
    invoice_id: int | None = None
    invoice: InvoiceIn | None = None


@router.post("/stock/deliveries", auth=RUN)
def receive_goods(request, data: DeliveryIn):
    delivery = buying.receive(
        request, data.key, purchase_id=data.purchase_id, supplier_id=data.supplier_id, day=data.day or Restaurant.current().day_of(), note=data.note,
        lines=typed(data.lines), invoice_id=data.invoice_id, invoice=data.invoice.dict() if data.invoice else None,
    )  # fmt: skip
    return read_delivery(request, delivery.id)


@router.get("/stock/returns", auth=RUN)
def list_returns(request):
    return [
        {
            "id": gone.id, "day": gone.day, "supplier": str(gone.delivery.supplier or ""), "delivery_id": gone.delivery_id, "reason": gone.reason, "value": gone.value, "credit": credit,
            "lines": [{"item": line.line.item.name, "unit": line.line.item.unit, "amount": line.amount} for line in gone.lines.all()],
        }
        for gone, credit in buying.returns()[:200]
    ]  # fmt: skip


class BackLineIn(Schema):
    line_id: int
    amount: Qty


class SendBackIn(Schema):
    key: UUID
    reason: Reason
    lines: Annotated[list[BackLineIn], Field(min_length=1, max_length=200)]


@router.post("/stock/deliveries/{int:delivery_id}/send-back", auth=RUN)
def send_goods_back(request, delivery_id: int, data: SendBackIn):
    buying.send_back(request, delivery_id, data.key, {line.line_id: line.amount for line in data.lines}, data.reason)
    return read_delivery(request, delivery_id)


# ---------------------------------------------------------------- supplier invoices


def invoice_dict(invoice, full=False):
    row = {
        "id": invoice.id, "supplier_id": invoice.supplier_id, "supplier": invoice.supplier.name, "number": invoice.number, "day": invoice.day,
        "due": invoice.due, "total": invoice.total, "gst": invoice.gst, "note": invoice.note, "paid": invoice.paid, "went_back": invoice.went_back,
        "left": 0 if invoice.is_cancelled else invoice.left, "is_cancelled": invoice.is_cancelled, "cancel_reason": invoice.cancel_reason,
        "is_late": not invoice.is_cancelled and invoice.left > 0 and invoice.due is not None and invoice.due < timezone.localdate(),
    }  # fmt: skip
    if full:
        undone = {p.takes_back_id for p in invoice.payments.all()}
        row["credit"] = buying.credit_of(invoice.supplier_id)
        row["payments"] = [
            {
                "id": p.id, "amount": p.amount, "way": p.way, "way_name": p.get_way_display(), "day": p.day, "reference": p.reference, "by": person(p.by),
                "is_undone": p.id in undone or p.takes_back_id is not None,
            }
            for p in invoice.payments.select_related("by")
        ]  # fmt: skip
        row["deliveries"] = [
            {"id": d.id, "day": d.day, "value": sum(line.value or 0 for line in d.lines.all())} for d in invoice.deliveries.prefetch_related("lines")
        ]
        row["ways"] = [{"value": way.value, "name": way.label} for way in PayWay if way != PayWay.CREDIT or row["credit"] > 0]
    return row


@router.get("/stock/invoices", auth=RUN)
def list_invoices(request, status: Literal["", "open", "late", "cancelled"] = "", supplier_id: int | None = None, page: int = 1):
    found = buying.with_left(Invoice.objects.select_related("supplier"))
    if supplier_id:
        found = found.filter(supplier=supplier_id)
    if status == "cancelled":
        found = found.filter(is_cancelled=True)
    elif status:
        found = found.filter(is_cancelled=False, left__gt=0)
        if status == "late":
            found = found.filter(due__lt=timezone.localdate())
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(found[start : start + PAGE + 1])
    owed = sum(buying.with_left(Invoice.objects.filter(is_cancelled=False)).values_list("left", flat=True))
    return {"rows": [invoice_dict(invoice) for invoice in rows[:PAGE]], "more": len(rows) > PAGE, "owed": owed}


@router.get("/stock/invoices/{int:invoice_id}", auth=RUN)
def read_invoice(request, invoice_id: int):
    return invoice_dict(get_object_or_404(buying.with_left(Invoice.objects.select_related("supplier")), pk=invoice_id), full=True)


class NewInvoiceIn(InvoiceIn):
    supplier_id: int
    delivery_ids: list[int] = Field(default=[], max_length=50)


@router.post("/stock/invoices", auth=RUN)
def add_invoice(request, data: NewInvoiceIn):
    with transaction.atomic():
        rows = list(Delivery.objects.select_for_update(of=("self",)).filter(pk__in=data.delivery_ids).order_by("id"))
        if any(row.supplier_id != data.supplier_id or row.invoice_id for row in rows) or len(rows) != len(set(data.delivery_ids)):
            raise Problem(409, "other_delivery", "One of these deliveries is from someone else, or it has an invoice already.")
        supplier = get_object_or_404(Supplier, pk=data.supplier_id)
        invoice = buying.write_invoice(request, supplier, **data.dict(exclude={"supplier_id", "delivery_ids"}))
        Delivery.objects.filter(pk__in=[row.pk for row in rows]).update(invoice=invoice)
    return read_invoice(request, invoice.id)


class PasteIn(Schema):
    text: Limited(20_000, 1)


@router.post("/stock/invoices/read", auth=RUN)
def read_pasted_invoice(request, data: PasteIn):
    """Fields found in pasted text, for a person to check. Nothing is saved."""
    return buying.read_invoice(data.text)


class PayIn(Schema):
    key: UUID
    amount: SomePaise
    way: Literal[tuple(PayWay.values)]
    day: Day | None = None
    reference: Limited(120) = ""


@router.post("/stock/invoices/{int:invoice_id}/pay", auth=RUN)
def pay_invoice(request, invoice_id: int, data: PayIn):
    day = data.day or Restaurant.current().day_of()
    buying.pay_invoice(request, invoice_id, key=data.key, amount=data.amount, way=data.way, day=day, reference=data.reference)
    return read_invoice(request, invoice_id)


class TakeBackIn(Schema):
    key: UUID
    reason: Reason


@router.post("/stock/invoice-payments/{int:payment_id}/take-back", auth=RUN)
def take_back_payment(request, payment_id: int, data: TakeBackIn):
    invoice = buying.take_back_payment(request, payment_id, data.key, data.reason)
    return read_invoice(request, invoice.id)


class WhyIn(Schema):
    reason: Reason


@router.post("/stock/invoices/{int:invoice_id}/cancel", auth=RUN)
def cancel_invoice(request, invoice_id: int, data: WhyIn):
    buying.cancel_invoice(request, invoice_id, data.reason)
    return read_invoice(request, invoice_id)


# ---------------------------------------------------------------- what to buy, and at what price


@router.get("/stock/price-check", auth=RUN)
def check_prices(request, since: Day | None = None, until: Day | None = None, percent: Percent | None = None):
    since, until = period(since, until)
    limit = Restaurant.current().price_rise_percent if percent is None else percent
    return {"since": since, "until": until, "percent": limit, **buying.price_check(since, until, Decimal(limit))}


@router.get("/stock/shopping-list", auth=RUN)
def read_shopping_list(request):
    return {"rows": buying.shopping_list(), "suppliers": [{"id": s.id, "name": s.name} for s in Supplier.objects.filter(is_active=True)]}
