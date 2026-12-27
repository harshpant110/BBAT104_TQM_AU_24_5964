"""Buying: requests, offers, orders, goods in, supplier invoices, and goods that go back.

Locking order: order, delivery, invoice, supplier, then the items.
"""

import re
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import NamedTuple

from django.db import transaction
from django.db.models import Count, F, OuterRef, Subquery, Sum
from django.db.models.functions import Coalesce, Round
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant
from restaurant.words import rupees

from .entries import bad
from .ledger import Book
from .ledger import Kind as MoveKind
from .models import (
    Batch,
    Delivery,
    DeliveryLine,
    GoneBack,
    GoneBackLine,
    Invoice,
    InvoicePayment,
    Item,
    Move,
    Offer,
    OfferLine,
    PayWay,
    Place,
    Purchase,
    PurchaseLine,
    Supplier,
    Wanted,
    WantedLine,
)  # fmt: skip
from .units import shown, to_stock, whole

Step = Purchase.Status
OPEN = (Step.SENT, Step.PARTLY)
# What a person may do with an order. Receiving moves it on by itself.
STEPS = {Step.DRAFT: {Step.SENT, Step.CANCELLED}, Step.SENT: {Step.CANCELLED}, Step.PARTLY: {Step.RECEIVED}}


class Line(NamedTuple):
    item_id: int
    amount: Decimal
    unit: str = ""
    price: int | None = None  # paise for one unit as typed
    order_line_id: int | None = None
    place_id: int | None = None
    batch_number: str = ""
    use_by: object = None


def make_lines(model, lines, **links):
    items = {item.id: item for item in Item.objects.filter(pk__in=[line.item_id for line in lines], is_active=True)}
    made = []
    for line in lines:
        item = items.get(line.item_id)
        if not item:
            raise bad("lines", "One of these items is switched off.")
        if line.amount <= 0:
            raise bad("lines", "Every amount must be more than 0.")
        made.append(
            model(item=item, typed=line.amount, typed_unit=line.unit or item.unit, amount=to_stock(item, line.amount, line.unit), price=line.price, **links)
        )
    if not made:
        raise bad("lines", "Add at least one item.")
    return made


def active_supplier(supplier_id):
    supplier = get_object_or_404(Supplier, pk=supplier_id)
    if not supplier.is_active:
        raise Problem(409, "switched_off", f"{supplier} is switched off.")
    return supplier


# ---------------------------------------------------------------- requests


@transaction.atomic
def want(request, key, lines, is_urgent, note):
    same = Wanted.objects.filter(key=key).first()
    if same:
        return same
    wanted = Wanted.objects.create(key=key, is_urgent=is_urgent, note=note, asked_by=request.user)
    WantedLine.objects.bulk_create(make_lines(WantedLine, lines, wanted=wanted))
    record(request, "goods_wanted", subject=f"Request {wanted.id}", reason=note)
    return wanted


@transaction.atomic
def answer(request, wanted_id, say_yes, note):
    wanted = get_object_or_404(Wanted.objects.select_for_update(of=("self",)), pk=wanted_id)
    if wanted.status != Wanted.Status.WAITING:
        raise Problem(409, "already_decided", f"This request was already {wanted.get_status_display().lower()}.")
    wanted.status = Wanted.Status.APPROVED if say_yes else Wanted.Status.REFUSED
    wanted.decided_by, wanted.decided_at, wanted.answer = request.user, timezone.now(), note
    wanted.save()
    record(request, "wanted_approved" if say_yes else "wanted_refused", subject=f"Request {wanted.id}", reason=note)
    return wanted


# ---------------------------------------------------------------- offers


@transaction.atomic
def note_offer(request, supplier_id, holds_until, note, lines):
    if any(line.price is None for line in lines):
        raise bad("lines", "An offer needs a price for every item.")
    offer = Offer.objects.create(supplier=active_supplier(supplier_id), holds_until=holds_until, note=note, by=request.user)
    OfferLine.objects.bulk_create(make_lines(OfferLine, lines, offer=offer))
    return offer


@transaction.atomic
def accept_offer(request, offer_id, expected):
    offer = get_object_or_404(Offer.objects.select_for_update(of=("self",)), pk=offer_id)
    if not offer.is_active or offer.purchase_id:
        raise Problem(409, "already_decided", "This offer was accepted or closed already.")
    if offer.holds_until and offer.holds_until < timezone.localdate():
        raise Problem(409, "too_late", f"This offer held until {offer.holds_until:%d %b %Y}. Ask for a new one.")
    lines = [Line(line.item_id, line.typed, line.typed_unit, line.price) for line in offer.lines.all()]
    purchase = write_purchase(request, None, offer.supplier_id, expected, offer.note, lines)
    offer.purchase, offer.is_active = purchase, False
    offer.save()
    return purchase


# ---------------------------------------------------------------- orders


@transaction.atomic
def write_purchase(request, purchase_id, supplier_id, expected, note, lines, wanted_ids=()):
    """A new order, or a draft typed again. Lines of approved requests that go on it are marked as ordered."""
    supplier = active_supplier(supplier_id)
    if purchase_id:
        purchase = get_object_or_404(Purchase.objects.select_for_update(of=("self",)), pk=purchase_id)
        if purchase.status != Step.DRAFT:
            raise Problem(409, "not_a_draft", "This order was sent, so it cannot be changed. Cancel it, or write another one.")
        purchase.lines.all().delete()
    else:
        purchase = Purchase(made_by=request.user)
    purchase.supplier, purchase.expected, purchase.note = supplier, expected, note
    purchase.save()
    PurchaseLine.objects.bulk_create(make_lines(PurchaseLine, lines, purchase=purchase))
    if wanted_ids:
        asked = list(Wanted.objects.select_for_update(of=("self",)).filter(pk__in=WantedLine.objects.filter(pk__in=wanted_ids).values("wanted")).order_by("id"))
        if any(wanted.status != Wanted.Status.APPROVED for wanted in asked):
            raise Problem(409, "not_approved", "This request is not approved, or it is ordered already.")
        WantedLine.objects.filter(pk__in=wanted_ids, purchase=None).update(purchase=purchase)
        for wanted in asked:
            if not wanted.lines.filter(purchase=None).exists():
                wanted.status = Wanted.Status.ORDERED
                wanted.save(update_fields=["status"])
    record(request, "purchase_changed" if purchase_id else "purchase_made", subject=purchase)
    return purchase


@transaction.atomic
def move_purchase(request, purchase_id, to, reason):
    purchase = get_object_or_404(Purchase.objects.select_for_update(of=("self",)), pk=purchase_id)
    if purchase.status == to:
        return purchase
    if to not in STEPS.get(purchase.status, ()):
        raise Problem(409, "wrong_state", f"This order is {purchase.get_status_display().lower()}. Look at it again.")
    if to == Step.RECEIVED and len(reason) < 3:
        raise bad("reason", "Say why.")
    purchase.status = to
    if to == Step.SENT:
        purchase.sent_at = timezone.now()
    else:
        purchase.ended_at = timezone.now()
        # Requests on a cancelled order can be ordered again.
        if to == Step.CANCELLED:
            Wanted.objects.filter(lines__purchase=purchase).update(status=Wanted.Status.APPROVED)
            WantedLine.objects.filter(purchase=purchase).update(purchase=None)
    purchase.save()
    record(request, {Step.SENT: "purchase_sent", Step.CANCELLED: "purchase_cancelled", Step.RECEIVED: "purchase_ended"}[to], subject=purchase, reason=reason)
    return purchase


# ---------------------------------------------------------------- goods in


@transaction.atomic
def receive(request, key, *, purchase_id, supplier_id, day, note, lines, invoice_id=None, invoice=None):
    """Goods that came in, against an order or not. This raises the stock and moves the average cost."""
    user = request.user
    purchase = None
    if purchase_id:
        purchase = get_object_or_404(Purchase.objects.select_for_update(of=("self",)), pk=purchase_id)
    same = Delivery.objects.filter(key=key).first()  # a double tap, or a lost answer
    if same:
        return same
    if purchase:
        if purchase.status not in OPEN:
            raise Problem(409, "wrong_state", f"This order is {purchase.get_status_display().lower()}. Nothing can be received on it.")
        supplier_id = purchase.supplier_id
    if day > timezone.localdate():
        raise bad("day", "This day is still to come.")
    supplier = get_object_or_404(Supplier, pk=supplier_id) if supplier_id else None
    if (invoice or invoice_id) and not supplier:
        raise bad("supplier_id", "Choose who sent the invoice.")
    if invoice_id:
        paper = get_object_or_404(Invoice.objects.select_for_update(of=("self",)), pk=invoice_id, supplier=supplier, is_cancelled=False)
    else:
        paper = write_invoice(request, supplier, **invoice) if invoice else None
    places = {line.place_id for line in lines} - {None}
    if len(places) != Place.objects.filter(pk__in=places, is_active=True).count():
        raise bad("lines", "One of these places is not there any more.")
    delivery = Delivery.objects.create(key=key, supplier=supplier, purchase=purchase, invoice=paper, day=day, note=note, by=user)
    ordered = {line.id: line for line in purchase.lines.all()} if purchase else {}
    made = make_lines(DeliveryLine, lines, delivery=delivery)
    for row, line in zip(made, lines, strict=True):
        if line.order_line_id:
            if line.order_line_id not in ordered or ordered[line.order_line_id].item_id != row.item_id:
                raise bad("lines", "This line belongs to another order.")
            row.purchase_line = ordered[line.order_line_id]
        row.place_id = line.place_id
        if line.batch_number or line.use_by:
            row.batch = Batch.objects.create(item=row.item, number=line.batch_number, use_by=line.use_by, came_in=day, left=0)
    DeliveryLine.objects.bulk_create(made)
    book = Book([row.item_id for row in made], user)
    for row in made:
        cost = None if row.price is None else Decimal(row.price) * row.typed / row.amount
        book.put(row.item_id, MoveKind.DELIVERY, row.amount, cost=cost, place_id=row.place_id, batch=row.batch, delivery_line=row, why=str(supplier or ""))
        if row.purchase_line:
            row.purchase_line.received += row.amount
    book.save()
    if purchase:
        PurchaseLine.objects.bulk_update(ordered.values(), ["received"])
        done = all(line.received >= line.amount for line in ordered.values())
        purchase.status = Step.RECEIVED if done else Step.PARTLY
        purchase.ended_at = timezone.now() if done else None
        purchase.save()
    record(request, "goods_received", subject=f"{delivery} from {supplier}" if supplier else str(delivery), items=len(made))
    return delivery


# ---------------------------------------------------------------- invoices


def write_invoice(request, supplier, *, number, day, total, due=None, gst=0, note=""):
    if Invoice.objects.filter(supplier=supplier, number__iexact=number, is_cancelled=False).exists():
        raise Problem(409, "there_already", f"Invoice {number} of {supplier} is there already.", {"number": "Used already."})
    if gst > total:
        raise bad("gst", "GST cannot be more than the total.")
    if due and due < day:
        raise bad("due", "This is before the invoice was written.")
    invoice = Invoice.objects.create(supplier=supplier, number=number, day=day, due=due, total=total, gst=gst, note=note, by=request.user)
    record(request, "supplier_invoice_noted", subject=invoice, total=rupees(total))
    return invoice


def with_left(invoices):
    """Adds what was paid, what came off for goods that went back, and what is left to pay."""

    def summed(model, field, link):
        rows = model.objects.filter(**{link: OuterRef("pk")}).order_by().values(link)
        return Coalesce(Subquery(rows.annotate(sum=Sum(field)).values("sum")), 0)

    return invoices.annotate(paid=summed(InvoicePayment, "amount", "invoice"), went_back=summed(GoneBack, "off_invoice", "delivery__invoice")).annotate(
        left=F("total") - F("paid") - F("went_back")
    )


def credit_of(supplier_id):
    """What a supplier owes the restaurant for goods that went back after they were paid."""
    back = GoneBack.objects.filter(delivery__supplier=supplier_id).aggregate(sum=Sum(F("value") - F("off_invoice")))["sum"] or 0
    used = InvoicePayment.objects.filter(invoice__supplier=supplier_id, way=PayWay.CREDIT).aggregate(sum=Sum("amount"))["sum"] or 0
    return back - used


def invoice_to_change(invoice_id):
    invoice = get_object_or_404(Invoice.objects.select_for_update(of=("self",)), pk=invoice_id)
    if invoice.is_cancelled:
        raise Problem(409, "cancelled", "This invoice is cancelled.")
    return with_left(Invoice.objects.filter(pk=invoice.pk)).select_related("supplier").get()


@transaction.atomic
def pay_invoice(request, invoice_id, *, key, amount, way, day, reference):
    invoice = invoice_to_change(invoice_id)
    if InvoicePayment.objects.filter(key=key).exists():
        return invoice
    if amount > invoice.left:
        raise Problem(409, "too_much", f"Only {rupees(invoice.left)} is left to pay." if invoice.left else "This invoice is already paid.")
    if day > timezone.localdate():
        raise bad("day", "This day is still to come.")
    if way == PayWay.CREDIT:
        Supplier.objects.select_for_update().get(pk=invoice.supplier_id)
        credit = credit_of(invoice.supplier_id)
        if amount > credit:
            raise Problem(409, "too_much", f"{invoice.supplier} owes you only {rupees(credit)}.")
    InvoicePayment.objects.create(key=key, invoice=invoice, amount=amount, way=way, day=day, reference=reference, by=request.user)
    record(request, "supplier_paid", subject=invoice, amount=rupees(amount), way=PayWay(way).label)
    return invoice


@transaction.atomic
def take_back_payment(request, payment_id, key, reason):
    """A payment that was typed wrongly. The wrong one stays, with one below zero beside it."""
    payment = get_object_or_404(InvoicePayment, pk=payment_id)
    invoice = invoice_to_change(payment.invoice_id)
    if hasattr(payment, "bank_line"):
        raise Problem(409, "on_statement", "This payment is matched with a line of the bank statement. Undo that first.")
    if payment.amount < 0 or InvoicePayment.objects.filter(takes_back=payment).exists():
        raise Problem(409, "already_decided", "This payment was taken back already.")
    InvoicePayment.objects.create(
        key=key,
        invoice=invoice,
        amount=-payment.amount,
        way=payment.way,
        day=Restaurant.current().day_of(),
        reference=reason[:120],
        takes_back=payment,
        by=request.user,
    )
    record(request, "supplier_payment_undone", subject=invoice, reason=reason, amount=rupees(payment.amount))
    return invoice


@transaction.atomic
def cancel_invoice(request, invoice_id, reason):
    invoice = invoice_to_change(invoice_id)
    if invoice.paid or invoice.went_back:
        raise Problem(409, "has_payments", "Something was paid on this invoice, or goods went back on it. It cannot be cancelled.")
    Invoice.objects.filter(pk=invoice.pk).update(is_cancelled=True, cancel_reason=reason)
    invoice.deliveries.update(invoice=None)
    record(request, "supplier_invoice_cancelled", subject=invoice, reason=reason)


MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
A_DAY = r"(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{1,2}[ -]?[A-Za-z]{3,9}[ ,-]*\d{2,4})"
AN_AMOUNT = r"(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d{1,2})?)"


def read_day(text):
    parts = re.findall(r"\d+|[A-Za-z]+", text)
    if len(parts) != 3:
        return None
    if parts[1].isalpha():
        if parts[1][:3].lower() not in MONTHS:
            return None
        parts[1] = MONTHS.index(parts[1][:3].lower()) + 1
    if len(parts[0]) == 4:
        parts.reverse()
    year = int(parts[2])
    try:
        found = date(year + 2000 if year < 100 else year, int(parts[1]), int(parts[0]))  # day first, as in India
    except ValueError:
        return None
    return found if 2020 <= found.year < 2100 else None


def read_invoice(text):
    """Finds the fields in the pasted text of an invoice. It only suggests: a person checks them before anything is saved."""
    text = re.sub(r"\n\s+", "\n", re.sub(r"[^\S\n]+", " ", text))  # long gaps, as in text from a PDF, would take the searches below for ever

    def find(pattern):
        found = re.search(pattern, text, re.IGNORECASE)
        return found.group(1).strip() if found else ""

    def paise(pattern):
        found = [
            int(Decimal(value.replace(",", "")) * 100) for value in re.findall(pattern + r"[^\d₹\n]{0,20}" + AN_AMOUNT + r"(?![\d%])", text, re.IGNORECASE)
        ]
        return found

    totals = paise(r"\b(?:grand total|total amount|amount payable|net payable|invoice total|total payable|balance due)") or paise(
        r"(?<!sub)(?<!sub )(?<!sub-)\btotal\b"
    )
    taxes = [paise(rf"\b{name}\b(?:\s*@?\s*\(?\d+(?:\.\d+)?\s*%\)?)?") for name in ("cgst", "sgst", "igst")]
    gstins = re.findall(r"\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b", text.upper())
    own = Restaurant.current().gstin
    supplier = Supplier.objects.filter(gstin__in=[g for g in gstins if g != own], is_active=True).first()
    supplier = supplier or next((s for s in Supplier.objects.filter(is_active=True) if s.name.lower() in text.lower()), None)
    gst = sum(found[-1] for found in taxes if found)
    total = max(totals, default=None)
    return {
        "supplier_id": supplier.id if supplier else None,
        "number": find(r"\b(?:invoice|bill|inv)\s*(?:no|number|num|#)?\.?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_-]*\d[A-Z0-9/_-]*)")[:60],
        "day": read_day(find(r"\b(?:invoice|bill)?\s*date[d]?\s*[:-]?\s*" + A_DAY) or find(r"\bdated\s*[:-]?\s*" + A_DAY)),
        "due": read_day(find(r"\b(?:due date|due on|due by|payment due|pay by)\s*[:-]?\s*" + A_DAY)),
        "total": total,
        "gst": gst if total and gst <= total else None,
    }


# ---------------------------------------------------------------- goods that go back


@transaction.atomic
def send_back(request, delivery_id, key, lines, reason):
    """`lines` maps a line of the delivery to an amount in the item's own unit."""
    delivery = get_object_or_404(Delivery.objects.select_for_update(of=("self",)), pk=delivery_id)
    same = GoneBack.objects.filter(key=key).first()
    if same:
        return same
    rows = {row.id: row for row in delivery.lines.select_related("item").filter(pk__in=lines)}
    if not lines or len(rows) != len(lines):
        raise bad("lines", "Choose what goes back.")
    invoice = None
    if delivery.invoice_id:
        invoice = invoice_to_change(delivery.invoice_id)
    value = 0
    for line_id, amount in lines.items():
        row = rows[line_id]
        left = row.amount - row.went_back
        if not 0 < amount <= left:
            raise bad("lines", f"At most {shown(left)} {row.item.unit} of {row.item} can go back.")
        value += whole((row.value or 0) * amount / row.amount)
    off = min(value, max(invoice.left, 0)) if invoice else 0
    gone = GoneBack.objects.create(key=key, delivery=delivery, reason=reason, value=value, off_invoice=off, by=request.user, day=Restaurant.current().day_of())
    GoneBackLine.objects.bulk_create(GoneBackLine(gone_back=gone, line=rows[line_id], amount=amount) for line_id, amount in lines.items())
    book = Book([row.item_id for row in rows.values()], request.user)
    for line_id, amount in lines.items():
        row = rows[line_id]
        cost = None if row.price is None else Decimal(row.price) * row.typed / row.amount
        batch = next((b for b in book.batches[row.item_id] if b.id == row.batch_id and b.left >= amount), None)
        book.take(row.item_id, MoveKind.RETURN, amount, batch_id=batch and batch.id, cost=cost, gone_back=gone, delivery_line=row, why=reason)
        row.went_back += amount
        row.save(update_fields=["went_back"])
    book.save()
    record(request, "goods_sent_back", subject=delivery, reason=reason, value=rupees(value))
    return gone


def returns():
    """Goods that went back, newest first, each with the credit that is still open. The oldest credit is used first."""
    used = dict(InvoicePayment.objects.filter(way=PayWay.CREDIT).values_list("invoice__supplier").order_by().annotate(Sum("amount")))
    rows = []
    for gone in GoneBack.objects.select_related("delivery__supplier").prefetch_related("lines__line__item").order_by("id"):
        credit, supplier_id = gone.value - gone.off_invoice, gone.delivery.supplier_id
        spent = min(credit, used.get(supplier_id, 0))
        used[supplier_id] = used.get(supplier_id, 0) - spent
        rows.append((gone, credit - spent))
    return rows[::-1]


# ---------------------------------------------------------------- figures


def supplier_figures():
    """{supplier id: how it goes with them}."""
    figures = defaultdict(lambda: {"orders": 0, "spent": 0, "on_time": None, "days": None, "owed": 0, "credit": 0})
    for row in Purchase.objects.exclude(status__in=[Step.DRAFT, Step.CANCELLED]).values("supplier").order_by().annotate(n=Count("id")):
        figures[row["supplier"]]["orders"] = row["n"]
    bought = DeliveryLine.objects.filter(delivery__supplier__isnull=False).values("delivery__supplier").order_by()
    for row in bought.annotate(sum=Sum(Round(F("typed") * F("price")))):
        figures[row["delivery__supplier"]]["spent"] += int(row["sum"] or 0)
    for gone in GoneBack.objects.filter(delivery__supplier__isnull=False).select_related("delivery"):
        figures[gone.delivery.supplier_id]["spent"] -= gone.value
        figures[gone.delivery.supplier_id]["credit"] += gone.value - gone.off_invoice
    for row in InvoicePayment.objects.filter(way=PayWay.CREDIT).values("invoice__supplier").order_by().annotate(sum=Sum("amount")):
        figures[row["invoice__supplier"]]["credit"] -= row["sum"]
    for row in with_left(Invoice.objects.filter(is_cancelled=False)).values("supplier", "left"):
        figures[row["supplier"]]["owed"] += row["left"]
    late, days = defaultdict(list), defaultdict(list)
    for purchase in Purchase.objects.filter(status=Step.RECEIVED, sent_at__isnull=False).prefetch_related("deliveries"):
        came = [delivery.day for delivery in purchase.deliveries.all()]
        if came:
            days[purchase.supplier_id].append(max((max(came) - timezone.localdate(purchase.sent_at)).days, 0))
            if purchase.expected:
                late[purchase.supplier_id].append(max(came) > purchase.expected)
    for supplier_id, known in days.items():
        figures[supplier_id]["days"] = round(sum(known) / len(known), 1)
    for supplier_id, known in late.items():
        figures[supplier_id]["on_time"] = round(100 * known.count(False) / len(known))
    return figures


def per_unit(line):
    """Paise for one of the item's own units."""
    return None if line.price is None else Decimal(line.price) * line.typed / line.amount


def last_prices(**where):
    """{item id: the last delivery of it that had a price}."""
    lines = DeliveryLine.objects.filter(price__isnull=False, **where)
    return {line.item_id: line for line in lines.order_by("item_id", "-delivery__day", "-id").distinct("item_id")}


def price_check(since, until, percent):
    """Each delivered item: what was ordered, what was paid, and what it cost the time before."""
    last, rows = {item_id: per_unit(line) for item_id, line in last_prices(delivery__day__lt=since).items()}, []
    lines = DeliveryLine.objects.filter(delivery__day__range=(since, until), price__isnull=False)
    for line in lines.select_related("delivery__supplier", "item", "purchase_line").order_by("delivery__day", "id"):
        paid, before = per_unit(line), last.get(line.item_id)
        last[line.item_id] = paid
        ordered = per_unit(line.purchase_line) if line.purchase_line else None
        rises = [100 * (paid - old) / old for old in (ordered, before) if old]
        rows.append(
            {
                "id": line.id, "delivery_id": line.delivery_id, "day": line.delivery.day, "supplier": str(line.delivery.supplier or ""),
                "item_id": line.item_id, "item": line.item.name, "unit": line.item.unit, "amount": line.amount,
                "ordered": ordered and round(ordered, 2), "paid": round(paid, 2), "before": before and round(before, 2),
                "rise": round(max(rises), 1) if rises else None, "stands_out": bool(rises) and max(rises) > percent,
            }
        )  # fmt: skip
    papers = []
    for invoice in (
        Invoice.objects.filter(is_cancelled=False, day__range=(since, until), deliveries__isnull=False)
        .distinct()
        .select_related("supplier")
        .prefetch_related("deliveries__lines")
    ):
        goods = sum(line.value or 0 for delivery in invoice.deliveries.all() for line in delivery.lines.all())
        papers.append(
            {
                "id": invoice.id,
                "number": invoice.number,
                "supplier": invoice.supplier.name,
                "day": invoice.day,
                "goods": goods,
                "deliveries": [d.id for d in invoice.deliveries.all()],
                "total": invoice.total,
                "difference": invoice.total - goods,
            }
        )
    return {"rows": rows[::-1], "invoices": papers}


PACE_DAYS, RUNS_OUT_IN = 30, 3


def shopping_list():
    """What to buy: what is at its lowest amount, and what will be gone within three days at the pace of the last thirty."""
    since = Restaurant.current().day_of() - timedelta(days=PACE_DAYS - 1)
    uses = [MoveKind.SALE, MoveKind.USED, MoveKind.WASTE, MoveKind.BACK]
    used = {row["item"]: -row["sum"] for row in Move.objects.filter(day__gte=since, kind__in=uses).values("item").order_by().annotate(sum=Sum("amount"))}
    coming = defaultdict(Decimal)
    for line in PurchaseLine.objects.filter(purchase__status__in=OPEN):
        coming[line.item_id] += max(line.amount - line.received, Decimal(0))
    last, rows = last_prices(), []
    for item in Item.objects.filter(is_active=True, is_made=False).select_related("supplier", "place"):
        pace = max(used.get(item.id, Decimal(0)), Decimal(0)) / PACE_DAYS
        there = item.on_hand + coming[item.id]
        is_low = item.lowest is not None and there <= item.lowest
        runs_out = pace > 0 and there / pace <= RUNS_OUT_IN
        if not is_low and not runs_out:
            continue
        goal = item.fill_to or max((item.lowest or 0) * 2, pace * 7)
        line = last.get(item.id)
        rows.append(
            {
                "item_id": item.id, "item": item.name, "group": item.group, "place": str(item.place or ""), "goal": goal, "unit": item.unit, "on_hand": item.on_hand, "on_order": coming[item.id], "lowest": item.lowest,
                "days_left": round(max(item.on_hand, Decimal(0)) / pace, 1) if pace else None, "buy": max(goal - there, Decimal(0)).quantize(Decimal("0.001")),
                "supplier_id": item.supplier_id, "supplier": str(item.supplier or ""), "why": "low" if is_low else "runs_out",
                "last_price": line and line.price, "last_unit": line and line.typed_unit, "cost": item.cost,
            }
        )  # fmt: skip
    return rows
