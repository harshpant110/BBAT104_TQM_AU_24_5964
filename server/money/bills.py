"""Making bills, taking payments and giving money back.

Locking order, everywhere: order, bill, approval request, booking, till, customer, gift card, stock. Every function here runs in one transaction,
so a bill and its payment are saved together or not at all.
"""

from collections import defaultdict
from copy import copy
from decimal import Decimal

from django.db import transaction
from django.db.models import F, OuterRef, Q, Subquery, Sum
from django.db.models.functions import Coalesce
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from people.permissions import Role
from regulars import ledger
from restaurant.gstin import STATES
from restaurant.models import GstStatus, Restaurant, next_number
from restaurant.words import percent as percent_text
from restaurant.words import rupees
from service.models import Order, OrderLine, Supply
from service.orders import cancel_lines, close_if_finished, end_if_empty
from stock.recipes import sell

from . import deposits, online
from .approvals import Kind, ask, refund_for_the_owner, refuse_for_the_owner, when_approved
from .maths import Item, rounded, work_out
from .models import NOT_MONEY, Bill, BillLine, BillTax, Discount, HappyHour, Method, OnlineRefund, Payment, Refund, Voucher
from .till import needs_cash, open_day, shift_for, total

Status = Bill.Status

# ---------------------------------------------------------------- reading


def name_of(person):
    """Who did something. Nobody means that a guest did it online."""
    return person.full_name if person else "Online"


def summed(model, **where):
    rows = model.objects.filter(bill=OuterRef("pk"), **where).order_by().values("bill")
    return Coalesce(Subquery(rows.annotate(sum=Sum("amount")).values("sum")), 0)


def with_due(bills):
    """Adds what each bill has received, what was credited back, and what is still due."""
    return bills.annotate(paid=summed(Payment), refunded=summed(Refund), credited=summed(Refund, lowers_bill=True)).annotate(
        received=F("paid") - F("refunded"), due=F("total") - F("credited") - (F("paid") - F("refunded"))
    )


def money_on(bill):
    return with_due(Bill.objects.filter(pk=bill.pk)).get()


GONE = Q(status=OrderLine.Status.CANCELLED) & ~Q(order__status="cancelled")


def order_lines(order):
    # The dishes inside a set meal have no price of their own. An order that was cancelled as a whole still shows what it was.
    return list(order.lines.filter(part_of=None).exclude(GONE).select_related("order", "dish__category"))


def supply_of(line, restaurant):
    """How GST looks at this line. The app pays it on restaurant service it sold; goods with a code of their own, such as a bottle, stay ours."""
    by_app = line.order_id and line.order.gst_by_app and restaurant.charges_gst and line.dish.supply == Supply.TAXABLE
    return Supply.APP if by_app and (line.dish.hsn or "99").startswith("99") else line.dish.supply


def rate_of(line, restaurant):
    if not restaurant.charges_gst or supply_of(line, restaurant) != Supply.TAXABLE:
        return Decimal(0)
    for rate in (line.dish.gst_rate, line.dish.category.gst_rate):
        if rate is not None:
            return rate
    return restaurant.gst_rate


def before_gst(price, dish, restaurant):
    """What stays of a menu price once GST is out of it, to set against what a dish costs."""
    if not restaurant.prices_with_gst:
        return price
    return rounded(Decimal(price) * 100 / (100 + rate_of(OrderLine(dish=dish), restaurant)))


def work_out_lines(lines, discounts=(), with_service_charge=True, restaurant=None):
    restaurant = restaurant or Restaurant.current()
    return work_out(
        [Item(line.amount, rate_of(line, restaurant), [(d.percent, d.amount) for d in discounts if d.line_id and d.line_id == line.id]) for line in lines],
        [(d.percent, d.amount, d.most) for d in discounts if d.line_id is None],
        split=restaurant.gst_split,
        service_percent=restaurant.service_charge_percent if with_service_charge else 0,
        service_amount=restaurant.service_charge_amount if with_service_charge else 0,
        round_to_rupee=restaurant.round_to_rupee,
        inside=restaurant.prices_with_gst,
    )


def work_out_draft(bill, extra=None):
    """What the bill comes to right now. `extra` is a discount someone is thinking about."""
    if bill.pk:
        discounts = [*bill.discounts.filter(removed_at__isnull=True).select_related("voucher", "happy_hour"), *([extra] if extra else [])]
    else:
        discounts = happy_now(bill.order)  # a guest looks at the order before there is a bill
    return work_out_with(order_lines(bill.order), discounts, bill.with_service_charge)


def work_out_with(lines, discounts, with_service_charge=True, restaurant=None):
    """Of the vouchers and happy hours only the one that takes the most off counts, on top of what people gave."""
    offers, discounts = [d for d in discounts if d.offer], [d for d in discounts if not d.offer]
    best, result = None, work_out_lines(lines, discounts, with_service_charge, restaurant)
    for offer in offers:
        offer.most = offer.voucher and offer.voucher.most_off
        if offer.voucher and result.items_total < offer.voucher.smallest_bill:
            continue
        tried = work_out_lines(lines, [*discounts, offer], with_service_charge, restaurant)
        if tried.discount > result.discount and (not best or tried.discount > best[1].discount):
            best = offer, tried
    if best:
        discounts, result = [*discounts, best[0]], best[1]
    # What each discount came to: (discount, amount) pairs
    came_to = [(offer, 0) for offer in offers if not best or offer is not best[0]]
    for line, taken in zip(lines, result.item_discounts, strict=True):
        came_to += zip([d for d in discounts if d.line_id and d.line_id == line.id], taken, strict=True)
    came_to += zip([d for d in discounts if d.line_id is None], result.bill_discounts, strict=True)
    return lines, result, came_to


def comes_to(orders):
    """What each order costs its guests, by its id: as its bill says, or would say now."""
    orders = list(orders)
    bills = {bill.order_id: bill for bill in Bill.objects.filter(order__in=orders).exclude(status=Status.CANCELLED).select_related("order")}
    lines = defaultdict(list)
    for line in OrderLine.objects.filter(order__in=orders, part_of=None).exclude(GONE).select_related("order", "dish__category"):
        lines[line.order_id].append(line)
    restaurant, happy = Restaurant.current(), None
    found = {}
    for order in orders:
        if bill := bills.get(order.id):
            found[order.id] = bill.total if bill.status == Status.ISSUED else work_out_draft(bill)[1].total
        elif not lines[order.id]:
            found[order.id] = 0
        else:
            happy = happy_now() if happy is None else happy
            offers = [] if order.source in FIXED_PRICE else [copy(offer) for offer in happy]
            found[order.id] = work_out_with(lines[order.id], offers, restaurant=restaurant)[1].total
    return found


# ---------------------------------------------------------------- vouchers and happy hours


def runs(hour, moment):
    """Whether a happy hour is on. One that ends after midnight belongs to the day it began."""
    at, today = moment.time(), moment.weekday()
    if hour.starts < hour.ends:
        return today in hour.days and hour.starts <= at < hour.ends
    return (today in hour.days and at >= hour.starts) or ((today - 1) % 7 in hour.days and at < hour.ends)


# Takeaway from outside keeps the price the guest agreed to.
FIXED_PRICE = (Order.Source.WEBSITE, Order.Source.SOFTWARE, Order.Source.PLATFORM)


def happy_now(order=None, at=None):
    """The happy hours that are on, as discounts that are not saved."""
    if order and order.source in FIXED_PRICE:
        return []
    now = timezone.localtime(at)
    return [
        Discount(happy_hour=h, percent=h.percent, amount=h.amount, reason=h.name) for h in HappyHour.objects.filter(is_on=True, removed_at=None) if runs(h, now)
    ]


def why_not(voucher, items_total):
    """Why a voucher does not count on a bill of this size, or nothing."""
    today = Restaurant.current().day_of()
    if not voucher.is_on or voucher.removed_at:
        return "This coupon was switched off."
    if voucher.first_day and today < voucher.first_day:
        return f"This coupon starts on {voucher.first_day:%d %b %Y}."
    if voucher.last_day and today > voucher.last_day:
        return f"This coupon ended on {voucher.last_day:%d %b %Y}."
    if voucher.most_uses is not None and uses(voucher).count() >= voucher.most_uses:
        return "This coupon is used up."
    if items_total < voucher.smallest_bill:
        return f"This coupon needs dishes for {rupees(voucher.smallest_bill)} or more."
    return ""


def uses(voucher):
    """An issued bill holds its use, paid or not, and a cancelled one gives it back."""
    return voucher.discounts.filter(removed_at=None, taken_off__gt=0, bill__status=Status.ISSUED)


@transaction.atomic
def enter_voucher(request, bill_id, code):
    bill = bill_to_change(request.user, bill_id, Status.DRAFT)
    voucher = Voucher.objects.filter(code=code, removed_at=None).first()
    if not voucher:
        raise Problem(404, "wrong_code", "There is no coupon with this code.", {"code": "There is no coupon with this code."})
    there = bill.discounts.filter(removed_at=None, voucher__isnull=False).first()
    if there and there.voucher_id == voucher.id:
        return bill  # a second tap
    if there:
        raise Problem(409, "one_voucher", "One coupon for each bill. Take the other one off first.")
    refused = why_not(voucher, work_out_draft(bill)[1].items_total)
    if refused:
        raise Problem(409, "voucher_refused", refused, {"code": refused})
    Discount.objects.create(bill=bill, voucher=voucher, percent=voucher.percent, amount=voucher.amount, reason=str(voucher), given_by=request.user)
    record(request, "voucher_entered", subject=bill, voucher=voucher.code)
    return bill


# ---------------------------------------------------------------- one cashier per bill


@transaction.atomic
def start_bill(order_id, cashier, at=None):
    """The first cashier to open an order for billing gets it. Everyone else is told who has it. No cashier: a guest pays online.
    The happy hours are those of now, or of the moment a device last knew when it had no connection."""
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
    bill = Bill.objects.create(order=order, cashier=cashier, customer_name=order.guest_name, customer_phone=order.guest_phone)
    for happy in happy_now(order, at):
        happy.bill, happy.given_by = bill, cashier
        happy.save()
    return bill


def bill_to_change(user, bill_id, *statuses, anyone=False):
    """Loads and locks a bill, its order first."""
    order_id = get_object_or_404(Bill, pk=bill_id).order_id
    order = Order.objects.select_for_update(of=("self",)).get(pk=order_id)
    bill = Bill.objects.select_for_update(of=("self",)).get(pk=bill_id)
    bill.order = order
    if not anyone and bill.cashier_id != user.id:
        if bill.cashier_id:
            raise Problem(409, "taken", f"{bill.cashier} is handling this bill. Take it over first.")
        bill.cashier = user  # a guest started it online: whoever helps now has it
        bill.save(update_fields=["cashier"])
    if statuses and bill.status not in statuses:
        raise Problem(409, "wrong_state", f"This bill is {bill.get_status_display().lower()}. Look at it again.")
    return bill


@transaction.atomic
def take_over(request, bill_id):
    bill = bill_to_change(request.user, bill_id, Status.DRAFT, Status.ISSUED, anyone=True)
    if bill.cashier_id != request.user.id:
        before, bill.cashier = name_of(bill.cashier), request.user
        bill.save(update_fields=["cashier"])
        record(request, "bill_taken_over", subject=bill, cashier=[before, request.user.full_name])
    return bill


@transaction.atomic
def change_draft(request, bill_id, fields):
    bill = bill_to_change(request.user, bill_id, Status.DRAFT)
    for field, value in fields.items():
        setattr(bill, field, value)
    bill.save(update_fields=list(fields))
    return bill


# ---------------------------------------------------------------- discounts


def own_percent(person):
    """What somebody may take off alone: the limit of the restaurant, or their own when that is lower."""
    most, own = Restaurant.current().most_discount_percent, person.discount_percent_limit
    return most if own is None else min(most, own)


def over_limit(person, items_total, unapproved):
    if person.can("approve_requests"):  # they could say yes to anybody else
        return False
    if person.discount_amount_limit is not None and unapproved > person.discount_amount_limit:
        return True
    return unapproved * 100 > items_total * own_percent(person)


def for_the_owner(items_total, by_hand):
    """Whether what people took off a bill together is so much that only the Owner may agree."""
    above = Restaurant.current().owner_approves_discount_percent
    return above is not None and by_hand * 100 > items_total * above


@transaction.atomic
def give_discount(request, bill_id, *, line_id, percent, amount, reason, approver=None):
    """Applies a discount, or asks for approval when it is above this person's own limit. Returns the request, if any."""
    bill = bill_to_change(request.user, bill_id, Status.DRAFT)
    line = get_object_or_404(bill.order.lines.filter(part_of=None).exclude(status=OrderLine.Status.CANCELLED), pk=line_id) if line_id else None
    discount = Discount(bill=bill, line=line, percent=percent, amount=amount, reason=reason, given_by=request.user)
    if bill.discounts.filter(removed_at__isnull=True, line=line, percent=percent, amount=amount, reason=reason).exists():
        raise Problem(409, "same_discount", "This discount is already on the bill.")
    _, result, came_to = work_out_draft(bill, extra=discount)
    off = next(value for d, value in came_to if d is discount)
    if not off:
        raise Problem(422, "no_discount", "This takes nothing off the bill.")
    by_hand = sum(value for d, value in came_to if not d.offer)
    if len(reason) < 3 and Restaurant.current().discount_needs_reason:
        raise Problem(422, "no_reason", "Say why you are giving this discount.", {"reason": "At least 3 letters."})
    unapproved = sum(value for d, value in came_to if d.approval_id is None and not d.offer)
    needs_owner = for_the_owner(result.items_total, by_hand)
    if not needs_owner and not over_limit(request.user, result.items_total, unapproved):
        discount.save()
        record(request, "discount_given", subject=bill, reason=reason, amount=rupees(off), on=line.name if line else "the whole bill")
        return None
    what = percent_text(percent) if percent is not None else rupees(amount)
    return ask(
        request, Kind.DISCOUNT, bill=bill, reason=reason, amount=off, approver=approver,
        summary=f"{what} off {line.name if line else 'the bill'} for {bill.order} ({rupees(off)} of {rupees(result.items_total)})",
        details={"line": line_id, "percent": str(percent) if percent is not None else None, "amount": amount},
        needs_owner=needs_owner,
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
    # What was asked for alone may be too much together with what came on the bill since.
    _, result, came_to = work_out_draft(bill)
    by_hand = sum(value for d, value in came_to if not d.offer)
    if for_the_owner(result.items_total, by_hand) and approval.decided_by.role != Role.OWNER:
        raise Problem(403, "needs_owner", "Together with the other discounts this is above the limit for Managers. The Owner must decide.")


@transaction.atomic
def remove_discount(request, bill_id, discount_id):
    bill = bill_to_change(request.user, bill_id, Status.DRAFT)
    discount = get_object_or_404(bill.discounts, pk=discount_id, removed_at__isnull=True)
    if not discount.offer and not request.user.can("give_discounts"):
        raise Problem(403, "not_allowed", "Your role does not allow this.")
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
    status = restaurant.gst_status_now
    return {
        "name": restaurant.trade_name or restaurant.name, "legal_name": restaurant.legal_name, "address": restaurant.address, "phone": restaurant.phone,
        "gstin": restaurant.gstin if status != GstStatus.NONE else "", "gst_status": status, "footer": restaurant.invoice_footer,
        "hsn": restaurant.hsn, "state": f"{STATES[restaurant.state]} ({restaurant.state})" if restaurant.charges_gst and restaurant.state in STATES else "",
    }  # fmt: skip


@transaction.atomic
def issue(request, bill_id, expected_total):
    return make_issued(request, bill_to_change(request.user, bill_id), expected_total, request.user)


def make_issued(request, bill, expected_total, person):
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
    for discount, off in came_to:
        if discount.voucher_id and (off or not any(d.happy_hour_id and value for d, value in came_to)):
            refused = why_not(Voucher.objects.select_for_update().get(pk=discount.voucher_id), result.items_total)
            if refused:
                raise Problem(409, "voucher_refused", f"{refused} Take it off the bill.")
    by_hand = sum(value for d, value in came_to if not d.offer)
    for giver in {d.given_by for d, _ in came_to if not d.offer}:
        unapproved = sum(value for d, value in came_to if d.given_by == giver and d.approval_id is None and not d.offer)
        if over_limit(giver, result.items_total, unapproved):
            raise Problem(409, "over_limit", f"A discount is now above {giver}'s limit. Remove it and ask for approval.")
    if for_the_owner(result.items_total, by_hand) and not any(d.approval and d.approval.decided_by.role == Role.OWNER for d, _ in came_to):
        raise Problem(409, "over_limit", "The discounts are now above the limit for Managers. Remove one and ask for approval again.")

    restaurant = Restaurant.current()
    bill.day, bill.issued_at, bill.issued_by = open_day(), timezone.now(), person
    bill.status, bill.number, bill.seller = Status.ISSUED, series(), seller(restaurant)
    for field in ("items_total", "discount", "gst_inside", "taxable", "service_charge", "rounding", "total"):
        setattr(bill, field, getattr(result, field))
    bill.cgst, bill.sgst, bill.igst = (result.tax(name) for name in ("cgst", "sgst", "igst"))
    # The rows go in first: the database accepts them only while the bill is a draft.
    BillLine.objects.bulk_create(
        BillLine(
            bill=bill, dish=line.dish, name=line.name, options=line.options, quantity=line.quantity, unit_price=line.unit_price, amount=item.amount,
            discount=item.discount, taxable=item.taxable, gst_rate=item.rate, hsn=line.dish.hsn or restaurant.hsn, supply=supply_of(line, restaurant),
        )
        for line, item in zip(lines, result.items, strict=True)
    )  # fmt: skip
    BillTax.objects.bulk_create(BillTax(bill=bill, rate=t.rate, taxable=t.taxable, cgst=t.cgst, sgst=t.sgst, igst=t.igst) for t in result.taxes)
    for discount, off in came_to:
        discount.taken_off = off
        discount.save(update_fields=["taken_off"])
    bill.save()
    record(request, "bill_issued", actor=person, who="" if person else "Guest", subject=bill, total=rupees(bill.total))
    order = bill.order
    order.is_billed, order.is_paid = True, bill.total == 0
    order.save(update_fields=["is_billed", "is_paid"])
    if order.is_paid:
        sell(order, person)
    close_if_finished(order)
    return bill


# ---------------------------------------------------------------- payments


@transaction.atomic
def pay(request, bill_id, *, key, method, amount, tip=0, tendered=None, reference="", gift_code=""):
    bill = bill_to_change(request.user, bill_id, Status.ISSUED)
    already = Payment.objects.filter(key=key).first()
    if already:
        if (already.bill_id, already.method, already.amount) != (bill.id, method, amount):
            raise Problem(409, "try_again", "That did not work. Close this and try again.")
        return bill
    page = bill.order.online_payments.filter(status="open").first()
    if page:
        online.close_page(page)  # otherwise the guest could still pay the same bill online
        bill.refresh_from_db()
    due = money_on(bill).due
    if amount > due:
        raise Problem(409, "too_much", f"Only {rupees(due)} is left to pay." if due else "This bill is already paid.")
    if tendered is not None and (method != Method.CASH or tendered < amount + tip):
        raise Problem(422, "too_little_cash", "That is less than the amount to pay.", {"tendered": "Too little."})
    if tip and method in NOT_MONEY:
        raise Problem(422, "no_tip", "A tip is paid with money.", {"tip": "Take it as money."})
    day, shift = open_day(), shift_for(request.user, method)
    owner = ledger.holder(bill.order, method, gift_code) if method in NOT_MONEY and method != Method.DEPOSIT else None
    if method == Method.GIFT:
        reference = f"…{owner.ending}"
    payment = Payment.objects.create(
        key=key, bill=bill, method=method, amount=amount, tip=tip, tendered=tendered, reference=reference, shift=shift, day=day,
        by=request.user,
    )  # fmt: skip
    if owner:
        ledger.spend(owner, payment)
    elif method == Method.DEPOSIT:
        deposits.spend(payment)
    record(request, "payment_taken", subject=bill, amount=rupees(amount), method=Method(method).label)
    if amount == due:
        mark_paid(bill.order, request.user)
    return bill


@transaction.atomic
def pay_later(request, bill_id):
    """Lets a guest the restaurant knows leave without paying everything. The bill stays on the list of money owed."""
    bill = bill_to_change(request.user, bill_id, Status.ISSUED)
    if bill.on_account_at:
        return bill  # a second tap
    if not money_on(bill).due:
        raise Problem(409, "paid", "This bill is already paid.")
    if not bill.customer_name or not bill.customer_phone:
        raise Problem(409, "who_owes", "Only for guests you know: cancel this bill, and write their name and phone number on the new one.")
    page = bill.order.online_payments.filter(status="open").first()
    if page:
        online.close_page(page)
        bill.refresh_from_db()
    due = money_on(bill).due
    if not due:
        return bill  # the guest had just paid online
    bill.on_account_at, bill.on_account_by = timezone.now(), request.user
    bill.save(update_fields=["on_account_at", "on_account_by"])
    record(request, "bill_on_account", subject=bill, amount=rupees(due))
    sell(bill.order, request.user)
    close_if_finished(bill.order)
    return bill


def mark_paid(order, person=None):
    order.is_paid = True
    order.save(update_fields=["is_paid"])
    ledger.settle(order.bills.get(status=Status.ISSUED), person)
    sell(order, person)
    close_if_finished(order)


# ---------------------------------------------------------------- refunds


def check_refund(bill, method, amount, lowers_bill, as_credit=False):
    money = money_on(bill)
    label = Method(method).label
    left = total(bill.payments.filter(method=method)) - total(bill.refunds.filter(Q(method=method, instead_of="") | Q(instead_of=method)))
    if method == Method.ONLINE:
        left -= total(OnlineRefund.objects.filter(online__payment__bill=bill, refund=None).exclude(status="failed"))
    if amount > left:
        said = f"Only {rupees(left)} of this bill was paid by {label}." if left else f"Nothing on this bill was paid by {label}."
        raise Problem(409, "too_much", f"{said} Give money back the way it was paid.")
    if lowers_bill and money.due > 0:
        raise Problem(409, "not_paid", "This bill is not fully paid. Undo the payment instead.")
    if as_credit:
        if method in NOT_MONEY or not lowers_bill:
            raise Problem(409, "no_credit", "Only a refund of money can become store credit.")
        ledger.customer_of(bill.order)


def given_back(bill):
    """What went back on this bill, and what the provider is still sending. Points are not money: they have no part in the limits."""
    on_its_way = OnlineRefund.objects.filter(online__payment__bill=bill, refund=None).exclude(status="failed")
    return total(bill.refunds.exclude(method=Method.POINTS)) + total(on_its_way)


@transaction.atomic
def refund(request, bill_id, *, key, method, amount, lowers_bill, reason, as_credit=False, approver=None):
    """Gives money back, or asks for approval. Returns the request, if any."""
    user, restaurant = request.user, Restaurant.current()
    bill = bill_to_change(user, bill_id, Status.ISSUED, anyone=True)
    if Refund.objects.filter(key=key).exists() or OnlineRefund.objects.filter(key=key).exists():
        return None
    check_refund(bill, method, amount, lowers_bill, as_credit)
    so_far = given_back(bill) + (0 if method == Method.POINTS else amount)
    needs_owner = refund_for_the_owner(so_far)
    # A Manager's own refund goes through directly; a cashier's only up to the limit the Owner set.
    if not needs_owner and (user.can("approve_requests") or so_far <= restaurant.refund_limit):
        make_refund(request, bill, user, key, method, amount, lowers_bill, reason, as_credit)
        return None
    return ask(
        request, Kind.REFUND, bill=bill, reason=reason, amount=amount, needs_owner=needs_owner, approver=approver,
        summary=f"Refund {rupees(amount)} {'as store credit' if as_credit else f'by {Method(method).label}'} on {bill}",
        details={"key": str(key), "method": method, "lowers_bill": lowers_bill, "as_credit": as_credit},
    )  # fmt: skip


@when_approved(Kind.REFUND)
def refund_approved(request, approval):
    bill = bill_to_change(None, approval.bill_id, Status.ISSUED, anyone=True)
    wanted = approval.details
    as_credit = wanted.get("as_credit", False)
    check_refund(bill, wanted["method"], approval.amount, wanted["lowers_bill"], as_credit)
    refuse_for_the_owner(approval, given_back(bill) + (0 if wanted["method"] == Method.POINTS else approval.amount))
    make_refund(request, bill, approval.asked_by, wanted["key"], wanted["method"], approval.amount, wanted["lowers_bill"], approval.reason, as_credit, approval)


def make_refund(request, bill, person, key, method, amount, lowers_bill, reason, as_credit=False, approval=None):
    if as_credit:
        return write_refund(request, bill, person, key, Method.CREDIT, amount, lowers_bill, reason, approval, instead_of=method)
    if method == Method.ONLINE:
        # The provider has to agree first. The refund counts once it does, see online.py.
        return online.ask_for_refund(bill, person, key, amount, lowers_bill, reason, approval)
    return write_refund(request, bill, person, key, method, amount, lowers_bill, reason, approval)


def credited(bill, amount):
    """How much of a refund was sale and how much GST. It is worked out over all credit notes of the bill together,
    so that several small ones come to the same as one large one, and a bill that went back completely leaves nothing behind."""
    before = bill.refunds.filter(lowers_bill=True).aggregate(amount=Sum("amount"), taxable=Sum("taxable"), tax=Sum("tax"))
    so_far = (before["amount"] or 0) + amount
    return [max(0, rounded(Decimal(part * so_far) / bill.total) - (before[name] or 0)) for name, part in (("taxable", bill.taxable), ("tax", bill.tax))]


def write_refund(request, bill, person, key, method, amount, lowers_bill, reason, approval=None, instead_of=""):
    day, shift = open_day(), shift_for(person, method)
    if method == Method.CASH:
        needs_cash(shift, amount)
    taxable, tax = credited(bill, amount) if lowers_bill else (0, 0)
    refund = Refund.objects.create(
        key=key, bill=bill, method=method, instead_of=instead_of, amount=amount, lowers_bill=lowers_bill, credit_note=series("CN") if lowers_bill else "",
        taxable=taxable, tax=tax, reason=reason, approval=approval, shift=shift, day=day, by=person,
    )  # fmt: skip
    record(request, "refund_given", actor=person, subject=bill, reason=reason, amount=rupees(amount), method=Method(method).label)
    if not lowers_bill:
        bill.order.is_paid = False
        bill.order.save(update_fields=["is_paid"])
    if method == Method.DEPOSIT:
        deposits.undo(refund)
    elif method in NOT_MONEY:
        ledger.give_back(refund)
    ledger.settle(bill, person)
    return refund


# ---------------------------------------------------------------- cancelling


@transaction.atomic
def cancel_bill(request, bill_id, reason, approver=None):
    """Cancels an unpaid bill: its number stays used, and the order can be changed and billed again. A paid one is only marked, once all its money went back."""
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
    page = bill.order.online_payments.filter(status="open").first()
    if page:
        online.close_page(page)
    if bill.order.online_payments.filter(status="odd").exists():
        raise Problem(409, "odd_payment", "An online payment for this order needs a look first. See Online payments.")
    if bill.cancelled_at:
        raise Problem(409, "wrong_state", "This bill is already voided.")
    money = money_on(bill)
    if money.received:
        raise Problem(409, "has_payments", "Money was received on this bill. Give it back first.")
    if money.credited and money.due:
        raise Problem(409, "has_credit_note", "Only a part of this bill was given back. It can be voided once all of it was.")


@when_approved(Kind.CANCEL_BILL)
def cancel_approved(request, approval):
    bill = bill_to_change(None, approval.bill_id, Status.ISSUED, anyone=True)
    check_nothing_received(bill)
    make_cancelled(request, bill, approval.decided_by, approval.reason)


def make_cancelled(request, bill, person, reason):
    bill.cancelled_at, bill.cancelled_by, bill.cancel_reason = timezone.now(), person, reason
    credited = bill.refunds.filter(lowers_bill=True).exists()  # its invoice and credit note stay valid, so it stays issued
    bill.status = bill.status if credited else Status.CANCELLED
    bill.save(update_fields=["status", "cancelled_at", "cancelled_by", "cancel_reason"])
    if credited:
        record(request, "bill_cancelled", actor=person, subject=bill, reason=reason, total=rupees(bill.total))
        return
    order = bill.order
    order.is_billed = order.is_paid = False
    if order.status == Order.Status.CLOSED:  # the guests have left: there is nothing to bill again
        order.status, order.cancel_reason = Order.Status.CANCELLED, reason
    order.save(update_fields=["is_billed", "is_paid", "status", "cancel_reason"])
    record(request, "bill_cancelled", actor=person, who="" if person else "Guest", subject=bill, reason=reason, total=rupees(bill.total))


# ---------------------------------------------------------------- cancelling dishes with approval


@when_approved(Kind.CANCEL_DISHES)
def cancel_dishes(request, approval):
    order = Order.objects.select_for_update(of=("self",)).get(pk=approval.order_id)
    if order.status != Order.Status.OPEN:
        raise Problem(409, "order_finished", "This order is already finished. Reject this request.")
    wanted = {int(line): quantity for line, quantity in approval.details["dishes"].items()}
    cancel_lines(request, order, wanted, approval.reason, actor=approval.decided_by)
    if approval.details.get("whole"):
        end_if_empty(request, order, approval.reason)
