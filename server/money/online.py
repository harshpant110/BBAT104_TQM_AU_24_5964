"""Online payments: opening a page at the provider, believing only what the provider reports, and giving money back.

The provider is asked before anything counts. Coming back from its page proves nothing, and a lost message costs nothing,
because we ask again every minute (see the housekeeping command).
"""

import json
import secrets
import uuid
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone

from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant
from restaurant.words import rupees
from restroflow.clock import each
from restroflow.pulse import bump
from restroflow.secret import locked, opened
from service.kitchen import let_through
from service.models import Order, Ticket
from service.orders import end_order

from .models import Bill, OnlinePayment, OnlineRefund, Payment, ProviderKeys
from .providers import PROVIDERS, Refused, Unclear

Status = OnlinePayment.Status
Step = OnlineRefund.Status
PAY_WITHIN = timedelta(minutes=30)
GIVE_UP = timedelta(days=1)  # so long we go on asking about a page that has ended
LOCK = "provider-keys"

# ---------------------------------------------------------------- the keys


def save_keys(name, is_live, keys):
    text = locked(LOCK, json.dumps(keys))
    ProviderKeys.objects.update_or_create(provider=name, is_live=is_live, defaults={"locked": text, "checked_at": None})


def provider_for(name, is_live):
    kind = PROVIDERS.get(name)
    if not kind or not kind.fields:
        return kind and kind({}, False)
    row = ProviderKeys.objects.filter(provider=name, is_live=is_live).first()
    if not row:
        return None
    keys = opened(LOCK, row.locked)
    return kind(json.loads(keys), is_live) if keys else None  # when SECRET_KEY was changed, the Owner has to enter the keys again


def current():
    restaurant = Restaurant.current()
    return provider_for(restaurant.payment_provider, restaurant.payments_are_live)


def is_ready():
    """Whether guests can pay online. Test keys only count on a demo server, otherwise nobody would really have paid."""
    restaurant = Restaurant.current()
    return bool(restaurant.payment_provider and (restaurant.payments_are_live or settings.PRACTICE_PAYMENTS) and current())


SILENT = "The payment provider does not answer. Please try again in a minute."


def asked(action, *values):
    """An answer we cannot read is as good as none: it says neither yes nor no."""
    try:
        return action(*values)
    except (LookupError, TypeError, ValueError, AttributeError, StopIteration) as odd:
        raise Unclear(f"The provider said something we do not understand: {type(odd).__name__}.") from None


def talk(action, *values):
    """Asks the provider something for a person who is waiting at a screen."""
    try:
        return asked(action, *values)
    except Unclear:
        raise Problem(503, "provider_silent", SILENT) from None


# ---------------------------------------------------------------- opening a page


def amount_due(request, order, person=None):
    """What the guest pays now. At a table the bill is issued first, so nothing can be added to it while they pay."""
    from .bills import make_issued, money_on, start_bill, work_out_draft

    bill = order.bills.exclude(status="cancelled").first()
    if order.kind == Order.Kind.TAKEAWAY and not bill:
        return work_out_draft(Bill(order=order, pk=0))[1].total
    if not bill:
        bill = start_bill(order.id, None)
    if bill.status == "draft":
        if bill.cashier_id and (not person or person.id != bill.cashier_id):
            raise Problem(409, "bill_in_work", "The cashier is making your bill. Please wait a moment.")
        bill = make_issued(request, bill, work_out_draft(bill)[1].total, bill.cashier)
    return money_on(bill).due


def start_page(request, order, method, back_to, device=None, person=None):
    """One open page per order. The same wish gives the same page; another method closes the first page before a new one opens."""
    provider = is_ready() and current()
    if not provider:
        raise Problem(409, "no_online_payment", "Paying online is not possible at the moment.")
    if order.online_payments.filter(status=Status.ODD, solved_by=None).exists():
        raise Problem(409, "odd_payment", "We received a payment for this order that needs a look. Please do not pay again. Ask our staff.")
    if order.status != Order.Status.OPEN or order.is_paid:
        raise Problem(409, "already_paid", "There is nothing to pay on this order.")
    amount = amount_due(request, order, person)
    if not amount:
        raise Problem(409, "already_paid", "There is nothing to pay on this order.")
    page = order.online_payments.filter(status=Status.OPEN).first()
    if page:
        if (page.method, page.amount) == (method, amount) and page.ends_at > timezone.now() + timedelta(minutes=2):
            return page
        close_page(page)
        order.refresh_from_db()
        if order.is_paid or page.status == Status.ODD:
            raise Problem(409, "already_paid", "Your payment has just arrived.")
        if page.status == Status.OPEN:
            raise Problem(503, "provider_silent", SILENT)
    restaurant = Restaurant.current()
    key = f"rf-{order.id}-{secrets.token_hex(6)}"
    try:
        made = talk(lambda: provider.open_page(
            key=key, amount=amount, what=f"{restaurant.name}, order {order.number}", method=method, back_to=back_to,
            phone=order.guest_phone or restaurant.phone,
        ))  # fmt: skip
    except Refused as why:
        raise Problem(409, "provider_refused", f"The payment provider did not open a page: {why}") from None
    return OnlinePayment.objects.create(
        key=key, order=order, provider=provider.name, is_live=provider.is_live, method=method, amount=amount, page_ref=made.ref,
        page_url=made.url, ends_at=timezone.now() + timedelta(minutes=provider.minutes), device=device,
    )  # fmt: skip


def close_page(page):
    """Nobody can pay on it any more. If the guest was faster, the payment counts.

    While the provider cannot say what became of it, we wait until the page has ended by itself. Then things go on, and the page stays
    open here, so that we go on asking: money that arrived must never get lost."""
    provider = provider_for(page.provider, page.is_live)
    try:
        if provider:
            asked(provider.close, page.page_ref)
    except (Refused, Unclear):
        settle(page.id)
        page.refresh_from_db()
        if page.status != Status.OPEN:
            return
        now = timezone.now()
        if now < page.ends_at + timedelta(minutes=2):
            raise Problem(503, "provider_silent", SILENT) from None
        if now < page.ends_at + GIVE_UP:
            return
    OnlinePayment.objects.filter(pk=page.pk, status=Status.OPEN).update(status=Status.CLOSED)
    page.refresh_from_db()


# ---------------------------------------------------------------- what the provider reports


def settle(page_id, report=None):
    """Asks the provider what became of a page, and records a payment once. A closed page can still turn out to be paid."""
    page = OnlinePayment.objects.get(pk=page_id)
    if page.status not in (Status.OPEN, Status.CLOSED):
        return page
    if report is None:
        provider = provider_for(page.provider, page.is_live)
        if not provider:
            return page
        try:
            report = asked(provider.look, page.page_ref)
        except (Unclear, Refused):
            OnlinePayment.objects.filter(pk=page.pk).update(asked_at=timezone.now())
            return page
    with transaction.atomic():
        order = Order.objects.select_for_update(of=("self",)).get(pk=page.order_id)
        page = OnlinePayment.objects.select_for_update(of=("self",)).get(pk=page_id)
        if page.status not in (Status.OPEN, Status.CLOSED):
            return page
        page.asked_at = timezone.now()
        if report.state == "closed":
            page.status = Status.CLOSED
        if report.state != "paid":
            page.save()
            return page
        page.paid_ref, page.paid_amount, page.paid_at = report.paid_ref, report.amount, timezone.now()
        try:
            with transaction.atomic():
                take(page, order, report)
        except Problem as problem:
            # The money is there, but it does not fit. Nothing is applied by itself: someone has to look at it.
            page.payment, page.status, page.problem = None, Status.ODD, str(problem)[:300]
            record(None, "online_payment_odd", who="Online", subject=order, reason=page.problem, amount=rupees(report.amount))
        page.save()
    return page


def look_again(order):
    """A guest looks at an order they may have paid: ask now, not only once a minute."""
    page = order.online_payments.filter(status=Status.OPEN, asked_at__lt=timezone.now() - timedelta(seconds=4)).first()
    if page and settle(page.id).status != Status.OPEN:
        bump()
        order.refresh_from_db()


def take(page, order, report):
    """The payment is entered on the bill, and an order that waited for it goes to the kitchen."""
    from .bills import make_issued, mark_paid, money_on, start_bill, work_out_draft
    from .till import open_day

    if (report.currency, report.amount) != ("INR", page.amount):
        raise Problem(409, "odd", f"{report.currency} {report.amount / 100:.2f} arrived instead of INR {page.amount / 100:.2f}.")
    if order.status != Order.Status.OPEN:
        raise Problem(409, "odd", f"The order was already {order.get_status_display().lower()}.")
    bill = start_bill(order.id, None)
    if bill.status == "draft":
        bill = make_issued(None, bill, work_out_draft(bill)[1].total, None)
    due = money_on(bill).due
    if due != page.amount:
        raise Problem(409, "odd", f"{rupees(due)} is due on the bill now, not {rupees(page.amount)}.")
    page.payment = Payment.objects.create(
        key=uuid.uuid4(), bill=bill, method="online", amount=page.amount, reference=page.paid_ref[:60], day=open_day()
    )
    page.status = Status.PAID
    record(None, "online_payment_received", who="Online", subject=bill, amount=rupees(page.amount), method=page.get_method_display())
    mark_paid(order)
    for ticket in order.tickets.filter(waits_for=Ticket.Wait.PAYMENT):
        let_through(ticket)


# ---------------------------------------------------------------- giving money back


def ask_for_refund(bill, person, key, amount, lowers_bill, reason, approval):
    """Writes down what should go back, and asks the provider once that is safe in the database."""
    left = amount
    for number, page in enumerate(OnlinePayment.objects.select_for_update().filter(payment__bill=bill, status=Status.PAID).order_by("id")):
        back = page.refunds.exclude(status=Step.FAILED, refund=None).aggregate(sum=Sum("amount"))["sum"] or 0
        part = min(left, page.amount - back)
        if part <= 0:
            continue
        row = OnlineRefund.objects.create(
            online=page, key=uuid.uuid5(uuid.UUID(str(key)), str(number)) if number else key, amount=part, lowers_bill=lowers_bill,
            reason=reason, by=person, approval=approval,
        )  # fmt: skip
        transaction.on_commit(lambda row=row: send_refund(row.id))
        left -= part
    if left:
        raise Problem(409, "too_much", "That much was not paid online.")


def send_refund(refund_id):
    """Asks the provider. The same key goes along every time, so asking twice never pays twice."""
    row = OnlineRefund.objects.select_related("online").get(pk=refund_id)
    provider = provider_for(row.online.provider, row.online.is_live)
    if row.status == Step.ASKED and provider:
        changes = {"asked_at": timezone.now()}
        try:
            ref, step = asked(provider.refund, row.online.paid_ref, row.amount, str(row.key))
            changes |= {"provider_ref": ref, "status": step, "problem": ""}
        except Refused as why:
            changes |= {"status": Step.FAILED, "problem": str(why)[:300]}
        except Unclear as why:
            changes |= {"problem": f"{why} We ask again."[:300]}
        OnlineRefund.objects.filter(pk=row.pk, status=Step.ASKED).update(**changes)
    count_refund(row.pk)
    return True


@transaction.atomic
def count_refund(refund_id):
    """Once the provider accepted it, the refund counts on the bill."""
    from .bills import write_refund

    peek = OnlineRefund.objects.select_related("online").get(pk=refund_id)
    Order.objects.select_for_update(of=("self",)).get(pk=peek.online.order_id)
    row = OnlineRefund.objects.select_for_update(of=("self",)).get(pk=refund_id)
    if row.refund_id or row.status not in (Step.ACCEPTED, Step.DONE):
        return
    page = row.online
    if not page.payment_id:  # money that never fitted a bill
        page.status = Status.RETURNED
        page.save(update_fields=["status"])
        return
    try:
        with transaction.atomic():
            row.refund = write_refund(
                None, page.payment.bill, row.by, row.key, "online", row.amount, row.lowers_bill, row.reason, row.approval
            )  # fmt: skip
        row.problem = ""
    except Problem as problem:  # the day was closed meanwhile: it is entered as soon as a day is open
        row.problem = str(problem)[:300]
    row.save(update_fields=["refund", "problem"])
    return bool(row.refund_id)


@transaction.atomic
def settle_odd(request, page_id, give_back, note):
    """Staff decide about money that does not fit: back to the guest, or settled in another way."""
    page = get_object_or_404(OnlinePayment.objects.select_for_update(of=("self",)), pk=page_id)
    if page.status != Status.ODD or page.solved_by_id:
        raise Problem(409, "already_decided", "This was already settled.")
    if give_back:
        row = OnlineRefund.objects.create(online=page, key=uuid.uuid4(), amount=page.paid_amount, lowers_bill=False, reason=note, by=request.user)
        transaction.on_commit(lambda: send_refund(row.id))
    page.solved_by, page.solved_note = request.user, note
    page.save(update_fields=["solved_by", "solved_note"])
    record(request, "online_payment_solved", subject=page.order, reason=note, amount=rupees(page.paid_amount), given_back=give_back)
    return page


# ---------------------------------------------------------------- the clock


def keep_up():
    """Every minute: ask about open pages, end orders nobody paid for, and follow refunds. Returns how much changed."""
    now = timezone.now()
    late = Order.objects.filter(status="open", is_paid=False, payable_since__lt=now - PAY_WITHIN, tickets__waits_for=Ticket.Wait.PAYMENT)
    counted = OnlineRefund.objects.filter(status__in=[Step.ACCEPTED, Step.DONE])
    return sum(
        each(rows, work)
        for rows, work in (
            (OnlinePayment.objects.filter(status=Status.OPEN, asked_at__lt=now - timedelta(seconds=45)), ask_again),
            (late.distinct(), end_unpaid),
            (OnlineRefund.objects.filter(status=Step.ASKED, asked_at__lt=now - timedelta(seconds=45)), send_refund),
            (OnlineRefund.objects.filter(status=Step.ACCEPTED, asked_at__lt=now - timedelta(minutes=30)), follow_refund),
            (counted.filter(refund=None).exclude(online__payment=None), count_refund),
        )
    )


def ask_again(page_id):
    page = settle(page_id)
    if page.status == Status.OPEN and page.ends_at < timezone.now():
        try:
            close_page(page)
        except Problem:
            pass  # the provider is silent: again in a minute
    return page.status != Status.OPEN


@transaction.atomic
def end_unpaid(order_id):
    order = Order.objects.select_for_update(of=("self",)).get(pk=order_id)
    page = order.online_payments.filter(status=Status.OPEN).first()
    if page:
        try:
            close_page(page)
        except Problem:
            return False
        order.refresh_from_db()
    # If money may have arrived, the order stays and staff decide.
    if order.is_paid or order.status != Order.Status.OPEN or order.online_payments.filter(status__in=[Status.OPEN, Status.PAID, Status.ODD]).exists():
        return False
    end_order(order, Order.Ended.UNPAID, "Not paid within 30 minutes")
    record(None, "order_cancelled", who="Automatic", subject=order, reason=order.cancel_reason)
    return True


def follow_refund(refund_id):
    """What became of money that was on its way. When it comes back after all, somebody is told, see the alerts."""
    row = OnlineRefund.objects.select_related("online").get(pk=refund_id)
    provider = provider_for(row.online.provider, row.online.is_live)
    try:
        step = asked(provider.look_refund, row.online.paid_ref, row.provider_ref) if provider else Step.ACCEPTED
    except (Unclear, Refused):
        step = Step.ACCEPTED
    problem = "The provider could not give this back. Give it back another way." if step == Step.FAILED else row.problem
    OnlineRefund.objects.filter(pk=row.pk).update(status=step, asked_at=timezone.now(), problem=problem)
    return step != Step.ACCEPTED
