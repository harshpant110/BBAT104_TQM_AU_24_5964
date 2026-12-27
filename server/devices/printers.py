"""Setting up printers, asking for a copy, and handing jobs to a Windows computer or a phone that prints them."""

import base64
import os
import socket
from datetime import timedelta
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

from django.conf import settings
from django.db import IntegrityError, transaction
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field

from money.bills import money_on
from money.models import Bill, CashMove, Deposit, Method, Payment, Refund
from people.access import Problem, needs
from people.audit import record
from people.fields import Limited
from regulars.models import GiftCard
from service.api import PRINTS_TICKETS, tickets_of
from service.models import Order, Station, new_code
from service.orders import visible_orders

from .models import Printer, PrintJob
from .printing import add_job, another, check_address, content, kitchen_printers, next_job, not_sent, printed, title, unsure

router = Router()
SETS_UP, USES = needs("manage_devices"), needs("take_payments", "work_kitchen", "manage_devices")
Way, Kind, Status = Printer.Way, PrintJob.Kind, PrintJob.Status
MOST = 30


def seen(printer):
    """A printer behind a Windows computer or a phone has somebody there who asks every few seconds."""
    return printer.seen_at if printer.way in (Way.WINDOWS, Way.PHONE) else None


def printer_dict(p):
    return {
        "id": p.id, "name": p.name, "way": p.way, "for_tickets": p.for_tickets, "for_bills": p.for_bills, "for_kiosk": p.for_kiosk, "has_drawer": p.has_drawer, "is_on": p.is_on,
        "fault": p.fault, "fault_at": p.fault_at, "seen_at": seen(p),
    }  # fmt: skip


def job_dict(job):
    return {
        "id": job.id, "printer": job.printer.name, "title": title(job), "copy": job.copy, "status": job.status, "at": job.made_at, "by": str(job.made_by or ""),
        "missing": job.missing, "can_repeat": job.kind in CAN_REPEAT,
    }  # fmt: skip


CAN_REPEAT = (Kind.TICKET, Kind.BILL)
JOBS = PrintJob.objects.select_related("printer", "ticket", "bill", "made_by")


@router.get("/printers", auth=needs("take_payments", "work_kitchen", "manage_devices", "take_orders"))
def list_printers(request):
    return {
        "printers": [printer_dict(p) for p in Printer.objects.all()],
        "unsure": [job_dict(job) for job in JOBS.filter(status=Status.UNSURE)],
    }


@router.get("/printers/setup", auth=SETS_UP)
def read_setup(request):
    printers = list(Printer.objects.prefetch_related("stations"))
    stations = Station.objects.filter(is_active=True)
    kitchen = [p for p in printers if p.is_on and p.for_tickets]
    covered = {s.id for p in kitchen for s in p.stations.all()}
    everywhere = any(not p.stations.all() for p in kitchen)
    return {
        "printers": [
            {
                **printer_dict(p),
                "address": p.address,
                "paper": p.paper,
                "station_ids": [s.id for s in p.stations.all()],
                "receipt_by_itself": p.receipt_by_itself,
            }
            for p in printers
        ],
        "stations": [{"id": s.id, "name": s.name} for s in stations],
        # With paper tickets, somebody should notice that the bar gets none.
        "forgotten": [s.name for s in stations if s.id not in covered] if kitchen and not everywhere else [],
        "jobs": [job_dict(job) for job in JOBS.order_by("-id")[:30]],
    }


class PrinterIn(Schema):
    name: Limited(60, 2)
    way: Literal["network", "usb", "windows", "phone"]
    address: Limited(120) = ""
    paper: Literal[58, 72, 80] = 80
    for_tickets: bool = False
    station_ids: list[int] = Field(default=[], max_length=50)
    for_bills: bool = False
    for_kiosk: bool = False
    receipt_by_itself: bool = False
    has_drawer: bool = False
    is_on: bool = True


def keep(request, printer, data):
    address, wrong = check_address(data.way, data.address)
    if wrong:
        raise Problem(422, "check_fields", "Check the marked fields.", {"address": wrong})
    for name, value in data.dict(exclude={"station_ids", "address"}).items():
        setattr(printer, name, value)
    printer.address, printer.fault, printer.fault_at = address, "", None
    try:
        with transaction.atomic():
            printer.save()
    except IntegrityError:
        raise Problem(422, "check_fields", "Check the marked fields.", {"name": "Another printer has this name."}) from None
    printer.stations.set(Station.objects.filter(id__in=data.station_ids))
    record(request, "printers_changed", subject=printer, way=printer.get_way_display(), is_on=printer.is_on)


@router.post("/printers", auth=SETS_UP)
@transaction.atomic
def add_printer(request, data: PrinterIn):
    if Printer.objects.count() >= MOST:
        raise Problem(409, "enough", f"There are {MOST} printers already. Remove one first.")
    keep(request, Printer(), data)
    return read_setup(request)


@router.put("/printers/{int:printer_id}", auth=SETS_UP)
@transaction.atomic
def change_printer(request, printer_id: int, data: PrinterIn):
    keep(request, get_object_or_404(Printer.objects.select_for_update(), pk=printer_id), data)
    return read_setup(request)


@router.delete("/printers/{int:printer_id}", auth=SETS_UP)
@transaction.atomic
def remove_printer(request, printer_id: int):
    printer = get_object_or_404(Printer.objects.select_for_update(), pk=printer_id)
    record(request, "printers_changed", subject=printer, removed=True)
    printer.delete()
    return read_setup(request)


@router.post("/printers/{int:printer_id}/test", auth=SETS_UP)
def test_print(request, printer_id: int, what: Literal["test", "sample", "drawer"] = "test"):
    """A test print, a kitchen ticket to look at, or the drawer."""
    printer = get_object_or_404(Printer, pk=printer_id, is_on=True)
    if what == "drawer":
        if not printer.has_drawer:
            raise Problem(409, "no_drawer", "No cash drawer hangs on this printer.")
        record(request, "drawer_opened", subject=printer, test=True)
    add_job(printer, Kind(what), f"{what} {printer.id} {timezone.now():%H%M%S %d%m%y}", made_by=request.user)
    return read_setup(request)


@router.get("/printers/{int:printer_id}/check", auth=SETS_UP)
def check_printer(request, printer_id: int):
    """Whether it can be reached right now."""
    printer = get_object_or_404(Printer, pk=printer_id)
    if printer.way == Way.NETWORK:
        host, port = printer.address.split(":")
        try:
            socket.create_connection((host, int(port)), timeout=2).close()
        except OSError:
            return {"is_there": False, "text": "Printer not reachable"}
        return {"is_there": True, "text": f"Printer reachable at {printer.address}"}
    there = os.access(printer.address, os.W_OK) if printer.way == Way.USB else bool(printer.seen_at and printer.seen_at > timezone.now() - timedelta(minutes=1))
    return {"is_there": there, "text": "Printer detected" if there else "No printer detected"}


@router.post("/printers/{int:printer_id}/new-code", auth=SETS_UP)
def give_new_code(request, printer_id: int):
    """The program that is running somewhere stops at once. A new download works."""
    printer = get_object_or_404(Printer, pk=printer_id)
    Printer.objects.filter(pk=printer_id).update(code=new_code(), seen_at=None)
    record(request, "printers_changed", subject=printer, new_program=True)
    return read_setup(request)


@router.get("/printers/{int:printer_id}/program", auth=SETS_UP)
def download_program(request, printer_id: int):
    """The program for the Windows computer, with this printer already written into it."""
    printer = get_object_or_404(Printer, pk=printer_id, way=Way.WINDOWS)
    text = (Path(__file__).parent / "windows-printer.ps1").read_text()
    for mark, value in (("{{address}}", settings.PUBLIC_URL), ("{{code}}", printer.code), ("{{printer}}", printer.address)):
        text = text.replace(mark, value.replace("'", "''"))
    response = HttpResponse(text.encode("utf-8-sig"), content_type="application/octet-stream")  # older Windows needs the mark at the start
    response["Content-Disposition"] = 'attachment; filename="print.ps1"'
    response["Cache-Control"] = "no-store"
    return response


# ---------------------------------------------------------------- asking for paper


class CopyIn(Schema):
    key: UUID


class PrintIn(CopyIn):
    printer_id: int


def printer_for(printer_id, **use):
    printer = Printer.objects.filter(pk=printer_id, is_on=True, **use).first()
    if not printer:
        raise Problem(409, "no_printer", "This printer is switched off. Pick another one under My account.")
    return printer


@router.post("/kitchen/tickets/{int:ticket_id}/print", auth=PRINTS_TICKETS)
def print_ticket(request, ticket_id: int, data: CopyIn):
    """A copy, from the printer that had the first one."""
    ticket = get_object_or_404(tickets_of(request.user).exclude(number=None), pk=ticket_id)
    printer = Printer.objects.filter(is_on=True, for_tickets=True, jobs__ticket=ticket).order_by("jobs__id").first() or kitchen_printers(ticket).first()
    if not printer:
        raise Problem(409, "no_printer", "No printer is set up for this station.")
    job = another(printer, key=str(data.key), by=request.user, ticket=ticket)
    return {"printer": job.printer.name}


@router.post("/bills/{int:bill_id}/print", auth=needs("take_payments"))
def print_bill(request, bill_id: int, data: PrintIn):
    bill = get_object_or_404(Bill.objects.exclude(status="draft"), pk=bill_id)
    job = another(printer_for(data.printer_id, for_bills=True), key=str(data.key), by=request.user, bill=bill)
    return {"printer": job.printer.name}


@router.post("/orders/{int:order_id}/print-so-far", auth=needs("take_payments", "take_orders"))
def print_so_far(request, order_id: int, data: PrintIn):
    """The sums of an open order, for the guests to look at."""
    seen = Order.objects.all() if request.user.can("take_payments") else visible_orders(request.user)
    order = get_object_or_404(seen.filter(status="open", is_billed=False), pk=order_id)
    if not order.lines.exclude(status="cancelled").exists():
        raise Problem(409, "nothing_ordered", "Nothing has been ordered yet.")
    job = add_job(printer_for(data.printer_id, for_bills=True), Kind.SO_FAR, str(data.key), order=order, made_by=request.user)
    return {"printer": job.printer.name}


JUST_NOW = timedelta(minutes=2)


class PaidIn(Schema):
    printer_id: int


@router.post("/bills/{int:bill_id}/paid-here", auth=needs("take_payments"))
def paid_here(request, bill_id: int, data: PaidIn):
    """Right after a payment, from the till: opens the drawer for cash and prints the receipt, each once for that payment."""
    printer = printer_for(data.printer_id, for_bills=True)
    bill = get_object_or_404(Bill, pk=bill_id, status="issued")
    payment = bill.payments.filter(by=request.user, at__gt=timezone.now() - JUST_NOW).last()
    if payment and payment.method == Method.CASH and printer.has_drawer:
        add_job(printer, Kind.DRAWER, f"drawer {payment.id}", bill=bill, made_by=request.user)
    if payment and printer.receipt_by_itself and money_on(bill).due <= 0:
        another(printer, key=f"receipt {payment.id}", by=request.user, bill=bill)
    return {"printing": bool(payment)}


class DrawerIn(Schema):
    by_hand: bool = False


@router.post("/printers/{int:printer_id}/drawer", auth=needs("take_payments"))
def open_drawer(request, printer_id: int, data: DrawerIn):
    """After cash that came or went another way than a payment: once for each time. Or by hand, and then the audit log says so."""
    printer = printer_for(printer_id, for_bills=True)
    if not printer.has_drawer:
        raise Problem(409, "no_drawer", "No cash drawer hangs on this printer.")
    if data.by_hand:
        add_job(printer, Kind.DRAWER, f"drawer {uuid4()}", made_by=request.user)
        record(request, "drawer_opened", subject=printer)
        return {"opens": True}
    mine = {"by": request.user, "at__gt": timezone.now() - JUST_NOW}
    found = [
        Payment.objects.filter(**mine, method=Method.CASH).last(), Refund.objects.filter(**mine, method=Method.CASH).last(), CashMove.objects.filter(**mine).last(),
        Deposit.objects.filter(**mine, method=Method.CASH).last(), GiftCard.objects.filter(**mine, paid_by=Method.CASH).order_by("id").last(),
    ]  # fmt: skip
    cash = max((row for row in found if row), key=lambda row: row.at, default=None)
    if cash:
        add_job(printer, Kind.DRAWER, f"drawer {'' if isinstance(cash, Payment) else type(cash).__name__}{cash.id}", made_by=request.user)
    return {"opens": bool(cash)}


class SettleIn(Schema):
    again: bool


@router.post("/print-jobs/{int:job_id}/settle", auth=USES)
@transaction.atomic
def settle(request, job_id: int, data: SettleIn):
    """Somebody looked at the printer: it came out, or it is needed again, marked as a copy."""
    job = get_object_or_404(PrintJob.objects.select_for_update(of=("self",)).select_related("printer", "ticket", "bill"), pk=job_id)
    if job.status == Status.UNSURE:
        if data.again and job.kind in CAN_REPEAT:
            another(job.printer, key=f"again {job.id}", by=request.user, ticket=job.ticket, bill=job.bill)
        PrintJob.objects.filter(pk=job.id).update(status=Status.DONE)
    return list_printers(request)


# ---------------------------------------------------------------- printers that are not reached by the server


def hand_out(printer):
    now = timezone.now()
    if not printer.seen_at or printer.seen_at < now - timedelta(seconds=10):
        Printer.objects.filter(pk=printer.pk).update(seen_at=now)
    job = next_job(printer.pk)
    if not job:
        return {"job": None}
    try:
        data = content(job)
    except Exception:
        unsure(job, "This could not be printed. The server's log says why.")
        raise
    PrintJob.objects.filter(pk=job.pk).update(missing=job.missing[:100])
    return {"job": {"id": job.id, "title": title(job), "data": base64.b64encode(data).decode()}}


class DoneIn(Schema):
    outcome: Literal["printed", "not_sent", "unsure"]
    error: Limited(200) = ""


def hear(job, data):
    {
        "printed": lambda: printed(job),
        "not_sent": lambda: not_sent(job, data.error or "It does not answer."),
        "unsure": lambda: unsure(job, data.error or "The connection broke while printing."),
    }[data.outcome]()
    return {"heard": True}


@router.post("/printers/{int:printer_id}/next", auth=USES)
def next_for_phone(request, printer_id: int):
    """A phone that holds the Bluetooth connection asks for what is to print."""
    return hand_out(get_object_or_404(Printer, pk=printer_id, way=Way.PHONE, is_on=True))


@router.post("/print-jobs/{int:job_id}/done", auth=USES)
def done_by_phone(request, job_id: int, data: DoneIn):
    return hear(get_object_or_404(PrintJob, pk=job_id, printer__way=Way.PHONE), data)


def by_code(request):
    printer = Printer.objects.filter(code=request.headers.get("X-Printer", ""), way=Way.WINDOWS, is_on=True).first()
    if not printer:
        raise Problem(403, "not_allowed", "This program is not in use any more. Download it again from the page Printers.")
    return printer


@router.post("/print-helper/next", auth=None)
def next_for_windows(request):
    return hand_out(by_code(request))


class HelperDoneIn(DoneIn):
    id: int


@router.post("/print-helper/done", auth=None)
def done_by_windows(request, data: HelperDoneIn):
    return hear(get_object_or_404(PrintJob, pk=data.id, printer=by_code(request)), data)
