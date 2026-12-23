"""Points, store credit and gift cards: the only place that changes a balance.

Locks come after the bill and the till, and before the stock. Several people are always locked in the order of their numbers.
"""

from django.db.models import Q, Sum
from django.utils import timezone
from django.utils.crypto import salted_hmac

from guests.models import Customer
from guests.visitors import hashed
from money.models import CashMove, Method, Payment, Refund
from money.till import open_day, shift_for, total
from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant
from restaurant.words import rupees

from .models import GiftCard, Move

What, Why = Move.What, Move.Why
LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # none that look alike


# ---------------------------------------------------------------- balances


def hold(*ids):
    """These customers, locked until the end of the transaction."""
    # no_key: orders and bills that only point at a customer do not have to wait
    return {c.id: c for c in Customer.objects.select_for_update(no_key=True).filter(pk__in=[i for i in ids if i]).order_by("pk")}


def hold_for(order):
    """The customer of an order, together with the friend who may get points as well."""
    if not order.customer_id:
        return {}
    friend = Customer.objects.filter(pk=order.customer_id, brought_at=None).values_list("brought_by", flat=True).first()
    return hold(order.customer_id, friend)


def customer_of(order):
    customer = hold_for(order).get(order.customer_id)
    if not customer or customer.erased_at:
        raise Problem(409, "no_customer", "Say first which customer this order belongs to.")
    return customer


def write(owner, what, why, change, *, day=None, **about):
    """Changes a balance that is locked, and notes it. The database refuses anything below zero."""
    if not change:
        return None
    field = "left" if what == What.CARD else what.value
    after = getattr(owner, field) + change
    if after < 0:
        raise Problem(409, "not_enough", f"There is not enough: {told(what, getattr(owner, field))} left.")
    setattr(owner, field, after)
    owner.save(update_fields=[field])
    return Move.objects.create(
        what=what, why=why, change=change, after=after, day=day or Restaurant.current().day_of(), card=owner if what == What.CARD else None,
        customer=None if what == What.CARD else owner, **about,
    )  # fmt: skip


def told(what, amount):
    return f"{amount} {'point' if amount == 1 else 'points'}" if what == What.POINTS else rupees(amount)


# ---------------------------------------------------------------- paying with them


def holder(order, method, gift_code):
    """Whose balance a payment uses, locked."""
    if method == Method.GIFT:
        card = find_card(gift_code, lock=True)
        if not card.is_on:
            raise Problem(409, "card_off", "This gift card was switched off.")
        return card
    return customer_of(order)


def spend(owner, payment):
    """Takes a payment off the balance. It runs in the transaction of the payment: both happen or neither."""
    about = {"bill": payment.bill, "payment": payment, "by": payment.by, "day": payment.day}
    if payment.method == Method.POINTS:
        worth = Restaurant.current().point_worth
        if payment.amount % worth:
            raise Problem(422, "whole_points", f"One point is worth {rupees(worth)}. Take whole points off.", {"amount": "Whole points only."})
        write(owner, What.POINTS, Why.USED, -(payment.amount // worth), **about)
    else:
        write(owner, What.CARD if payment.method == Method.GIFT else What.CREDIT, Why.USED, -payment.amount, **about)


def give_back(refund):
    """A refund goes back to where the payment came from, or becomes store credit."""
    bill, about = refund.bill, {"bill": refund.bill, "refund": refund, "by": refund.by, "day": refund.day}
    if refund.method == Method.CREDIT:
        write(customer_of(bill.order), What.CREDIT, Why.BACK, refund.amount, **about)
    elif refund.method == Method.POINTS:
        # As many points as this part of the payment cost, whatever a point is worth today.
        used = -total(Move.objects.filter(bill=bill, what=What.POINTS, why__in=[Why.USED, Why.BACK]), "change")
        paid = total(bill.payments.filter(method=Method.POINTS)) - total(bill.refunds.filter(method=Method.POINTS)) + refund.amount
        write(customer_of(bill.order), What.POINTS, Why.BACK, used * refund.amount // paid, **about)
    else:
        left = refund.amount
        for card in cards_on(bill):
            part = min(left, -total(card.moves.filter(bill=bill), "change"))
            write(card, What.CARD, Why.BACK, part, **about)
            left -= part


def cards_on(bill):
    used = Move.objects.filter(bill=bill, what=What.CARD).values("card")
    return GiftCard.objects.select_for_update().filter(pk__in=used).order_by("pk")


# ---------------------------------------------------------------- earning


def settle(bill, by=None):
    """The points a bill should have earned by now, less what it already gave. So a refund takes its share back, and nothing counts twice."""
    order, restaurant = bill.order, Restaurant.current()
    held = hold_for(order)
    customer = held.get(order.customer_id)
    if not customer or customer.erased_at:
        return
    earned = Move.objects.filter(bill=bill, what=What.POINTS, why=Why.EARNED)
    first = earned.order_by("id").first()
    per = first.points_per if first else restaurant.points_per
    if per:
        whole = total(bill.payments) - total(bill.refunds)
        by_points = total(bill.payments.filter(method=Method.POINTS)) - total(bill.refunds.filter(method=Method.POINTS))
        food = bill.taxable - total(bill.refunds.filter(lowers_bill=True), "taxable")
        should = food * (whole - by_points) // (whole * per) if order.is_paid and whole > 0 else 0
        # Points that are already spent cannot be taken back.
        change = max(should - total(earned, "change"), -customer.points)
        write(customer, What.POINTS, Why.EARNED, change, bill=bill, points_per=per, by=by)
    if order.is_paid:
        thank_friend(bill, customer, held, restaurant, by)


def thank_friend(bill, customer, held, restaurant, by):
    """Both get points once the new guest has paid an order that is large enough. Only ever once."""
    if not restaurant.friends_on or not customer.brought_by_id or customer.brought_at or bill.total < restaurant.friend_smallest_bill:
        return
    friend = held.get(customer.brought_by_id)
    if not friend:
        return
    customer.brought_at = timezone.now()
    customer.save(update_fields=["brought_at"])
    write(customer, What.POINTS, Why.NEW, restaurant.new_friend_points, bill=bill, by=by)
    if friend.is_active and not friend.erased_at:
        write(friend, What.POINTS, Why.FRIEND, restaurant.friend_points, by=by)


# ---------------------------------------------------------------- gift cards


def code_for(key):
    """Nobody can guess it without SECRET_KEY, and the same card always gives the same code, so its slip can be printed again."""
    number, letters = int.from_bytes(salted_hmac("regulars.gift-card", str(key), algorithm="sha256").digest()), []
    for _ in range(12):
        number, i = divmod(number, len(LETTERS))
        letters.append(LETTERS[i])
    return "".join(letters)


def written(code):
    return "-".join(code[i : i + 4] for i in range(0, 12, 4))


def find_card(code, lock=False):
    tidy = "".join(c for c in code.upper() if c.isalnum())
    cards = GiftCard.objects.select_for_update() if lock else GiftCard.objects.select_related("customer")
    card = cards.filter(code_hash=hashed(tidy)).first()
    if not card:
        raise Problem(404, "wrong_code", "There is no gift card with this code.", {"gift_code": "Check the code.", "code": "Check the code."})
    return card


def make_card(request, *, key, value, paid_by, reference, customer_id, note):
    """Sells a gift card, or gives one away. Cash goes into the till of whoever sells it."""
    already = GiftCard.objects.filter(key=key).first()
    if already:
        return already
    if not paid_by and not request.user.can("manage_offers"):
        raise Problem(403, "not_allowed", "Only a Manager gives gift cards away.")
    day, shift, code = open_day(), shift_for(request.user, paid_by) if paid_by else None, code_for(key)
    card = GiftCard.objects.create(
        key=key, code_hash=hashed(code), ending=code[-4:], value=value, left=0, paid_by=paid_by, reference=reference, customer_id=customer_id,
        note=note, day=day, by=request.user,
    )  # fmt: skip
    write(card, What.CARD, Why.MADE, value, by=request.user, day=day)
    if paid_by == Method.CASH:
        CashMove.objects.create(key=key, shift=shift, day=day, by=request.user, is_out=False, amount=value, reason=f"{card} sold")
    record(request, "gift_card_made", subject=card, value=rupees(value), paid_by=Method(paid_by).label if paid_by else "A present")
    return card


# ---------------------------------------------------------------- figures


def owed_to_guests(day):
    """What gift cards and store credit are still worth at the end of a day."""
    found = Move.objects.filter(what__in=[What.CARD, What.CREDIT], day__lte=day).values("what").order_by().annotate(sum=Sum("change"))
    return {row["what"]: row["sum"] for row in found}


def sold_cards(**days):
    return GiftCard.objects.filter(~Q(paid_by=""), **days)


def given_away(since, until):
    """{day: paise}. What points paid for, and gift cards that nobody paid for: a cost of the restaurant."""
    days, by_day = {"day__range": (since, until)}, {}
    for rows, field, sign in (
        (Payment.objects.filter(method=Method.POINTS, **days), "amount", 1), (Refund.objects.filter(method=Method.POINTS, **days), "amount", -1),
        (GiftCard.objects.filter(paid_by="", **days), "value", 1),
    ):  # fmt: skip
        for row in rows.values("day").order_by("day").annotate(sum=Sum(field)):
            by_day[row["day"]] = by_day.get(row["day"], 0) + sign * row["sum"]
    return by_day
