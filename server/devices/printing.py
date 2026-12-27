"""What is to be printed, and getting it there.

Orders and payments only write a line in the list of print jobs. The `printing` program, a Windows computer or a phone takes
the jobs from there. So a printer that is off never holds up an order, and one job is handed out once.
"""

import ipaddress
import logging
import os
import re
import select
import socket
import time
from datetime import timedelta
from functools import reduce
from operator import or_

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from money import pdf
from money.bills import work_out_draft
from money.models import Bill
from people.permissions import Role
from restaurant.models import Restaurant
from service.api import TICKETS, ticket_dict

from . import dots
from .models import Printer, PrintJob

log = logging.getLogger("printing")
Way, Kind, Status = Printer.Way, PrintJob.Kind, PrintJob.Status
BY_SERVER = [Way.NETWORK, Way.USB]
IN_KITCHEN = ["new", "accepted", "cooking"]
# Nobody waits longer than this for the paper. A drawer that opens late would stand open alone.
PATIENCE = {
    Kind.BILL: timedelta(minutes=10),
    Kind.SO_FAR: timedelta(minutes=10),
    Kind.GONE: timedelta(minutes=10),
    Kind.NUMBER: timedelta(minutes=2),
    Kind.TEST: timedelta(minutes=2),
    Kind.SAMPLE: timedelta(minutes=2),
    Kind.DRAWER: timedelta(seconds=30),
}
HANDED_OUT = timedelta(minutes=1)  # no word after this long: nobody knows if it was printed
PORTS = range(9100, 9110)  # where receipt printers listen


class NotSent(Exception):
    """Nothing reached the printer, so it is safe to try again."""


class Unsure(Exception):
    """Some of it may be on paper already."""


# ---------------------------------------------------------------- the list


def add_job(printer, kind, key, **fields):
    """Once for each key, however often it is asked for."""
    return PrintJob.objects.get_or_create(key=key, defaults={"printer": printer, "kind": kind, **fields})[0]


def kitchen_printers(ticket):
    """Where the station of a ticket is. Without a station it goes to every kitchen printer, so nothing is lost."""
    printers = Printer.objects.filter(is_on=True, for_tickets=True)
    if ticket.station_id:
        printers = printers.filter(Q(stations=None) | Q(stations=ticket.station_id))
    return printers.distinct()


def ticket_is_in(ticket):
    """The kitchen got a ticket: it is printed once on each of its printers."""
    PrintJob.objects.bulk_create(
        [PrintJob(printer=p, kind=Kind.TICKET, key=f"ticket {ticket.id} on {p.id}", ticket=ticket) for p in kitchen_printers(ticket)], ignore_conflicts=True
    )


def dishes_are_gone(lines):
    """Dishes on a ticket that was printed already were cancelled: the same printers say so on paper, or somebody cooks them."""
    for ticket_id in dict.fromkeys(line.ticket_id for line in lines):
        gone = [line.id for line in lines if line.ticket_id == ticket_id]
        out = PrintJob.objects.filter(kind=Kind.TICKET, ticket=ticket_id, printer__is_on=True).exclude(status__in=[Status.WAITING, Status.DROPPED])
        for printer in Printer.objects.filter(id__in=out.values("printer")):
            add_job(printer, Kind.GONE, f"gone {gone[0]} on {printer.id}", ticket_id=ticket_id, dishes=gone)


def number_is_in(order):
    """A guest ordered at the kiosk: the number comes out on paper, where a printer stands for that."""
    for printer in Printer.objects.filter(is_on=True, for_kiosk=True):
        add_job(printer, Kind.NUMBER, f"number {order.id} on {printer.id}", order=order)


def another(printer, *, key, by, ticket=None, bill=None):
    """Printed because somebody asked. What was printed before is marked as a copy, with its number."""
    earlier = PrintJob.objects.exclude(status=Status.DROPPED)
    if ticket:
        return add_job(printer, Kind.TICKET, key, ticket=ticket, made_by=by, copy=earlier.filter(ticket=ticket).count())
    # The bill before the payment and the receipt after it are two different papers.
    paid_at = max((payment.at for payment in bill.payments.all()), default=bill.issued_at)
    return add_job(printer, Kind.BILL, key, bill=bill, made_by=by, copy=earlier.filter(bill=bill, kind=Kind.BILL, made_at__gt=paid_at).count())


def is_needed(job):
    if job.kind == Kind.TICKET:  # an old ticket does not come out hours later, when the printer is switched on
        return bool(job.made_by_id and job.made_at > timezone.now() - PATIENCE[Kind.BILL]) or job.ticket.lines.filter(status__in=IN_KITCHEN).exists()
    return job.made_at > timezone.now() - PATIENCE[job.kind]


@transaction.atomic
def next_job(printer_id):
    """Hands out the oldest job that is due, once. The rest wait until its end is known, so everything comes out in order."""
    printer = Printer.objects.select_for_update().filter(pk=printer_id, is_on=True).first()
    if not printer or printer.jobs.filter(status=Status.SENDING).exists():
        return None
    for job in printer.jobs.filter(status=Status.WAITING, next_try_at__lte=timezone.now()).select_related("ticket", "bill", "made_by"):
        job.printer = printer
        if is_needed(job):
            job.status, job.tries, job.sent_at = Status.SENDING, job.tries + 1, timezone.now()
            job.save(update_fields=["status", "tries", "sent_at"])
            return job
        job.status = Status.DROPPED
        job.save(update_fields=["status"])
    return None


def printed(job):
    end(job, Status.DONE, "")


def not_sent(job, why):
    """Tried again later and later, at most a minute apart."""
    job.next_try_at = timezone.now() + timedelta(seconds=min(3 * 2 ** min(job.tries, 5), 60))
    end(job, Status.WAITING, why)


def unsure(job, why):
    end(job, Status.UNSURE, why)


@transaction.atomic
def end(job, status, fault):
    printer = Printer.objects.select_for_update().get(pk=job.printer_id)
    # A second word about the same job changes nothing.
    changed = PrintJob.objects.filter(pk=job.pk, status=Status.SENDING, tries=job.tries).update(
        status=status, next_try_at=job.next_try_at, missing=job.missing[:100]
    )
    if changed and fault != printer.fault:
        printer.fault = fault[:200]
        printer.fault_at = timezone.now() if fault else None
        printer.save(update_fields=["fault", "fault_at"])
    return changed


def forget_lost():
    """Jobs that were handed out and never heard of again."""
    lost = PrintJob.objects.filter(status=Status.SENDING, sent_at__lt=timezone.now() - HANDED_OUT)
    return sum(bool(end(job, Status.UNSURE, "The connection broke while printing.")) for job in lost)


# ---------------------------------------------------------------- what is on the paper


def test_slip(printer):
    slip = pdf.Slip("Test print")
    slip.text(Restaurant.current().name, bold=True, size=14, centre=True)
    slip.text("Test print", bold=True, size=11, centre=True)
    slip.rule()
    slip.pair("Printer", printer.name)
    slip.pair("Paper", "80 mm, wide edges" if printer.paper == 72 else f"{printer.paper} mm")
    slip.pair("Time", pdf.moment(timezone.now()))
    slip.rule()
    slip.pair("Both edges can be read", "₹1,234.50")
    return slip


def sample_ticket(printer):
    """A kitchen ticket as the cooks will see it, of an order that does not exist."""
    station = printer.stations.first()
    dish = {"status": "new", "options": [], "note": "", "seat": None, "meal": "", "allergy": ""}
    ticket = {
        "number": 0, "order_id": 0, "place": "Table 0", "is_priority": False, "sent_at": timezone.now(), "station": station.name if station else "",
        "note": "This is only a sample", "allergy": "Peanuts",
        "lines": [{**dish, "name": "Masala dosa", "quantity": 2, "options": ["Extra chutney"], "note": "Crisp"}, {**dish, "name": "Filter coffee", "quantity": 1, "seat": 2}],
    }  # fmt: skip
    return pdf.kitchen_ticket(ticket)


def paper(job):
    """The slip of a job, or nothing when it only opens the drawer."""
    if job.kind == Kind.TICKET:
        return pdf.kitchen_ticket(ticket_dict(TICKETS.get(pk=job.ticket_id)), job.copy)
    if job.kind == Kind.GONE:
        ticket = ticket_dict(TICKETS.get(pk=job.ticket_id))
        return pdf.cancelled_dishes({**ticket, "lines": [line for line in ticket["lines"] if line["id"] in job.dishes]}, job.made_at)
    if job.kind == Kind.BILL:
        return pdf.invoice(job.bill, hide_customer=bool(job.made_by and job.made_by.role == Role.OWNER), copy=job.copy)
    if job.kind == Kind.NUMBER:
        return pdf.order_number(job.order, work_out_draft(Bill(order=job.order, pk=0))[1].total)
    if job.kind == Kind.SO_FAR:
        return pdf.so_far(job.order)
    if job.kind == Kind.SAMPLE:
        return sample_ticket(job.printer)
    return test_slip(job.printer) if job.kind == Kind.TEST else None


def content(job):
    slip = paper(job)
    if not slip:
        return dots.KICK
    job.missing = dots.missing_letters(slip)
    return dots.printable(dots.picture(slip, job.printer.paper))


# ---------------------------------------------------------------- getting it there


def check_address(way, address):
    """Only printers inside the building: the server must not knock on other doors for anybody."""
    if way == Way.NETWORK:
        host, _, port = address.partition(":")
        try:
            ip = ipaddress.IPv4Address(host)
        except ValueError:
            return "", "Write its address as numbers, such as 192.168.1.50."
        if not ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_unspecified:
            return "", "This is not an address inside your own network."
        if port and (not port.isdecimal() or int(port) not in PORTS):
            return "", "The number after the colon is 9100 for almost every printer, and at most 9109."
        return f"{ip}:{port or 9100}", ""
    if way == Way.USB:
        return (address, "") if re.fullmatch(r"/dev/usb/lp\d", address) else ("", "Write it as /dev/usb/lp0, or with another last number.")
    if way == Way.WINDOWS:
        return (address, "") if address else ("", "Write the name that the printer has in Windows.")
    return "", ""


def trouble(printer):
    """Asks the printer how it is. Many do not answer, and that is no trouble."""
    for question, signs in (
        (b"\x10\x04\x02", {0x04: "The cover is open.", 0x20: "The paper is out.", 0x40: "The printer reports a fault."}),
        (b"\x10\x04\x04", {0x60: "The paper is out."}),
    ):
        printer.sendall(question)
        if not select.select([printer], [], [], 1)[0]:
            return ""
        answer = printer.recv(16)
        if not answer:
            raise OSError("closed")
        if answer[-1] & 0b10010011 != 0b00010010:  # not an answer to this question
            return ""
        for sign, says in signs.items():
            if answer[-1] & sign:
                return says
    return ""


def send_network(address, data):
    host, port = address.split(":")
    try:
        printer = socket.create_connection((host, int(port)), timeout=5)
    except OSError:
        raise NotSent("It does not answer. Is it switched on and on the network?") from None
    with printer:
        try:
            wrong = trouble(printer)
        except OSError:
            raise NotSent("It hung up. Does another computer use it?") from None
        if wrong:
            raise NotSent(wrong)
        printer.settimeout(20)
        try:
            printer.sendall(data)
            printer.shutdown(socket.SHUT_WR)
        except OSError:
            raise Unsure("The connection broke while printing.") from None


def send_usb(path, data):
    try:
        printer = os.open(path, os.O_WRONLY | os.O_NONBLOCK)
    except OSError:
        raise NotSent("It is not there. Is it switched on, and does the server have its USB port?") from None
    left, until = memoryview(data), time.monotonic() + 20
    try:
        while left:
            if not select.select([], [printer], [], max(0, until - time.monotonic()))[1]:
                raise OSError("too slow")
            left = left[os.write(printer, left[:4096]) :]
    except OSError:
        if len(left) == len(data):
            raise NotSent("It takes nothing. Is the cover closed, and is there paper?") from None
        raise Unsure("It stopped while printing.") from None
    finally:
        os.close(printer)


def work(printer_id):
    """Everything that is due on one printer of the server. Returns how many jobs came to an end."""
    count = 0
    while job := next_job(printer_id):
        count += 1
        try:
            (send_network if job.printer.way == Way.NETWORK else send_usb)(job.printer.address, content(job))
            printed(job)
        except NotSent as why:
            not_sent(job, str(why))
            break
        except Unsure as why:
            unsure(job, str(why))
        except Exception:
            log.exception("Print job %s failed", job.pk)
            unsure(job, "This could not be printed. The server's log says why.")
    return count


def due():
    """The printers of the server that have something to do."""
    jobs = PrintJob.objects.filter(status=Status.WAITING, next_try_at__lte=timezone.now(), printer__is_on=True, printer__way__in=BY_SERVER)
    return list(jobs.order_by().values_list("printer_id", flat=True).distinct())


def printing_alerts(user):
    """A printer that does not print, and papers that may be missing, for those who use them."""
    uses = [Q(**{use: True}) for use, permission in (("for_tickets", "work_kitchen"), ("for_bills", "take_payments")) if user.can(permission)]
    printers = Printer.objects.filter(is_on=True)
    if not user.can("manage_devices"):
        printers = printers.filter(reduce(or_, uses)) if uses else printers.none()
    alerts = [
        {"key": f"printer-{p.id}-{p.fault_at:%d%H%M%S}", "kind": "printer", "text": f"Printer {p.name}: {p.fault}", "to": "/printers"}
        for p in printers.exclude(fault="")
    ]
    lost = PrintJob.objects.filter(status=Status.UNSURE, printer__in=printers).select_related("ticket", "bill")
    return alerts + [{"key": f"print-{job.id}", "kind": "printer", "text": f"{title(job)} may not have been printed", "to": "/printers"} for job in lost]


def title(job):
    if job.kind == Kind.TICKET:
        return f"KOT {job.ticket.number}"
    if job.kind == Kind.GONE:
        return f"The cancelled dishes of KOT {job.ticket.number}"
    if job.kind == Kind.NUMBER:
        return f"Number of order {job.order.number}"
    if job.kind == Kind.SO_FAR:
        return f"The bill so far of order {job.order.number}"
    return f"Bill {job.bill.number}" if job.kind == Kind.BILL else job.get_kind_display()
