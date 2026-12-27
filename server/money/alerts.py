"""What needs the attention of a person."""

from datetime import timedelta

from django.utils import timezone
from ninja import Router

from people.access import SignedIn
from people.permissions import Role
from reports.watch import news
from restaurant.words import rupees
from service.bookings import HOLDS, seen_by, unanswered
from service.models import Order, Ticket, TicketTalk
from staffing.times import staff_alerts
from stock.alerts import stock_alerts

from .models import Approval, OnlinePayment, OnlineRefund, Shift

router = Router()


@router.get("/alerts", auth=SignedIn())
def read_alerts(request):
    from office.notes import note_down, unread

    found = alerts_for(request.user)
    note_down(request.user, found)
    return {"alerts": found, "unread": unread(request.user)}


def alerts_for(user):
    """What this person should act on now. Each has a key, so a screen can tell new ones from old."""
    from connections.messages import in_trouble
    from connections.platforms import not_taken
    from devices.printing import printing_alerts
    from office.papers import office_alerts

    found, now = [], timezone.now()
    called = Order.objects.filter(status="open", waiter_called_at__isnull=False).select_related("table")

    def add(key, kind, text, to):
        found.append({"key": key, "kind": kind, "text": text, "to": to})

    if user.can("take_orders"):
        for order in Order.objects.filter(waiter=user, status="open").select_related("table").prefetch_related("lines"):
            ready = [line for line in order.lines.all() if line.status == "ready" and not line.is_meal]
            if ready:
                what = ", ".join(f"{line.quantity} × {line.name}" for line in ready)
                add(f"ready-{max(line.id for line in ready)}-{len(ready)}", "ready", f"{order.place}: {what}", f"/orders/{order.id}")
        for order in called.filter(waiter=user):
            add(f"call-{order.id}-{order.waiter_called_at:%H%M%S}", "call", f"{order.place} asks for you", f"/orders/{order.id}")
    if user.can("manage_orders"):
        for order in called.exclude(waiter=user):
            add(f"call-{order.id}-{order.waiter_called_at:%H%M%S}", "call", f"{order.place} asks for a waiter", f"/orders/{order.id}")
    waiting = Ticket.objects.filter(waits_for="staff", order__status="open").select_related("order__table")
    cooks = not user.can("handle_guest_orders") and not user.can("manage_orders") and user.can("work_kitchen")
    if not cooks and not user.can("handle_guest_orders") and not user.can("manage_orders"):
        waiting = waiting.filter(order__waiter=user) if user.can("take_orders") else waiting.none()
    for ticket in waiting:
        staff = ticket.order.source == "staff"  # a phone at a table that staff opened
        where = ticket.order.place if staff else ticket.order.came_from or f"the {ticket.order.get_source_display().lower()}"
        add(f"guest-{ticket.id}", "guest", f"New order from {where}", "/kitchen" if cooks else f"/orders/{ticket.order_id}" if staff else "/guest-orders")
    if user.can("handle_guest_orders"):
        for row in not_taken():
            add(
                f"not-taken-{row['id']}-{row['at']:%H%M%S}",
                "guest",
                f"Order {row['number']} from {row['platform']} was not taken: {row['why']}",
                "/guest-orders",
            )
    if user.can("edit_restaurant"):
        for address in in_trouble():
            add(f"messages-{address.id}", "unusual", f"{address.name} does not get our messages", "/connections")
    if user.can("manage_bookings") or user.can("take_orders"):
        for b in seen_by(user).filter(status__in=HOLDS, starts_at__range=(now - timedelta(minutes=30), now + timedelta(minutes=30))).select_related("table"):
            add(
                f"booking-{b.id}-{b.starts_at:%d%H%M}",
                "booking",
                f"{b.table or 'No table yet'}: booked for {timezone.localtime(b.starts_at):%I:%M %p}, {b.guests} guests",
                f"/reservations?booking={b.id}" if user.can("manage_bookings") else "/reservations/calendar",
            )
    if user.can("manage_bookings"):
        for b in unanswered().filter(starts_at__gt=now):
            add(
                f"asked-{b.id}",
                "booking",
                f"Booking request for {b.guests} guests on {timezone.localtime(b.starts_at):%d %b, %I:%M %p}",
                f"/reservations?booking={b.id}",
            )
    if user.can("take_payments"):
        for p in OnlinePayment.objects.filter(status="odd", solved_by=None).select_related("order"):
            add(f"odd-{p.id}", "till", f"Online payment for order {p.order.number} needs a look", "/online-payments")
        for refund in OnlineRefund.objects.filter(status="failed", solved_by=None):  # also one that was accepted first
            add(f"refund-{refund.id}", "till", f"The provider refused a refund of {rupees(refund.amount)}", "/online-payments")
    talks = TicketTalk.objects.filter(ticket__order__status="open").select_related("ticket__order__table")
    if user.can("take_orders") or user.can("manage_orders"):
        own = talks if user.can("manage_orders") else talks.filter(ticket__order__waiter=user)
        for t in own.filter(kind="question", answered_at=None):
            add(
                f"question-{t.id}",
                "question",
                f"The kitchen asks about {t.ticket.order.place}, KOT {t.ticket.number}: {t.text}",
                f"/orders/{t.ticket.order_id}",
            )
        for t in own.filter(kind="delay", at__gt=now - timedelta(minutes=15)):
            add(f"delay-{t.id}", "question", f"{t.ticket.order.place} takes longer: {t.text}", f"/orders/{t.ticket.order_id}")
        for t in own.filter(kind="change", by=user, answered_at__gt=now - timedelta(minutes=15)):
            add(f"answer-{t.id}", "question", f"The kitchen says about {t.ticket.order.place}: {t.answer}", f"/orders/{t.ticket.order_id}")
        gone = Ticket.objects.filter(lines__refused=True, lines__cancelled_by__isnull=False, sent_at__gt=now - timedelta(hours=3))
        for t in (gone if user.can("manage_orders") else gone.filter(order__waiter=user)).distinct().select_related("order__table"):
            add(f"refused-{t.id}", "question", f"The kitchen cannot make KOT {t.number}, {t.order.place}", f"/orders/{t.order_id}")
        planned = Ticket.objects.filter(due_at__isnull=False, waits_for="", sent_at__gt=now - timedelta(minutes=15), order__status="open").select_related(
            "order__table"
        )
        for t in planned if user.can("manage_orders") else planned.filter(order__waiter=user):
            add(f"planned-{t.id}", "planned", f"The planned order of {t.order.place} is with the kitchen now", f"/orders/{t.order_id}")
    if user.can("work_kitchen"):
        for t in talks.filter(kind="change", answered_at=None):
            add(f"change-{t.id}", "question", f"KOT {t.ticket.number}, {t.ticket.order.place}: {t.text}", "/kitchen")
        for t in talks.filter(kind="question", answered_at__gt=now - timedelta(minutes=15)):
            add(f"answer-{t.id}", "question", f"KOT {t.ticket.number}, {t.ticket.order.place}: {t.answer}", "/kitchen")
        new = Ticket.objects.filter(lines__status="new").distinct().select_related("order__table")
        for ticket in new:
            add(f"ticket-{ticket.id}", "ticket", f"KOT {ticket.number}, {ticket.order.place}", "/kitchen")
    if user.can("take_payments"):
        for order in Order.objects.filter(status="open", bill_asked_at__isnull=False, is_billed=False).select_related("table"):
            add(f"bill-{order.id}-{order.bill_asked_at:%H%M%S}", "bill", f"{order.place} asks for the bill", f"/billing/{order.id}")
    if user.can("approve_requests"):
        waiting = Approval.objects.filter(status="waiting").exclude(asked_by=user).select_related("asked_by")
        if user.role != Role.OWNER:
            waiting = waiting.filter(needs_owner=False)
        for a in waiting:
            add(f"approval-{a.id}", "approval", f"{a.asked_by}: {a.summary}", "/approvals")
        for s in Shift.objects.filter(status="counted").exclude(cashier=user).select_related("cashier"):
            add(f"count-{s.id}-{s.counts.count()}", "approval", f"{s} is counted", "/tills")
    found += stock_alerts(user) + staff_alerts(user) + printing_alerts(user) + office_alerts(user)
    if user.can("edit_money_rules"):
        for row in news():
            add(row["key"], "unusual", f"{row['kind']}: {row['text']}", "/reports")
    recent = now - timedelta(minutes=15)
    for a in Approval.objects.filter(asked_by=user, status__in=["approved", "rejected"], decided_at__gt=recent):
        said = "Approved" if a.status == "approved" else "Rejected"
        to = f"/bills/{a.bill_id}" if a.bill_id else f"/orders/{a.order_id}" if a.order_id else "/requests"
        add(f"decided-{a.id}", "decided", f"{said}: {a.summary}" + (f" ({a.note})" if a.note else ""), to)
    again = Shift.objects.filter(cashier=user, status="recount").first() if user.can("take_payments") else None
    if again:
        last = again.counts.last()
        add(f"recount-{last.id}", "till", f"Count your till again: {last.review_note}", "/till")
    return found
