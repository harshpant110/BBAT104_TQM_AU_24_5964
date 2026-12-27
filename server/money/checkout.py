"""The bill and its payment in one step. Looking at the sums runs the very same step and then undoes it, so what the cashier sees is what is charged."""

from django.db import transaction

from people.access import Problem
from restaurant.models import Restaurant

from . import bills, deposits
from .bills import Status
from .models import Bill, Discount


class Undo(Exception):
    pass


def look(request, order_id, wanted):
    """What the order would come to, and what is still due. Nothing is kept."""
    try:
        with transaction.atomic():
            found = prepared(request, order_id, wanted, only_looking=True)
            raise Undo
    except Undo:
        return found


@transaction.atomic
def finish(request, order_id, wanted, payments, expected_total, approver=None):
    """Issues the bill when there is none yet, and takes the payments. All of it, or nothing."""
    bill = bills.start_bill(order_id, request.user)
    if bill.status == Status.DRAFT:
        # A payment that was sent twice finds the bill issued, so none of this happens again.
        prepared(request, order_id, wanted, approver=approver)
        bills.issue(request, bill.id, expected_total)
    for payment in payments:
        bills.pay(request, bill.id, **payment)
    return bill


def prepared(request, order_id, wanted, only_looking=False, approver=None):
    """The draft with exactly the discounts and the voucher on this screen, on top of what a Manager approved."""
    bill = bills.start_bill(order_id, request.user)
    if bill.status != Status.DRAFT:
        money = bills.money_on(bill)
        return {
            "figures": figures(bill),
            "due": money.due,
            "received": money.received,
            "needs_approval": False,
            "locked": True,
            "offer": "",
            "voucher_problem": "",
        }
    if not only_looking:
        bills.bill_to_change(request.user, bill.id, Status.DRAFT)
    by_hand = given_by_hand(bill)
    keep = {(d.line_id, d.percent, d.amount, d.reason) for d in by_hand}
    asked = [(d["line_id"], d["percent"], d["amount"], wanted["reason"]) for d in wanted["discounts"]]
    if request.user.can("give_discounts"):
        for discount in by_hand:
            if (discount.line_id, discount.percent, discount.amount, discount.reason) not in asked:
                bills.remove_discount(request, bill.id, discount.id)
    needs_approval, problem = False, ""
    for line_id, percent, amount, reason in asked:
        if (line_id, percent, amount, reason) in keep:
            continue
        if not request.user.can("give_discounts"):
            raise Problem(403, "not_allowed", "Your role does not allow this.")
        if only_looking:
            Discount.objects.create(bill=bill, line_id=line_id, percent=percent, amount=amount, reason=reason, given_by=request.user)
        else:
            waits = bills.give_discount(request, bill.id, line_id=line_id, percent=percent, amount=amount, reason=reason, approver=approver)
            if waits and waits.status != "approved":
                raise Problem(409, "needs_approval", "A Manager has to approve this discount.")
    if wanted["voucher"]:
        there = bill.discounts.filter(removed_at=None, voucher__isnull=False).first()
        if there and there.voucher.code != wanted["voucher"]:
            bills.remove_discount(request, bill.id, there.id)
        try:
            with transaction.atomic():
                bills.enter_voucher(request, bill.id, wanted["voucher"])
        except Problem as refused:
            if not only_looking:
                raise
            problem = refused.message
    else:
        for old in bill.discounts.filter(removed_at=None, voucher__isnull=False):
            bills.remove_discount(request, bill.id, old.id)
    if bill.with_service_charge != wanted["with_service_charge"]:
        bills.change_draft(request, bill.id, {"with_service_charge": wanted["with_service_charge"]})
        bill.with_service_charge = wanted["with_service_charge"]
    if not only_looking:
        return None
    _, result, came_to = bills.work_out_draft(bill)
    if any(not d.offer and d.approval_id is None for d, _ in came_to):
        mine = sum(value for d, value in came_to if d.approval_id is None and not d.offer)
        needs_approval = bills.over_limit(request.user, result.items_total, mine) or bills.for_the_owner(
            result.items_total, sum(value for d, value in came_to if not d.offer)
        )
    return {
        "figures": figures(result), "due": result.total, "received": 0, "needs_approval": needs_approval, "locked": False,
        "offer": next((d.reason for d, value in came_to if d.offer and value), ""), "voucher_problem": problem,
    }  # fmt: skip


def given_by_hand(bill):
    """What the cashier gave within their own limit, and may still change."""
    return bill.discounts.filter(removed_at=None, approval=None, voucher=None, happy_hour=None)


def figures(source):
    found = {name: getattr(source, name) for name in ("items_total", "discount", "gst_inside", "taxable", "service_charge", "rounding", "total")}
    issued = isinstance(source, Bill)
    return {**found, **{name: getattr(source, name) if issued else source.tax(name) for name in ("cgst", "sgst", "igst")}}


def around(order, user):
    """What else the screen needs: who the guest is, what they have here, and what is on the bill already."""
    bill = order.bills.exclude(status=Status.CANCELLED).first()
    restaurant, customer = Restaurant.current(), order.customer
    knows = customer and not customer.erased_at and user.can("see_customers")
    return {
        "bill_id": bill.id if bill else None,
        "number": bill.number if bill else "",
        "taken_by": bills.name_of(bill.cashier) if bill and bill.cashier_id else "",
        "is_taken": bool(bill and bill.cashier_id and bill.cashier_id != user.id),
        "customer": {"id": customer.id, "name": customer.name, "phone": customer.phone, "points": customer.points, "worth": customer.points * restaurant.point_worth, "credit": customer.credit} if knows else None,
        "point_worth": restaurant.point_worth,
        "deposit": deposits.held_for(order),
        "payments": [{"id": p.id, "method": p.method, "amount": p.amount, "tip": p.tip} for p in bill.payments.all()] if bill else [],
        "with_service_charge": bill.with_service_charge if bill else True,
        "service_charge": {"percent": f"{restaurant.service_charge_percent:f}", "amount": restaurant.service_charge_amount} if restaurant.has_service_charge else None,
        "discounts": [
            {"line_id": d.line_id, "percent": None if d.percent is None else f"{d.percent.normalize():f}", "amount": d.amount, "reason": d.reason} for d in given_by_hand(bill)
        ] if bill and bill.status == Status.DRAFT else [],
        "limit_percent": f"{bills.own_percent(user):f}",
        "has_upi": bool(restaurant.upi_address),
        "voucher": next((d.voucher.code for d in bill.discounts.filter(removed_at=None, voucher__isnull=False).select_related("voucher")), "") if bill else "",
    }  # fmt: skip
