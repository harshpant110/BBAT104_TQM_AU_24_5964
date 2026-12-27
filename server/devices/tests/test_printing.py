"""Printing: what is printed where, once, what happens when a printer fails, and the bytes that a printer gets."""

import base64
import os
import pty
import socket
import threading
import uuid
from datetime import timedelta

from django.test import Client
from django.utils import timezone
from PIL import Image, ImageFont
from reportlab.pdfbase import pdfmetrics

from devices import dots, printing
from devices.models import Printer, PrintJob
from guests.management.commands.housekeeping import tidy_up
from money.pdf import Slip, joined
from money.tests.base import MoneyTestCase, RaceCase
from people.models import AuditEntry
from restaurant.models import Restaurant
from service.models import Dish, OrderLine, Station, Ticket

GOOD = b"\x12"


class FakePrinter:
    """Listens like a receipt printer, says how it is, and keeps what it gets."""

    def __init__(self, status=GOOD, paper=GOOD, hang_up_after=None):
        self.status, self.paper, self.hang_up_after = status, paper, hang_up_after
        self.got, self.visits = b"", 0
        self.door = socket.create_server(("127.0.0.1", 0))
        self.address = f"127.0.0.1:{self.door.getsockname()[1]}"
        self.thread = threading.Thread(target=self.serve, daemon=True)
        self.thread.start()

    def serve(self):
        while True:
            try:
                visitor, _ = self.door.accept()
            except OSError:
                return
            self.visits += 1
            with visitor:
                while data := visitor.recv(65536):
                    if data in (b"\x10\x04\x02", b"\x10\x04\x04"):
                        if self.status:
                            visitor.sendall(self.status if data[-1] == 2 else self.paper)
                        continue
                    self.got += data
                    if self.hang_up_after and len(self.got) > self.hang_up_after:
                        visitor.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, b"\1\0\0\0\0\0\0\0")
                        break

    def close(self):
        if self.door.fileno() >= 0:
            self.door.shutdown(socket.SHUT_RDWR)  # a door that somebody waits at stays open otherwise
        self.door.close()


def pictures(data):
    """Every picture in what a printer got, as it would come out: the test reads the paper, not our own code."""
    found, at = [], 0
    while (at := data.find(b"\x1dv0\x00", at)) >= 0:
        across, down = int.from_bytes(data[at + 4 : at + 6], "little"), int.from_bytes(data[at + 6 : at + 8], "little")
        rows = data[at + 8 : at + 8 + across * down]
        found.append(Image.frombytes("1", (across * 8, down), rows))
        at += 8 + len(rows)
    whole = Image.new("1", (found[0].width, sum(part.height for part in found)))
    top = 0
    for part in found:
        whole.paste(part, (0, top))
        top += part.height
    return whole


class PrintCase(MoneyTestCase):
    def printer(self, name="Kitchen", **fields):
        fake = FakePrinter()
        self.addCleanup(fake.close)
        fields = {"way": "network", "address": fake.address, **fields}
        found = Printer.objects.create(name=name, **fields)
        found.fake = fake
        return found

    def work(self):
        """What the printing program does each second, until nothing is due."""
        while any([printing.work(printer_id) for printer_id in printing.due()]):
            pass

    def states(self, **which):
        return [(job.printer.name, printing.title(job), job.copy, job.status) for job in PrintJob.objects.filter(**which).select_related("printer")]

    def later(self, **time):
        """As if this much time had passed."""
        for name in ("made_at", "next_try_at", "sent_at"):
            for job in PrintJob.objects.exclude(**{name: None}):
                PrintJob.objects.filter(pk=job.pk).update(**{name: getattr(job, name) - timedelta(**time)})

    def copy(self, ticket_id, key=None):
        return self.ok(self.manager, "post", f"kitchen/tickets/{ticket_id}/print", {"key": key or str(uuid.uuid4())})["printer"]


class TicketTests(PrintCase):
    def test_a_ticket_prints_by_itself_once(self):
        printer = self.printer(for_tickets=True)
        key = str(uuid.uuid4())
        order = self.open()
        body = {"key": key, "items": [{"dish_id": self.dal.id, "quantity": 2}]}
        for _ in range(2):  # the same tap twice
            self.ok(self.waiter, "post", f"orders/{order['id']}/send", body)
        self.assertEqual(self.states(), [("Kitchen", "KOT 1", 0, "waiting")])
        self.work()
        self.work()
        self.assertEqual((self.states(), printer.fake.visits), ([("Kitchen", "KOT 1", 0, "done")], 1))
        self.assertEqual(printer.fake.got.count(dots.CUT), 1)

    def test_a_copy_is_asked_for_and_marked(self):
        self.printer("Bar", for_tickets=True).stations.set([Station.objects.create(name="Bar")])
        self.printer(for_tickets=True)
        Dish.objects.filter(pk=self.dal.pk).update(station=Station.objects.create(name="Tandoor"))
        self.send(self.open(), (self.dal, 1))
        self.work()
        ticket, key = Ticket.objects.get(), str(uuid.uuid4())
        self.copy(ticket.id, key)
        self.copy(ticket.id, key)  # a double tap
        self.assertEqual(self.copy(ticket.id), "Kitchen")
        self.assertEqual([copy for _, _, copy, _ in self.states()], [0, 1, 2])
        said = [printing.paper(job).said[0][1] for job in PrintJob.objects.all()]
        self.assertEqual(said, ["KOT 1", "COPY 1", "COPY 2"])

    def test_each_station_has_its_printer_and_nothing_is_lost(self):
        tandoor, bar = (Station.objects.create(name=name) for name in ("Tandoor", "Bar"))
        Dish.objects.filter(pk=self.dal.pk).update(station=tandoor)
        kitchen, counter, off = self.printer(for_tickets=True), self.printer("Bar", for_tickets=True), self.printer("Off", for_tickets=True, is_on=False)
        self.printer("Till", for_bills=True)
        kitchen.stations.set([tandoor])
        counter.stations.set([bar])
        off.stations.set([bar])
        self.send(self.open(), (self.dal, 1), (self.roti, 1))
        # Dal is cooked at the tandoor. Roti has no station, so both kitchen printers get it.
        self.assertEqual(sorted(name for name, *_ in self.states()), ["Bar", "Kitchen", "Kitchen"])
        setup = self.ok(self.manager, "get", "printers/setup")
        self.assertEqual(setup["forgotten"], [])
        counter.delete()
        self.assertEqual(self.ok(self.manager, "get", "printers/setup")["forgotten"], ["Bar"])

    def test_a_held_ticket_prints_when_it_goes_to_the_kitchen(self):
        self.printer(for_tickets=True)
        order = self.open()
        self.ok(self.waiter, "post", f"orders/{order['id']}/send", {"key": str(uuid.uuid4()), "items": [{"dish_id": self.dal.id, "quantity": 1}], "hold": True})
        self.assertEqual(self.states(), [])
        self.ok(self.waiter, "post", f"tickets/{Ticket.objects.get().id}/release")
        self.assertEqual(len(self.states()), 1)

    def test_cancelled_dishes_come_out_too_when_their_ticket_was_printed(self):
        kitchen, second = self.printer(for_tickets=True), self.printer("Second", for_tickets=True)
        order = self.send(self.open(), (self.dal, 3), (self.roti, 1))
        cancel = lambda line, quantity: self.ok(
            self.manager, "post", f"orders/{order['id']}/cancel-dishes", {"items": [{"line_id": line, "quantity": quantity}], "reason": "Wrong dish"}
        )  # noqa: E731
        dal, roti = OrderLine.objects.order_by("id")
        cancel(roti.id, 1)  # nothing is on paper yet, so the ticket itself comes out without it
        self.assertEqual(len(self.states()), 2)
        self.work()
        kitchen.fake.got = b""
        Printer.objects.filter(pk=second.pk).update(is_on=False)
        cancel(dal.id, 2)
        self.assertEqual(self.states(kind="gone"), [("Kitchen", "The cancelled dishes of KOT 1", 0, "waiting")])
        said = [part[1] for part in printing.paper(PrintJob.objects.get(kind="gone")).said if len(part) > 1]
        self.assertIn("CANCELLED", said)
        self.assertIn("2 × Dal", said)
        self.assertFalse(any("Roti" in text for text in said))
        self.work()
        self.assertEqual(kitchen.fake.got.count(dots.CUT), 1)
        OrderLine.objects.filter(status="new").update(status="served")
        self.ok(self.manager, "post", f"orders/{order['id']}/cancel", {"reason": "They left"})  # eaten: the kitchen has nothing to stop
        self.assertEqual(len(self.states(kind="gone")), 1)

    def test_without_a_kitchen_nothing_prints(self):
        self.printer(for_tickets=True)
        Restaurant.objects.update(no_kitchen=True)
        self.send(self.open(), (self.dal, 1))
        self.assertEqual(self.states(), [])


class FaultTests(PrintCase):
    def test_a_waiter_prints_the_sums_so_far_at_the_counter(self):
        self.printer("Till", for_bills=True)
        order = self.open()
        printer = self.ok(self.waiter, "get", "printers")["printers"][0]
        body = {"printer_id": printer["id"], "key": str(uuid.uuid4())}
        self.no("nothing_ordered", self.waiter, "post", f"orders/{order['id']}/print-so-far", body)
        self.send(order, (self.dal, 1))
        for _ in range(2):  # a double tap prints once
            self.ok(self.waiter, "post", f"orders/{order['id']}/print-so-far", body)
        self.work()
        self.assertEqual([(row[0], row[3]) for row in self.states(kind="so_far")], [("Till", "done")])

    def test_a_printer_that_is_off_never_stops_an_order_and_catches_up(self):
        printer = self.printer(for_tickets=True)
        address, _ = printer.address, printer.fake.close()
        self.send(self.open(), (self.dal, 1))
        self.work()
        printer.refresh_from_db()
        self.assertIn("switched on", printer.fault)
        self.assertEqual(self.states()[0][3], "waiting")
        alerts = [a for a in self.ok(self.chef, "get", "alerts")["alerts"] if a["kind"] == "printer"]
        self.assertEqual(alerts[0]["to"], "/printers")
        self.assertNotIn("printer", [a["kind"] for a in self.ok(self.cashier, "get", "alerts")["alerts"]])  # not a printer of theirs
        self.assertEqual(printing.due(), [])  # it waits a little first
        back = FakePrinter()
        self.addCleanup(back.close)
        Printer.objects.update(address=back.address)
        self.later(minutes=2)
        self.work()
        printer.refresh_from_db()
        self.assertEqual((self.states()[0][3], printer.fault), ("done", ""))
        self.assertNotEqual(address, back.address)

    def test_paper_out_and_an_open_cover_are_told_and_nothing_is_sent(self):
        order = self.open()
        for status, paper, says in ((b"\x32", GOOD, "paper"), (b"\x16", GOOD, "cover"), (GOOD, b"\x72", "paper")):
            with self.subTest(says=says):
                PrintJob.objects.all().delete()
                Printer.objects.all().delete()
                printer = self.printer(for_tickets=True)
                printer.fake.status, printer.fake.paper = status, paper
                self.send(order, (self.dal, 1))
                self.work()
                printer.refresh_from_db()
                self.assertIn(says, printer.fault)
                self.assertEqual((self.states()[0][3], printer.fake.got), ("waiting", b""))

    def test_a_printer_that_says_nothing_about_itself_still_prints(self):
        printer = self.printer(for_tickets=True)
        printer.fake.status = b""
        self.send(self.open(), (self.dal, 1))
        self.work()
        self.assertEqual(self.states()[0][3], "done")

    def test_broken_off_halfway_is_never_sent_again_by_itself(self):
        printer = self.printer(for_tickets=True)
        printer.fake.hang_up_after = 1
        self.send(self.open(), (self.dal, 60))
        job = PrintJob.objects.get()
        real, printing.dots.CUT = dots.CUT, b"\0" * 30_000_000  # more than fits into the buffers between the two
        try:
            self.work()
        finally:
            printing.dots.CUT = real
        self.assertEqual(self.states()[0][3], "unsure")
        self.later(hours=1)
        self.work()
        self.assertEqual(printer.fake.visits, 1)
        self.assertIn("may not have been printed", str(self.ok(self.chef, "get", "alerts")))
        found = self.ok(self.chef, "post", f"print-jobs/{job.id}/settle", {"again": True})
        self.ok(self.chef, "post", f"print-jobs/{job.id}/settle", {"again": True})  # a second tap
        self.assertEqual((found["unsure"], self.states()), ([], [("Kitchen", "KOT 1", 0, "done"), ("Kitchen", "KOT 1", 1, "waiting")]))

    def test_old_paper_does_not_come_out_later(self):
        printer = self.printer(for_tickets=True, for_bills=True, has_drawer=True)
        self.send(self.open(), (self.dal, 1))
        OrderLine.objects.update(status="served")
        self.ok(self.manager, "post", f"printers/{printer.id}/test")
        printing.add_job(printer, "drawer", "drawer 1")
        self.later(minutes=3)
        self.work()
        self.assertEqual(([row[3] for row in self.states()], printer.fake.got), (["dropped"] * 3, b""))

    def test_what_was_handed_out_and_never_heard_of(self):
        printer = self.printer(for_tickets=True)
        self.send(self.open(), (self.dal, 1))
        self.assertTrue(printing.next_job(printer.id))
        self.send(self.open(table=self.t3), (self.dal, 1))
        self.assertIsNone(printing.next_job(printer.id))  # everything in order
        self.assertEqual(printing.forget_lost(), 0)
        self.later(minutes=2)
        self.assertEqual(printing.forget_lost(), 1)
        self.assertEqual([row[3] for row in self.states()], ["unsure", "waiting"])
        self.assertTrue(printing.next_job(printer.id))

    def test_the_list_is_tidied(self):
        printer = self.printer()
        printing.add_job(printer, "test", "old")
        self.later(days=31)
        printing.add_job(printer, "test", "new")
        tidy_up()
        self.assertEqual([job.key for job in PrintJob.objects.all()], ["new"])


class TillTests(PrintCase):
    def paid_here(self, bill, printer):
        return self.ok(self.cashier, "post", f"bills/{bill['id']}/paid-here", {"printer_id": printer.id})

    def ask(self, bill, printer):
        self.ok(self.cashier, "post", f"bills/{bill['id']}/print", {"printer_id": printer.id, "key": str(uuid.uuid4())})

    def test_the_drawer_opens_for_cash_only_and_once(self):
        printer = self.printer("Till", for_bills=True, has_drawer=True)
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 0})
        bill = self.issue(self.draft((self.dal, 2)))
        self.ask(bill, printer)  # for the guest to look at
        self.work()
        self.assertNotIn(dots.KICK, printer.fake.got)
        self.pay(bill, 10000)
        self.paid_here(bill, printer)
        self.pay(bill, 10000, method="cash")
        self.paid_here(bill, printer)
        self.paid_here(bill, printer)
        self.work()
        self.assertEqual(printer.fake.got.count(dots.KICK), 1)
        self.assertEqual([title for _, title, *_ in self.states()], [f"Bill {bill['number']}", "Cash drawer"])

    def test_the_drawer_for_cash_that_goes_another_way_and_by_hand(self):
        printer = self.printer("Till", for_bills=True, has_drawer=True)
        drawer = lambda by_hand=False: self.ok(self.cashier, "post", f"printers/{printer.id}/drawer", {"by_hand": by_hand})["opens"]  # noqa: E731
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 50000})
        self.assertFalse(drawer())
        self.ok(self.cashier, "post", "till/cash", {"key": str(uuid.uuid4()), "is_out": False, "amount": 10000, "reason": "Change"})
        self.assertTrue(drawer() and drawer())
        self.assertEqual(PrintJob.objects.count(), 1)
        bill = self.pay(self.issue(self.draft((self.dal, 1))), method="upi")
        self.ok(self.manager, "post", f"bills/{bill['id']}/refunds", self.refund_body(1000))
        drawer()
        self.assertEqual(PrintJob.objects.count(), 1)  # not for a refund by UPI
        self.assertTrue(drawer(by_hand=True))
        self.assertEqual(PrintJob.objects.count(), 2)
        self.assertEqual(AuditEntry.objects.filter(action="drawer_opened").count(), 1)
        Printer.objects.update(has_drawer=False)
        self.no("no_drawer", self.cashier, "post", f"printers/{printer.id}/drawer", {"by_hand": True})

    def test_the_receipt_by_itself_once_it_is_paid(self):
        printer = self.printer("Till", for_bills=True, receipt_by_itself=True, has_drawer=True)
        self.ok(self.cashier, "post", "till/open", {"opening_cash": 0})
        bill = self.issue(self.draft((self.dal, 2)))
        self.ask(bill, printer)
        self.pay(bill, 10000)
        self.paid_here(bill, printer)
        self.assertEqual(len(self.states()), 1)
        bill = self.pay(bill, 32000, method="cash")
        self.paid_here(bill, printer)
        self.paid_here(bill, printer)
        self.ask(bill, printer)
        # The bill before the payment and the receipt are both a first one. What comes after them is a copy.
        self.assertEqual([copy for _, _, copy, _ in self.states(kind="bill")], [0, 0, 1])

    def test_a_printer_for_the_kitchen_prints_no_bills(self):
        kitchen = self.printer(for_tickets=True)
        bill = self.issue(self.draft())
        self.no("no_printer", self.cashier, "post", f"bills/{bill['id']}/print", {"printer_id": kitchen.id, "key": str(uuid.uuid4())})
        self.no("no_printer", self.cashier, "post", f"bills/{bill['id']}/paid-here", {"printer_id": kitchen.id})


class SetUpTests(PrintCase):
    def body(self, **changes):
        return {"name": "Kitchen", "way": "network", "address": "192.168.1.50", "for_tickets": True, **changes}

    def test_only_printers_inside_the_building(self):
        self.assertEqual(self.ok(self.manager, "post", "printers", self.body())["printers"][0]["address"], "192.168.1.50:9100")
        for address in (
            "8.8.8.8",
            "127.0.0.1",
            "169.254.169.254",
            "0.0.0.0",
            "db",
            "192.168.1.50:5432",
            "192.168.1.50:x",
            "192.168.1.50:²",
            "::1",
            "192.168.1",
            "",
        ):
            with self.subTest(address=address):
                self.assertIn("address", self.no("check_fields", self.manager, "post", "printers", self.body(name="Other", address=address))["fields"])
        for address in ("/dev/sda", "/dev/usb/lp0/../../sda", "/dev/usb/lp12"):
            self.no("check_fields", self.manager, "post", "printers", self.body(name="Other", way="usb", address=address))
        self.assertIn("name", self.no("check_fields", self.manager, "post", "printers", self.body())["fields"])

    def test_whether_a_printer_is_there(self):
        printer = self.printer()
        self.assertTrue(self.ok(self.manager, "get", f"printers/{printer.id}/check")["is_there"])
        printer.fake.close()
        self.assertFalse(self.ok(self.manager, "get", f"printers/{printer.id}/check")["is_there"])
        self.no("not_allowed", self.waiter, "get", f"printers/{printer.id}/check")

    def test_change_test_and_remove(self):
        printer = self.printer()
        found = self.ok(self.manager, "put", f"printers/{printer.id}", self.body(name="Pass", paper=58, address="10.0.0.9:9101"))["printers"][0]
        self.assertEqual((found["name"], found["paper"], found["address"]), ("Pass", 58, "10.0.0.9:9101"))
        self.assertEqual(self.ok(self.manager, "post", f"printers/{printer.id}/test")["jobs"][0]["title"], "Test print")
        self.assertEqual(self.ok(self.manager, "delete", f"printers/{printer.id}")["printers"], [])

    def test_a_sample_and_the_drawer(self):
        printer = self.printer(has_drawer=False, paper=72)  # wide paper with wide edges
        self.no("no_drawer", self.manager, "post", f"printers/{printer.id}/test?what=drawer")
        self.assertEqual(self.ok(self.manager, "post", f"printers/{printer.id}/test?what=sample")["jobs"][0]["title"], "Sample kitchen ticket")
        self.assertIn("Masala dosa", str(printing.sample_ticket(printer).__dict__))
        self.work()
        self.assertEqual(pictures(printer.fake.got).width, 512)
        Printer.objects.update(has_drawer=True)
        self.no("not_allowed", self.waiter, "post", f"printers/{printer.id}/test?what=drawer")
        self.ok(self.manager, "post", f"printers/{printer.id}/test?what=drawer")
        self.assertEqual(AuditEntry.objects.filter(action="drawer_opened").count(), 1)

    def test_nobody_sees_the_secret(self):
        printer = self.printer(way="windows", address="EPSON")
        for client in (self.manager, self.cashier, self.chef):
            self.assertNotIn(printer.code, str(self.ok(client, "get", "printers")))
        self.assertNotIn(printer.code, str(self.ok(self.manager, "get", "printers/setup")))


class OutsideHelpTests(PrintCase):
    """A Windows computer and a phone take the jobs themselves."""

    def helper(self, path, body=None, code=None):
        return Client(enforce_csrf_checks=True).post(
            f"/api/print-helper/{path}", body or {}, content_type="application/json", headers={"X-Printer": code or self.box.code}
        )

    def test_the_program_on_a_windows_computer(self):
        self.box = self.printer("Till", way="windows", address="EPSON TM-T20 'front'", for_tickets=True)
        script = self.manager.get(f"/api/printers/{self.box.id}/program").content.decode("utf-8-sig")
        self.assertIn(f"$Code = '{self.box.code}'", script)
        self.assertIn("$Printer = 'EPSON TM-T20 ''front'''", script)
        self.assertNotIn("{{", script)
        self.assertEqual(self.helper("next").json(), {"job": None})
        self.send(self.open(), (self.dal, 1))
        self.work()  # the server itself leaves it alone
        job = self.helper("next").json()["job"]
        self.assertEqual(job["title"], "KOT 1")
        self.assertEqual(pictures(base64.b64decode(job["data"])).width, 576)
        self.assertEqual(self.helper("next").json(), {"job": None})
        self.helper("done", {"id": job["id"], "outcome": "not_sent", "error": "Windows says: no such printer"})
        self.assertIn("no such printer", self.ok(self.manager, "get", "printers")["printers"][0]["fault"])
        self.later(minutes=1)
        job = self.helper("next").json()["job"]
        self.helper("done", {"id": job["id"], "outcome": "printed"})
        self.assertEqual((self.states()[0][3], self.ok(self.manager, "get", "printers")["printers"][0]["fault"]), ("done", ""))
        self.assertIsNotNone(self.ok(self.manager, "get", "printers")["printers"][0]["seen_at"])

    def test_only_with_the_secret_of_that_printer(self):
        self.box, other = self.printer("Till", way="windows", address="A", for_tickets=True), self.printer("Bar", way="windows", address="B")
        self.send(self.open(), (self.dal, 1))
        job = self.helper("next").json()["job"]
        self.assertEqual(self.helper("next", code="wrong").status_code, 403)
        self.assertEqual(self.helper("done", {"id": job["id"], "outcome": "printed"}, code=other.code).status_code, 404)
        old = self.box.code
        self.ok(self.manager, "post", f"printers/{self.box.id}/new-code")
        self.assertEqual(self.helper("next", code=old).status_code, 403)

    def test_a_phone_with_bluetooth(self):
        printer = self.printer("Garden", way="phone", address="", paper=58, for_tickets=True)
        self.send(self.open(), (self.dal, 1))
        job = self.ok(self.chef, "post", f"printers/{printer.id}/next")["job"]
        self.assertEqual(pictures(base64.b64decode(job["data"])).width, 384)
        self.ok(self.chef, "post", f"print-jobs/{job['id']}/done", {"outcome": "printed"})
        self.assertEqual(self.states()[0][3], "done")
        self.no("not_allowed", self.waiter, "post", f"printers/{printer.id}/next")

    def test_by_usb(self):
        """A terminal stands in for the port: both take bytes in small pieces."""
        ours, theirs = pty.openpty()
        import tty

        tty.setraw(theirs)
        got = []
        reader = threading.Thread(target=lambda: [got.append(os.read(ours, 65536)) for _ in iter(lambda: sum(map(len, got)) < 20000, False)], daemon=True)
        reader.start()
        printing.send_usb(os.ttyname(theirs), b"x" * 20000)
        reader.join(5)
        self.assertEqual(b"".join(got), b"x" * 20000)
        os.close(theirs), os.close(ours)
        with self.assertRaises(printing.NotSent):
            printing.send_usb("/dev/usb/lp9", b"x")


class PaperTests(PrintCase):
    def test_the_dots_are_the_slip(self):
        slip = Slip("Test")
        slip.text("₹ 1,234.50", bold=True, size=20, centre=True)
        slip.rule()
        slip.pair("Left", "Right")
        for paper, width in dots.DOTS.items():
            sheet = dots.picture(slip, paper)
            data = dots.printable(sheet)
            seen = pictures(data)  # there a black dot is a 1
            self.assertEqual(seen.size, (width, sheet.height))
            self.assertEqual(seen.convert("L").tobytes(), sheet.point(lambda grey: 255 - grey).tobytes())
            self.assertTrue(data.startswith(b"\x1b@") and data.endswith(b"\x1dV\x42\x00"))
            left, _, right, _ = seen.getbbox()
            self.assertEqual((left, right), (0, width))  # the line goes from edge to edge

    def test_bold_is_bold(self):
        widths = [pdfmetrics.stringWidth("KOT 12", font, 18) for font in ("Regular", "Bold")]
        self.assertGreater(widths[1], widths[0])
        dark = [dots.picture(slip, 80).histogram()[0] for slip in (self.said("KOT 12", bold=False), self.said("KOT 12", bold=True))]
        self.assertGreater(dark[1], dark[0] * 1.3)

    def said(self, text, **look):
        slip = Slip("Test")
        slip.text(text, size=18, **look)
        return slip

    def test_long_slips_go_in_bands_and_narrow_paper_wraps(self):
        slip = Slip("Test")
        for number in range(40):
            slip.pair(f"{number} × Paneer butter masala with extra butter", "₹1,234.50")
        self.assertGreater(dots.picture(slip, 58).height, dots.picture(slip, 80).height)
        data = dots.printable(dots.picture(slip, 80))
        self.assertGreater(data.count(b"\x1dv0\x00"), 5)

    def test_letters_it_cannot_print_are_reported(self):
        self.printer(for_tickets=True)
        self.send(self.open(), (self.dal, 1))
        OrderLine.objects.update(name="दाल பருப்பு Café")
        self.work()
        self.assertEqual(PrintJob.objects.get().missing, "பரு்")
        self.assertEqual(self.ok(self.manager, "get", "printers/setup")["jobs"][0]["missing"], "பரு்")

    def test_hindi_comes_out_joined(self):
        """In बिना the sign for i stands before the letter it follows in the text, so the drawing differs from the letters one by one."""
        slip = Slip("Hindi")
        slip.text("बिना प्याज")
        self.assertEqual(dots.missing_letters(slip), "")
        apart = ImageFont.truetype(pdfmetrics.getFont("HindiRegular").face.filename, 25, layout_engine=ImageFont.Layout.BASIC)
        whole = ImageFont.truetype(pdfmetrics.getFont("HindiRegular").face.filename, 25)
        self.assertNotEqual(bytes(whole.getmask("बिना")), bytes(apart.getmask("बिना")))
        self.assertEqual(joined("बिना", "HindiRegular", 9)[0], "\u093f")  # and the same on the PDF
        self.assertTrue(slip.pdf().startswith(b"%PDF"))


class PrintRaceTests(RaceCase):
    def test_two_programs_never_print_the_same(self):
        printer = Printer.objects.create(name="Kitchen", way="network", address="127.0.0.1:1", for_tickets=True)
        self.helper.send(self.helper.open(), (MoneyTestCase.dal, 1))
        got, gate = [], threading.Barrier(4)

        def run():
            from django.db import connection

            try:
                gate.wait()
                got.append(printing.next_job(printer.id))
            finally:
                connection.close()

        threads = [threading.Thread(target=run) for _ in range(4)]
        [thread.start() for thread in threads]
        [thread.join() for thread in threads]
        self.assertEqual(sum(job is not None for job in got), 1)
        self.assertLess(PrintJob.objects.get().made_at, timezone.now())
