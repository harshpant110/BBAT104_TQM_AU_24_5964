"""Who our guests are. Only the Cashier and the Manager see this, never the Owner."""

import re
import secrets
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import Count, F, Func, Max, OuterRef, Q, Subquery, Sum, Value
from django.db.models.functions import Coalesce
from django.utils import timezone

from guests.models import Customer, Seat
from guests.visitors import tidy_phone
from money.bills import with_due
from money.models import Bill
from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant
from service.models import Order

from .ledger import LETTERS, What, Why, hold, write

REGULAR = 5  # visits
AWAY = timedelta(days=60)
MOST_ADDRESSES = 10


def known():
    """Everybody except records that were joined with another one or deleted."""
    return Customer.objects.filter(joined_into=None, erased_at=None)


def with_visits(rows):
    paid = Order.objects.filter(customer=OuterRef("pk"), is_paid=True).order_by().values("customer")
    return rows.annotate(
        visits=Coalesce(Subquery(paid.annotate(n=Count("id")).values("n")), 0), last_visit=Subquery(paid.annotate(last=Max("opened_at")).values("last"))
    )


def matching(text):
    digits = re.sub(r"\D", "", text).lstrip("0")
    match = Q(name__icontains=text) | Q(email__icontains=text)
    return match | Q(phone__contains=digits) if len(digits) >= 3 else match


def spent(customer):
    """What they paid for their bills, less what they got back."""
    return with_due(Bill.objects.filter(order__customer=customer, status="issued")).aggregate(sum=Sum("received"))["sum"] or 0


def reachable(phone, email):
    """For an account on the website, where they sign in with one of the two."""
    if not phone and not email:
        raise Problem(422, "no_contact", "Enter a mobile number or an email address.", {"phone": "Fill in one of the two.", "email": "Fill in one of the two."})


NAMELESS = "Unnamed customer"


def check_person(customer, data):
    """Tidies what was typed in place."""
    data["phone"], data["email"] = tidy_phone(data["phone"]), data["email"].lower()
    if not any(data[field] for field in ("name", "phone", "email")):
        raise Problem(422, "no_contact", "Enter a name, a mobile number or an email address.", {"name": "Fill in one of the three."})
    data["name"] = data["name"] or NAMELESS
    if customer and customer.password and (data["phone"], data["email"]) != (customer.phone, customer.email):
        raise Problem(409, "own_account", "This guest signs in on our website with that number or address, so only they can change it.")
    if data["phone"] and data["phone"] != (customer and customer.phone):
        there = known().filter(phone=data["phone"]).exclude(pk=customer and customer.pk).first()
        if there:
            raise Problem(409, "known_already", f"{there} already has this number.", {"phone": f"This is the number of {there}."})


@transaction.atomic
def save_customer(request, customer, data, friend_code="", whole=True):
    """Writes someone down, or changes what is written. One number stands on one record. `whole`: who they are, not only their addresses."""
    if whole:
        check_person(customer, data)
    before = {field: getattr(customer, field) for field in data} if customer else {}
    if not customer:
        customer = Customer.objects.create(**data)
        record(request, "customer_added", subject=f"Customer {customer.id}")
        if friend_code:
            brought(customer.id, friend_code)
        return customer
    changed = [field for field in data if before[field] != data[field]]
    if changed:
        for field in changed:
            setattr(customer, field, data[field])
        customer.save(update_fields=changed)
        # Which fields, never what was in them: the Owner reads the log.
        record(request, "customer_changed", subject=f"Customer {customer.id}", fields=", ".join(changed))
    return customer


# ---------------------------------------------------------------- orders


@transaction.atomic
def give_order(order_id, customer_id):
    """Says whose order it is, or that it is nobody's."""
    order = Order.objects.select_for_update(of=("self",)).filter(pk=order_id).first()
    customer = known().filter(pk=customer_id, is_active=True).first() if customer_id else None
    if not order or (customer_id and not customer):
        raise Problem(404, "not_found", "That was not found.")
    if order.customer_id == customer_id:
        return order
    if order.status == Order.Status.CANCELLED or order.is_paid:
        raise Problem(409, "order_finished", "This order is already paid or cancelled.")
    bill = order.bills.exclude(status="cancelled").first()
    if bill and bill.moves.filter(customer__isnull=False).exists():
        raise Problem(409, "balance_used", "Points or store credit were used on this bill. Give them back first.")
    before = Customer.objects.filter(pk=order.customer_id).first()
    order.customer = customer
    # The name on the order follows, unless somebody typed another one.
    if not order.guest_name or (before and order.guest_name == before.name):
        order.guest_name, order.guest_phone = (customer.name, customer.phone) if customer else ("", "")
    order.save(update_fields=["customer", "guest_name", "guest_phone"])
    if bill and bill.status == "draft" and (not bill.customer_name or (before and bill.customer_name == before.name)):
        bill.customer_name, bill.customer_phone = order.guest_name, order.guest_phone
        bill.save(update_fields=["customer_name", "customer_phone"])
    return order


# ---------------------------------------------------------------- bring a friend


def friend_code(customer):
    """Their own code to share, made when somebody first asks for it."""
    while not customer.friend_code:
        code = "".join(secrets.choice(LETTERS) for _ in range(8))
        if not Customer.objects.filter(friend_code=code).exists():
            Customer.objects.filter(pk=customer.pk, friend_code="").update(friend_code=code)
            customer.refresh_from_db(fields=["friend_code"])
    return customer.friend_code


def digits_of(field):
    return Func(F(field), Value(r"\D"), Value(""), Value("g"), function="regexp_replace")


def was_here(customer):
    """Whether this person, or anybody with their number, paid here before or already came through a friend."""
    last_ten = customer.phone[-10:]
    paid = Order.objects.filter(is_paid=True)
    others = Customer.objects.filter(phone__endswith=last_ten).exclude(pk=customer.pk)
    return (
        paid.filter(Q(customer=customer) | Q(customer__in=others)).exists()
        or others.filter(brought_by__isnull=False).exists()
        or paid.annotate(digits=digits_of("guest_phone")).filter(digits__endswith=last_ten).exists()
        or Bill.objects.filter(order__is_paid=True).annotate(digits=digits_of("customer_phone")).filter(digits__endswith=last_ten).exists()
    )


@transaction.atomic
def brought(customer_id, code):
    """A new guest names the friend who told them about us. The points come with the first order that is large enough."""
    wrong = {"friend_code": "Check the code."}
    if not Restaurant.current().friends_on:
        raise Problem(409, "no_friends", "Codes of friends are not used at the moment.")
    friend_id = known().filter(friend_code=code.upper(), is_active=True).exclude(friend_code="").values_list("pk", flat=True).first()
    if not friend_id:
        raise Problem(404, "wrong_code", "Nobody has this code.", wrong)
    held = hold(customer_id, friend_id)
    customer, friend = held[customer_id], held[friend_id]
    if customer.brought_by_id:
        raise Problem(409, "has_friend", "A friend's code was already used for this guest.", wrong)
    if len(customer.phone) < 10:
        raise Problem(
            409, "needs_phone", "Write down their phone number first. A friend's code counts once for each number.", {"phone": "Needed for the code."}
        )
    if friend == customer or friend.phone[-10:] == customer.phone[-10:]:
        raise Problem(409, "own_code", "Nobody can invite themselves.", wrong)
    if was_here(customer):
        raise Problem(409, "not_new", "A friend's code is only for guests who never paid here before.", wrong)
    customer.brought_by = friend
    customer.save(update_fields=["brought_by"])
    return customer


# ---------------------------------------------------------------- one person, two records


@transaction.atomic
def join(request, keep_id, other_id):
    """Moves everything of the second record to the first one and closes the second. This cannot be undone."""
    if keep_id == other_id:
        raise Problem(409, "same_record", "These are the same record.")
    # Orders are locked before people, as everywhere.
    list(Order.objects.select_for_update(of=("self",), no_key=True).filter(customer__in=[keep_id, other_id]).order_by("pk").values_list("pk"))
    held = hold(keep_id, other_id)
    keep, other = held.get(keep_id), held.get(other_id)
    if not keep or not other or any(c.joined_into_id or c.erased_at for c in (keep, other)):
        raise Problem(404, "not_found", "One of the two records is not there any more.")
    for what in (What.POINTS, What.CREDIT):
        there = getattr(other, what.value)
        write(other, what, Why.JOINED, -there, by=request.user)
        write(keep, what, Why.JOINED, there, by=request.user)

    # The website account moves too, with the number and address its owner signs in with. Of two accounts the first one stays.
    account = {f: getattr(other, f) for f in ("password", "phone", "email", "agreed_at")} if other.password and not keep.password else {}
    filled = {f: getattr(keep, f) or getattr(other, f) for f in ("phone", "email", "birthday", "anniversary", "friend_code", "address", "pincode")}
    if account:
        filled |= {f: value for f, value in account.items() if value}
        other.sign_ins.update(customer=keep)
    both = {f: "\n".join(dict.fromkeys(t for t in (getattr(keep, f), getattr(other, f)) if t))[:most] for f, most in (("allergies", 300), ("note", 500))}
    addresses = [*keep.addresses, *(a for a in other.addresses if a not in keep.addresses)][:MOST_ADDRESSES]
    came = next((c for c in (keep, other) if c.brought_by_id and c.brought_by_id not in (keep.id, other.id)), None)

    other.sign_ins.all().delete()
    other.password, other.friend_code, other.is_active, other.joined_into = "", "", False, keep
    other.save(update_fields=["password", "friend_code", "is_active", "joined_into"])
    for field, value in {**filled, **both, "addresses": addresses, "no_adverts": keep.no_adverts or other.no_adverts}.items():
        setattr(keep, field, value)
    keep.brought_by_id, keep.brought_at = (came.brought_by_id if came else None), keep.brought_at or other.brought_at
    try:
        with transaction.atomic():
            keep.save()
    except IntegrityError:
        raise Problem(409, "taken", "A third website account has the same number or address. Join that one first.") from None

    for rows in (other.orders, other.bookings, other.issues, other.gift_cards):
        rows.update(customer=keep)
    Customer.objects.filter(brought_by=other).exclude(pk=keep.pk).update(brought_by=keep)
    Customer.objects.filter(joined_into=other).update(joined_into=keep)
    record(request, "customers_joined", subject=f"Customer {keep.id}", closed=f"Customer {other.id}")
    return keep


# ---------------------------------------------------------------- deleting


def erase(customer):
    """Takes a person out of our records, on every record that was joined with theirs. Issued bills keep what the tax law wants kept."""
    for one in [customer, *Customer.objects.filter(joined_into=customer)]:
        one.orders.update(guest_name="", guest_phone="", note="")
        one.bookings.update(name="Deleted", phone="", email="", note="")
        one.issues.update(name="", contact="")
        Seat.objects.filter(order__customer=one).update(name="")
        one.sign_ins.all().delete()
        one.letters.filter(sent_at=None).delete()
        one.name, one.phone, one.email, one.password, one.friend_code = "Deleted", "", "", "", ""
        one.birthday = one.anniversary = None
        one.allergies, one.note, one.address, one.pincode, one.addresses, one.is_active, one.erased_at = "", "", "", "", [], False, timezone.now()
        one.save()


@transaction.atomic
def delete_customer(request, customer_id):
    customer = known().filter(pk=customer_id).first()
    if not customer:
        raise Problem(404, "not_found", "That was not found.")
    if customer.orders.filter(status="open").exists():
        raise Problem(409, "order_open", "They have an open order. Finish it first.")
    erase(customer)
    record(request, "customer_deleted", subject=f"Customer {customer.id}")
