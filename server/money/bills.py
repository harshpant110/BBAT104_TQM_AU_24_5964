"""Making bills, taking payments and giving money back.

Locking order, everywhere: order, bill, approval request, till. Every function here runs in one transaction,
so a bill and its payment are saved together or not at all.
"""

from decimal import Decimal

from django.db import transaction
from django.db.models import F, OuterRef, Subquery, Sum
from django.db.models.functions import Coalesce
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from restaurant.models import GstStatus, Restaurant, next_number
from restaurant.words import percent as percent_text
from restaurant.words import rupees
from service.models import Order, OrderLine
from service.orders import cancel_lines, close_if_finished

from .approvals import Kind, ask, when_approved
from .maths import Item, share, work_out
from .models import Bill, BillLine, BillTax, Discount, Method, Payment, Refund
from .till import needs_cash, open_day, shift_for, total

Status = Bill.Status

# ---------------------------------------------------------------- reading


def summed(model, **where):
    rows = model.objects.filter(bill=OuterRef("pk"), **where).order_by().values("bill")
    return Coalesce(Subquery(rows.annotate(sum=Sum("amount")).values("sum")), 0)


def with_due(bills):
    """Adds what each bill has received, what was credited back, and what is still due."""
    return bills.annotate(
        paid=summed(Payment), refunded=summed(Refund), credited=summed(Refund, lowers_bill=True)
    ).annotate(received=F("paid") - F("refunded"), due=F("total") - F("credited") - (F("paid") - F("refunded")))


def money_on(bill):
    return with_due(Bill.objects.filter(pk=bill.pk)).get()


def order_lines(bill):
    return list(bill.order.lines.exclude(status=OrderLine.Status.CANCELLED).select_related("dish__category"))


def rate_of(line, restaurant):
    if not restaurant.charges_gst:
        return Decimal(0)
    for rate in (line.dish.gst_rate, line.dish.category.gst_rate):
        if rate is not None:
            return rate
    return restaurant.gst_rate


def work_out_draft(bill, extra=None):
    """What the bill comes to right now. `extra` is a discount someone is thinking about."""
    restaurant, lines = Restaurant.current(), order_lines(bill)
    discounts = [*bill.discounts.filter(removed_at__isnull=True), *([extra] if extra else [])]
    result = work_out(
        [Item(line.amount, rate_of(line, restaurant), [(d.percent, d.amount) for d in discounts if d.line_id == line.id]) for line in lines],
        [(d.percent, d.amount) for d in discounts if d.line_id is None],
        split=restaurant.gst_split,
        service_percent=restaurant.service_charge_percent if bill.with_service_charge else 0,
        round_to_rupee=restaurant.round_to_rupee,
    )
    # What each discount came to: (discount, amount) pairs
    came_to = []
    for line, taken in zip(lines, result.item_discounts, strict=True):
        came_to += zip([d for d in discounts if d.line_id == line.id], taken, strict=True)
    came_to += zip([d for d in discounts if d.line_id is None], result.bill_discounts, strict=True)
    return lines, result, came_to


# ---------------------------------------------------------------- one cashier per bill


@transaction.atomic
def start_bill(request, order_id):
    """The first cashier to open an order for billing gets it. Everyone else is told who has it."""
    order = get_object_or_404(Order.objects.select_for_update(of=("self",)), pk=order_id)
    bill = order.bills.exclude(status=Status.CANCELLED).first()
    if bill and bill.status == Status.ISSUED:
        return bill
    if order.status != Order.Status.OPEN:
        raise Problem(409, "order_finished", "This order is already finished.")
    if bill:
        return bill
    if not order.lines.exclude(status=OrderLine.Status.CANCELLED).exists():
        raise Problem(409, "nothing_ordered", "Nothing has been ordered yet.")
    return Bill.objects.create(order=order, cashier=request.user)


def bill_to_change(user, bill_id, *statuses, anyone=False):
    """Loads and locks a bill, its order first."""
    order_id = get_object_or_404(Bill, pk=bill_id).order_id
    order = Order.objects.select_for_update(of=("self",)).get(pk=order_id)
    bill = Bill.objects.select_for_update(of=("self",)).get(pk=bill_id)
    bill.order = order
    if not anyone and bill.cashier_id != user.id:
        raise Problem(409, "taken", f"{bill.cashier} is handling this bill. Take it over first.")
    if statuses and bill.status not in statuses:
        raise Problem(409, "wrong_state", f"This bill is {bill.get_status_display().lower()}. Look at it again.")
    return bill


@transaction.atomic
def take_over(request, bill_id):
    bill = bill_to_change(request.user, bill_id, Status.DRAFT, Status.ISSUED, anyone=True)
    if bill.cashier_id != request.user.id:
        before, bill.cashier = bill.cashier, request.user
        bill.save(update_fields=["cashier"])
        record(request, "bill_taken_over", subject=bill, cashier=[before.full_name, request.user.full_name])
    return bill


@transaction.atomic
def change_draft(request, bill_id, fields):
    bill = bill_to_change(request.user, bill_id, Status.DRAFT)
    for field, value in fields.items():
        setattr(bill, field, value)
    if bill.with_service_charge and not Restaurant.current().service_charge_percent:
        raise Problem(409, "no_service_charge", "This restaurant has no service charge.")
    bill.save(update_fields=list(fields))
    return bill


# ---------------------------------------------------------------- discounts


def over_limit(person, items_total, unapproved):
    if person.discount_amount_limit is not None and unapproved > person.discount_amount_limit:
        return True
    return unapproved * 100 > items_total * person.discount_percent_limit


@transaction.atomic
def give_discount(request, bill_id, *, line_id, percent, amount, reason, approver=None):
    """Applies a discount, or asks for approval when it is above this person's own limit. Returns the request, if any."""
    bill = bill_to_change(request.user, bill_id, Status.DRAFT)
    line = get_object_or_404(bill.order.lines.exclude(status=OrderLine.Status.CANCELLED), pk=line_id) if line_id else None
    discount = Discount(bill=bill, line=line, percent=percent, amount=amount, reason=reason, given_by=request.user)
    if bill.discounts.filter(removed_at__isnull=True, line=line, percent=percent, amount=amount, reason=reason).exists():
        raise Problem(409, "same_discount", "This discount is already on the bill.")
    _, result, came_to = work_out_draft(bill, extra=discount)
    off = next(value for d, value in came_to if d is discount)
    if not off:
        raise Problem(422, "no_discount", "This takes nothing off the bill.")
    unapproved = sum(value for d, value in came_to if d.approval_id is None)
    if not over_limit(request.user, result.items_total, unapproved):
        discount.save()
        record(request, "discount_given", subject=bill, reason=reason, amount=rupees(off), on=line.name if line else "the whole bill")
        return None
    owner_above = Restaurant.current().owner_approves_discount_percent
    what = percent_text(percent) if percent is not None else rupees(amount)
    return ask(
        request, Kind.DISCOUNT, bill=bill, reason=reason, amount=off, approver=approver,
        summary=f"{what} off {line.name if line else 'the bill'} for {bill.order} ({rupees(off)} of {rupees(result.items_total)})",
        details={"line": line_id, "percent": str(percent) if percent is not None else None, "amount": amount},
        needs_owner=owner_above is not None and result.discount * 100 > result.items_total * owner_above,
    )  # fmt: skip


@when_approved(Kind.DISCOUNT)
def apply_discount(request, approval):
    bill = bill_to_change(None, approval.bill_id, Status.DRAFT, anyone=True)
    wanted = approval.details
    if wanted["line"] and not bill.order.lines.filter(pk=wanted["line"]).exclude(status=OrderLine.Status.CANCELLED).exists():
        raise Problem(409, "line_gone", "That dish was cancelled. Reject this request.")
    Discount.objects.create(
        bill=bill, line_id=wanted["line"], percent=wanted["percent"], amount=wanted["amount"], reason=approval.reason,
        given_by=approval.asked_by, approval=approval,
    )  # fmt: skip


@transaction.atomic
def remove_discount(request, bill_id, discount_id):
    bill = bill_to_change(request.user, bill_id, Status.DRAFT)
    discount = get_object_or_404(bill.discounts, pk=discount_id, removed_at__isnull=True)
    discount.removed_at = timezone.now()
    discount.save(update_fields=["removed_at"])
    record(request, "discount_removed", subject=bill, reason=discount.reason)
    return bill


# ---------------------------------------------------------------- issuing


def series(kind=""):
    """The next invoice or credit note number, such as RF-26-27/00001. Without gaps, and unique in the financial year."""
    today, prefix = timezone.localdate(), Restaurant.current().invoice_prefix
    year = today.year if today.month >= 4 else today.year - 1
    years = f"{year % 100:02d}-{(year + 1) % 100:02d}"
    start = f"{prefix}{kind}{years}" if kind or not prefix else f"{prefix}-{years}"
    return f"{start}/{next_number(f'invoice {start}'):05d}"


def seller(restaurant):
    """The restaurant as it was when the bill was issued."""
    return {
        "name": restaurant.name, "legal_name": restaurant.legal_name, "address": restaurant.address, "phone": restaurant.phone,
        "gstin": restaurant.gstin if restaurant.gst_status != GstStatus.NONE else "", "gst_status": restaurant.gst_status,
        "footer": restaurant.invoice_footer,
    }  # fmt: skip


@transaction.atomic
def issue(request, bill_id, expected_total):
    bill = bill_to_change(request.user, bill_id)
    if bill.status == Status.ISSUED:
        return bill  # a second tap
    if bill.status != Status.DRAFT:
        raise Problem(409, "wrong_state", "This bill was cancelled. Look at the order again.")
    if bill.order.status != Order.Status.OPEN:
        raise Problem(409, "order_finished", "This order is already finished.")
    if bill.approvals.filter(status="waiting").exists():
        raise Problem(409, "request_waiting", "A discount is still waiting for approval. Wait for it, or withdraw it.")
    lines, result, came_to = work_out_draft(bill)
    if not lines:
        raise Problem(409, "nothing_ordered", "Everything on this order was cancelled.")
    if result.total != expected_total:
        raise Problem(409, "total_changed", f"The order changed. The total is now {rupees(result.total)}. Check it and try again.")
    for giver in {d.given_by for d, _ in came_to}:
        unapproved = sum(value for d, value in came_to if d.given_by == giver and d.approval_id is None)
        if over_limit(giver, result.items_total, unapproved):
            raise Problem(409, "over_limit", f"A discount is now above {giver}'s limit. Remove it and ask for approval.")

    restaurant = Restaurant.current()
    bill.day, bill.issued_at, bill.issued_by = open_day(), timezone.now(), request.user
    bill.status, bill.number, bill.seller = Status.ISSUED, series(), seller(restaurant)
    for field in ("items_total", "discount", "taxable", "service_charge", "rounding", "total"):
        setattr(bill, field, getattr(result, field))
    bill.cgst, bill.sgst, bill.igst = (result.tax(name) for name in ("cgst", "sgst", "igst"))
    # The rows go in first: the database accepts them only while the bill is a draft.
    BillLine.objects.bulk_create(
        BillLine(
            bill=bill, name=line.name, options=line.options, quantity=line.quantity, unit_price=line.unit_price, amount=item.amount,
            discount=item.discount, taxable=item.taxable, gst_rate=item.rate,
        )
        for line, item in zip(lines, result.items, strict=True)
    )  # fmt: skip
    BillTax.objects.bulk_create(
        BillTax(bill=bill, rate=t.rate, taxable=t.taxable, cgst=t.cgst, sgst=t.sgst, igst=t.igst) for t in result.taxes
    )
    for discount, off in came_to:
        discount.taken_off = off
        discount.save(update_fields=["taken_off"])
    bill.save()
    record(request, "bill_issued", subject=bill, total=rupees(bill.total))
    order = bill.order
    order.is_billed, order.is_paid = True, bill.total == 0
    order.save(update_fields=["is_billed", "is_paid"])
    close_if_finished(order)
    return bill


# ---------------------------------------------------------------- payments


@transaction.atomic
def pay(request, bill_id, *, key, method, amount, tip=0, tendered=None, reference=""):
    bill = bill_to_change(request.user, bill_id, Status.ISSUED)
    already = Payment.objects.filter(key=key).first()
    if already:
        if (already.bill_id, already.method, already.amount) != (bill.id, method, amount):
            raise Problem(409, "try_again", "That did not work. Close this and try again.")
        return bill
    due = money_on(bill).due
    if amount > due:
        raise Problem(409, "too_much", f"Only {rupees(due)} is left to pay." if due else "This bill is already paid.")
    if tendered is not None and (method != Method.CASH or tendered < amount + tip):
        raise Problem(422, "too_little_cash", "That is less than the amount to pay.", {"tendered": "Too little."})
    day, shift = open_day(), shift_for(request.user, method)
    Payment.objects.create(
        key=key, bill=bill, method=method, amount=amount, tip=tip, tendered=tendered, reference=reference, shift=shift, day=day,
        by=request.user,
    )  # fmt: skip
    record(request, "payment_taken", subject=bill, amount=rupees(amount), method=Method(method).label)
    if amount == due:
        bill.order.is_paid = True
        bill.order.save(update_fields=["is_paid"])
        close_if_finished(bill.order)
    return bill


# ---------------------------------------------------------------- refunds


def check_refund(bill, method, amount, lowers_bill):
    money = money_on(bill)
    label = Method(method).label
    left = total(bill.payments.filter(method=method)) - total(bill.refunds.filter(method=method))
    if amount > left:
        said = f"Only {rupees(left)} of this bill was paid by {label}." if left else f"Nothing on this bill was paid by {label}."
        raise Problem(409, "too_much", f"{said} Give money back the way it was paid.")
    if lowers_bill and money.due > 0:
        raise Problem(409, "not_paid", "This bill is not fully paid. Undo the payment instead.")
    return money


@transaction.atomic
def refund(request, bill_id, *, key, method, amount, lowers_bill, reason, approver=None):
    """Gives money back, or asks for approval. Returns the request, if any."""
    user, restaurant = request.user, Restaurant.current()
    bill = bill_to_change(user, bill_id, Status.ISSUED, anyone=True)
    if Refund.objects.filter(key=key).exists():
        return None
    money = check_refund(bill, method, amount, lowers_bill)
    so_far = money.refunded + amount
    needs_owner = restaurant.owner_approves_refund is not None and so_far > restaurant.owner_approves_refund
    # A Manager's own refund goes through directly; a cashier's only up to the limit the Owner set.
    if not needs_owner and (user.can("approve_requests") or so_far <= restaurant.refund_limit):
        make_refund(request, bill, user, key, method, amount, lowers_bill, reason)
        return None
    return ask(
        request, Kind.REFUND, bill=bill, reason=reason, amount=amount, needs_owner=needs_owner, approver=approver,
        summary=f"Refund {rupees(amount)} by {Method(method).label} on {bill}",
        details={"key": str(key), "method": method, "lowers_bill": lowers_bill},
    )  # fmt: skip


@when_approved(Kind.REFUND)
def refund_approved(request, approval):
    bill = bill_to_change(None, approval.bill_id, Status.ISSUED, anyone=True)
    wanted = approval.details
    check_refund(bill, wanted["method"], approval.amount, wanted["lowers_bill"])
    make_refund(
        request, bill, approval.asked_by, wanted["key"], wanted["method"], approval.amount, wanted["lowers_bill"], approval.reason, approval
    )


def make_refund(request, bill, person, key, method, amount, lowers_bill, reason, approval=None):
    day, shift = open_day(), shift_for(person, method)
    if method == Method.CASH:
        needs_cash(shift, amount)
    taxable, tax, _ = share(amount, [bill.taxable, bill.tax, bill.service_charge]) if lowers_bill else (0, 0, 0)
    Refund.objects.create(
        key=key, bill=bill, method=method, amount=amount, lowers_bill=lowers_bill, credit_note=series("CN") if lowers_bill else "",
        taxable=taxable, tax=tax, reason=reason, approval=approval, shift=shift, day=day, by=person,
    )  # fmt: skip
    record(request, "refund_given", actor=person, subject=bill, reason=reason, amount=rupees(amount), method=Method(method).label)
    if not lowers_bill:
        bill.order.is_paid = False
        bill.order.save(update_fields=["is_paid"])


# ---------------------------------------------------------------- cancelling


@transaction.atomic
def cancel_bill(request, bill_id, reason, approver=None):
    """Cancels an unpaid bill. Its number stays used, and the order can be changed and billed again."""
    bill = bill_to_change(request.user, bill_id, Status.ISSUED, anyone=True)
    check_nothing_received(bill)
    if request.user.can("cancel_bills"):
        make_cancelled(request, bill, request.user, reason)
        return None
    return ask(
        request, Kind.CANCEL_BILL, bill=bill, reason=reason, amount=bill.total, details={}, approver=approver,
        summary=f"Cancel {bill} ({rupees(bill.total)})",
    )  # fmt: skip


def check_nothing_received(bill):
    if money_on(bill).received:
        raise Problem(409, "has_payments", "Money was received on this bill. Give it back first.")
    if bill.refunds.filter(lowers_bill=True).exists():
        raise Problem(409, "has_credit_note", "This bill has a credit note, so it cannot be cancelled.")


@when_approved(Kind.CANCEL_BILL)
def cancel_approved(request, approval):
    bill = bill_to_change(None, approval.bill_id, Status.ISSUED, anyone=True)
    check_nothing_received(bill)
    make_cancelled(request, bill, approval.decided_by, approval.reason)


def make_cancelled(request, bill, person, reason):
    open_day(bill.day)  # a closed day keeps its figures
    bill.status, bill.cancelled_at, bill.cancelled_by, bill.cancel_reason = Status.CANCELLED, timezone.now(), person, reason
    bill.save(update_fields=["status", "cancelled_at", "cancelled_by", "cancel_reason"])
    order = bill.order
    order.is_billed = order.is_paid = False
    if order.status == Order.Status.CLOSED:  # the guests have left: there is nothing to bill again
        order.status, order.cancel_reason = Order.Status.CANCELLED, reason
    order.save(update_fields=["is_billed", "is_paid", "status", "cancel_reason"])
    record(request, "bill_cancelled", actor=person, subject=bill, reason=reason, total=rupees(bill.total))


# ---------------------------------------------------------------- cancelling dishes with approval


@when_approved(Kind.CANCEL_DISHES)
def cancel_dishes(request, approval):
    order = Order.objects.select_for_update(of=("self",)).get(pk=approval.order_id)
    if order.status != Order.Status.OPEN:
        raise Problem(409, "order_finished", "This order is already finished. Reject this request.")
    wanted = {int(line): quantity for line, quantity in approval.details["dishes"].items()}
    cancel_lines(request, order, wanted, approval.reason, actor=approval.decided_by)
