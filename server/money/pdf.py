"""Invoices, kitchen tickets and till reports as 80 mm slips, the width of a receipt printer."""

import io
from pathlib import Path
from typing import NamedTuple

import segno
from django.conf import settings
from django.http import HttpResponse
from django.utils import timezone
from reportlab.lib.units import mm
from reportlab.lib.utils import simpleSplit
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont, shapeStr
from reportlab.pdfgen.canvas import Canvas

from restaurant.gstin import STATES
from restaurant.models import Restaurant
from restaurant.words import percent, rupees
from service.models import Supply

from . import upi
from .maths import share
from .models import BY_HAND, Bill, Method

# shortcut: Latin and Devanagari letters only (English, Hindi, Marathi), add the Anek font of another script when somebody writes in it
for name, file in (
    ("Regular", "AnekLatin-Regular"),
    ("Bold", "AnekLatin-Bold"),
    ("HindiRegular", "AnekDevanagari-Regular"),
    ("HindiBold", "AnekDevanagari-Bold"),
):
    font = TTFont(name, Path(__file__).parent / "fonts" / f"{file}.ttf")
    font.face.name = file.encode()  # the files of a family carry the same name inside, and reportlab would take the first for all
    pdfmetrics.registerFont(font)


def fitting(text, font):
    """The font that has the letters of this text. That of Hindi has the plain Latin ones too."""
    return f"Hindi{font}" if any("\u0900" <= letter <= "\u097f" for letter in text) else font


def is_joined(font):
    return font.startswith("Hindi")


def joined(text, font, size):
    """Hindi letters change with what stands beside them. The canvas of reportlab does not see to that by itself."""
    return shapeStr(text, font, size) if text and is_joined(font) else text


WIDTH, EDGE = 80 * mm, 5 * mm
ROOM = WIDTH - 2 * EDGE


class Code(NamedTuple):
    """A QR code: its rows of dark and light, and how wide it is."""

    rows: list
    size: float


class Slip:
    """Collects what a slip says. It is drawn as a PDF here, and as dots for a receipt printer in devices/dots.py."""

    def __init__(self, title):
        self.title = title
        self.said = []

    def text(self, text, *, bold=False, size=9, centre=False):
        self.said.append(("text", str(text), "", fitting(str(text), "Bold" if bold else "Regular"), size, centre))

    def pair(self, left, right, *, bold=False, size=9):
        self.said.append(("pair", str(left), str(right), fitting(f"{left}{right}", "Bold" if bold else "Regular"), size, False))

    def rule(self):
        self.said.append(("rule",))

    def code(self, link, size=34):
        """A QR code in the middle, so many millimetres wide."""
        self.said.append(("code", Code([bytes(row) for row in segno.make(link, error="m").matrix], size * mm)))

    def rows(self, room):
        """What fits side by side in so many points: (left, right, font, size, centred), a Code, or None for a line across."""
        for kind, *what in self.said:
            if kind == "rule":
                yield None
            elif kind == "code":
                yield what[0]
            elif kind == "text":
                for line in what[0].split("\n"):
                    for part in simpleSplit(line, what[2], what[3], room):
                        yield (part, "", *what[2:])
            else:
                left, right, font, size, _ = what
                first, *rest = simpleSplit(left, font, size, room - pdfmetrics.stringWidth(right, font, size) - 3 * mm) or [""]
                yield (first, right, font, size, False)
                for part in rest:
                    yield (part, "", font, size, False)

    def pdf(self):
        rows = list(self.rows(ROOM))
        height = sum(3 * mm if row is None else row.size + 2 * mm if isinstance(row, Code) else row[3] * 1.35 for row in rows) + 2 * EDGE
        out = io.BytesIO()
        canvas = Canvas(out, pagesize=(WIDTH, height))
        canvas.setTitle(self.title)
        y = height - EDGE
        for row in rows:
            if row is None:
                y -= 3 * mm
                canvas.setLineWidth(0.5)
                canvas.line(EDGE, y + 1.2 * mm, WIDTH - EDGE, y + 1.2 * mm)
                continue
            if isinstance(row, Code):
                dot = row.size / len(row.rows)
                for down, line in enumerate(row.rows):
                    for along, dark in enumerate(line):
                        if dark:
                            canvas.rect((WIDTH - row.size) / 2 + along * dot, y - (down + 1) * dot, dot * 1.02, dot * 1.02, stroke=0, fill=1)
                y -= row.size + 2 * mm
                continue
            left, right, font, size, centre = row
            y -= size * 1.35
            canvas.setFont(font, size)
            if centre:
                canvas.drawCentredString(WIDTH / 2, y + size * 0.35, joined(left, font, size))
            else:
                canvas.drawString(EDGE, y + size * 0.35, joined(left, font, size))
                canvas.drawRightString(WIDTH - EDGE, y + size * 0.35, joined(right, font, size))
        canvas.save()
        return out.getvalue()


def answer(slip, download=False):
    response = HttpResponse(slip.pdf(), content_type="application/pdf")
    name = "".join(c if c.isalnum() or c == "-" else "-" for c in slip.title)
    response["Content-Disposition"] = f'{"attachment" if download else "inline"}; filename="{name}.pdf"'
    response["Cache-Control"] = "no-store"
    return response


def moment(value):
    return f"{timezone.localtime(value):%d %b %Y, %I:%M %p}"


def heading(slip, seller):
    slip.text(seller["name"], bold=True, size=14, centre=True)
    if seller["legal_name"] and seller["legal_name"] != seller["name"]:
        slip.text(seller["legal_name"], centre=True)
    for part in (seller["address"], seller["phone"] and f"Phone {seller['phone']}", seller["gstin"] and f"GSTIN {seller['gstin']}"):
        if part:
            slip.text(part, centre=True)


def buyer(slip, bill, with_phone=True):
    state = bill.customer_gstin[:2]
    rows = (
        ("Customer", bill.customer_name), ("Legal name", bill.customer_firm), ("Phone", bill.customer_phone if with_phone else ""), ("Customer GSTIN", bill.customer_gstin),
        ("State", f"{STATES[state]} ({state})" if state in STATES else ""),
    )  # fmt: skip
    for label, value in rows:
        if value:
            slip.pair(label, value)


def tax_rows(slip, taxes):
    for rate, taxable, cgst, sgst, igst in taxes:
        note = f" on {rupees(taxable)}" if len(taxes) > 1 else ""
        if igst:
            slip.pair(f"IGST {percent(rate)}{note}", rupees(igst))
        else:
            slip.pair(f"CGST {percent(rate / 2)}{note}", rupees(cgst))
            slip.pair(f"SGST {percent(rate / 2)}{note}", rupees(sgst))


def credited_taxes(refund):
    """The GST of a credit note by rate, in the same proportions as on its bill."""
    taxes = list(refund.bill.taxes.all())
    taxable = share(refund.taxable, [t.taxable for t in taxes])
    tax = share(refund.tax, [t.cgst + t.sgst + t.igst for t in taxes])
    rows = []
    for on_bill, value, gst in zip(taxes, taxable, tax, strict=True):
        half = gst // 2
        rows.append((on_bill.rate, value, *((0, 0, gst) if on_bill.igst else (gst - half, half, 0))))
    return rows


def pay_code(slip, bill):
    """What is still owed, to pay with any UPI app."""
    from .bills import money_on

    due = money_on(bill).due if bill.status == "issued" else 0
    link = upi.link(due, str(bill))
    if link:
        slip.rule()
        slip.text(f"Scan to pay {rupees(due)} by UPI", bold=True, centre=True)
        slip.code(link)
        slip.text(Restaurant.current().upi_address, size=8, centre=True)


def invoice(bill, *, hide_customer=False, copy=0):
    seller = bill.seller
    title = {"regular": "Tax invoice", "composition": "Bill of supply"}.get(seller["gst_status"], "Bill")
    by_app = any(line.supply == Supply.APP for line in bill.lines.all())
    if by_app:
        title = "Bill"  # the invoice for the guest comes from the app
    slip = Slip(f"{title} {bill.number}")
    if seller["gst_status"] == "composition":
        slip.text("Composition taxable person, not eligible to collect tax on supplies", size=8, centre=True)
    heading(slip, seller)
    slip.rule()
    slip.text(f"{title} (cancelled)" if bill.status == "cancelled" else title, bold=True, size=11, centre=True)
    if copy:
        slip.text(f"Copy {copy}", bold=True, centre=True)
    slip.pair("Number", bill.number, bold=True)
    slip.pair("Date", moment(bill.issued_at))
    if bill.paid_offline_at:
        slip.pair("Paid", moment(bill.paid_offline_at))  # without a connection: the bill was made when that was back
    slip.pair("Order", f"{bill.order.number}, {bill.order.place}")
    if bill.issued_by:
        slip.pair("Cashier", bill.issued_by.full_name)
    if not hide_customer:
        buyer(slip, bill)
    slip.rule()
    usual = seller.get("hsn", "996331")
    for line in bill.lines.all():
        slip.pair(f"{line.quantity} × {line.name}", rupees(line.amount))
        extras = ", ".join(option["name"] for option in line.options)
        if extras:
            slip.text(f"   {extras}", size=8)
        about = [line.hsn] if line.hsn and line.hsn != usual else []
        about += [Supply(line.supply).label] if seller["gst_status"] == "regular" and line.supply not in (Supply.TAXABLE, Supply.APP) else []
        if about:
            slip.text(f"   {', '.join(about)}", size=8)
        if line.discount:
            slip.pair("   Discount", rupees(-line.discount), size=8)
    slip.rule()
    slip.pair("Dishes", rupees(bill.items_total))
    if bill.discount:
        slip.pair("Discounts", rupees(-bill.discount))
    taxes = list(bill.taxes.all())
    if taxes:
        slip.pair("Taxable value, without GST" if bill.gst_inside else "Taxable value", rupees(bill.taxable))
    tax_rows(slip, [(t.rate, t.taxable, t.cgst, t.sgst, t.igst) for t in taxes])
    if bill.service_charge:
        slip.pair("Service charge", rupees(bill.service_charge))
    if bill.rounding:
        slip.pair("Rounding", rupees(bill.rounding))
    slip.pair("Total", rupees(bill.total), bold=True, size=13)
    slip.rule()
    for payment in bill.payments.all():
        slip.pair(f"Paid by {Method(payment.method).label}", rupees(payment.amount))
        if payment.tip:
            slip.pair("   Tip, thank you", rupees(payment.tip), size=8)
        if payment.tendered:
            slip.pair("   Cash given", rupees(payment.tendered), size=8)
            slip.pair("   Change", rupees(payment.tendered - payment.amount - payment.tip), size=8)
    for refund in bill.refunds.all():
        slip.pair(f"Given back{', credit note ' + refund.credit_note if refund.credit_note else ''}", rupees(-refund.amount))
    if by_app:
        slip.text(f"Sold through {bill.order.came_from}, which pays the GST on restaurant service under section 9(5) and gives the guest the invoice.", size=8)
    if taxes:
        if seller.get("state"):
            slip.text(f"Place of supply: {seller['state']}", size=8)
        slip.text(f"{'SAC 996331, restaurant service' if usual == '996331' else f'HSN/SAC {usual}'}. Reverse charge: no.", size=8)
    pay_code(slip, bill)
    if seller["footer"]:
        slip.text(seller["footer"], centre=True)
    return slip


def so_far(order):
    """For the guests to look at while the order is still open: what they had and what it comes to now. No number, no tax invoice."""
    from .bills import work_out_draft

    restaurant, bill = Restaurant.current(), order.bills.filter(status="draft").first() or Bill(order=order)
    lines, sums, _ = work_out_draft(bill)
    slip = Slip(f"Order {order.number} so far")
    slip.text(restaurant.name, bold=True, size=14, centre=True)
    slip.text("Your bill so far", bold=True, size=11, centre=True)
    slip.text("Not a tax invoice. That comes when you pay.", size=8, centre=True)
    slip.rule()
    slip.pair("Order", f"{order.number}, {order.place}")
    slip.pair("Time", moment(timezone.now()))
    slip.rule()
    for line, item in zip(lines, sums.items, strict=True):
        slip.pair(f"{line.quantity} × {line.name}", rupees(line.amount))
        if line.options:
            slip.text("   " + ", ".join(option["name"] for option in line.options), size=8)
        if item.discount:
            slip.pair("   Discount", rupees(-item.discount), size=8)
    slip.rule()
    slip.pair("Dishes", rupees(sums.items_total))
    if sums.discount:
        slip.pair("Discounts", rupees(-sums.discount))
    if sums.gst_inside:
        slip.pair("Taxable value, without GST", rupees(sums.taxable))
    tax_rows(slip, [(t.rate, t.taxable, t.cgst, t.sgst, t.igst) for t in sums.taxes])
    if sums.service_charge:
        slip.pair("Service charge", rupees(sums.service_charge))
    if sums.rounding:
        slip.pair("Rounding", rupees(sums.rounding))
    slip.pair("Total so far", rupees(sums.total), bold=True, size=13)
    return slip


def credit_note(refund, *, hide_customer=False):
    slip, bill = Slip(f"Credit note {refund.credit_note}"), refund.bill
    heading(slip, bill.seller)
    slip.rule()
    slip.text("Credit note", bold=True, size=11, centre=True)
    slip.pair("Number", refund.credit_note, bold=True)
    slip.pair("Date", moment(refund.at))
    slip.pair("For bill", f"{bill.number}, {timezone.localtime(bill.issued_at):%d %b %Y}")
    if not hide_customer:
        buyer(slip, bill, with_phone=False)
    slip.rule()
    slip.pair("Taxable value" if refund.tax else "Value", rupees(refund.taxable))
    if refund.tax:
        tax_rows(slip, credited_taxes(refund))
    other = refund.amount - refund.taxable - refund.tax
    if other:
        slip.pair("Service charge and rounding" if bill.service_charge else "Rounding", rupees(other))
    slip.pair("Given back", rupees(refund.amount), bold=True, size=13)
    slip.pair("By", Method(refund.method).label)
    slip.text(f"Reason: {refund.reason}")
    return slip


def gift_card(card, code):
    slip, name = Slip(f"Gift card {card.ending}"), Restaurant.current().name
    slip.text(name, bold=True, size=14, centre=True)
    slip.text("Gift card", bold=True, size=11, centre=True)
    slip.rule()
    slip.text(rupees(card.value), bold=True, size=20, centre=True)
    slip.text(code, bold=True, size=14, centre=True)
    slip.rule()
    slip.text("Give this code when you pay. Keep it safe: whoever has it can use it.", centre=True)
    slip.text(f"Made on {moment(card.at)}", size=8, centre=True)
    return slip


def order_link(order_id):
    """In the code on a slip: scanned, it opens the order for whoever works here."""
    return f"{settings.PUBLIC_URL}/staff/orders/{order_id}"


def order_number(order, total):
    """What the kiosk gives a guest: the number to pay with at the counter."""
    slip = Slip(f"Order {order.number}")
    slip.text(Restaurant.current().name, bold=True, size=12, centre=True)
    slip.text(order.place, size=11, centre=True)
    slip.text("Your order number", size=10, centre=True)
    slip.text(order.number, bold=True, size=30, centre=True)
    slip.rule()
    for line in order.lines.filter(part_of=None).exclude(status="cancelled"):
        slip.pair(f"{line.quantity} × {line.name}", rupees(line.amount))
        if line.options:
            slip.text("   " + ", ".join(option["name"] for option in line.options))
    slip.rule()
    slip.pair("To pay, with taxes", rupees(total), bold=True, size=12)
    slip.text("Please pay at the counter. This is not a bill.", bold=True, size=10, centre=True)
    slip.code(order_link(order.id), 22)
    slip.text(moment(order.opened_at), centre=True)
    return slip


def kitchen_ticket(ticket, copy=0):
    """For the kitchen: what, how many, how, and where. No prices."""
    slip = Slip(f"KOT {ticket['number']}")
    if copy:
        slip.text(f"COPY {copy}", bold=True, size=14, centre=True)
    slip.text(f"KOT {ticket['number']}", bold=True, size=18, centre=True)
    slip.text(ticket["place"], bold=True, size=14, centre=True)
    if ticket["is_priority"]:
        slip.text("PRIORITY", bold=True, size=14, centre=True)
    slip.text(moment(ticket["sent_at"]), centre=True)
    if ticket["station"]:
        slip.text(ticket["station"], bold=True, size=11, centre=True)
    if ticket["note"]:
        slip.text(f"Note: {ticket['note']}", bold=True, size=11)
    if ticket["allergy"]:
        slip.text(f"ALLERGY: {ticket['allergy']}", bold=True, size=12)
    slip.rule()
    for line in ticket["lines"]:
        if line["status"] == "cancelled":
            continue
        slip.text(f"{line['quantity']} × {line['name']}", bold=True, size=12)
        if line["options"]:
            slip.text("   " + ", ".join(line["options"]), size=10)
        if line["seat"] or line["meal"]:
            slip.text("   " + ", ".join(filter(None, (line["seat"] and f"Seat {line['seat']}", line["meal"] and f"part of {line['meal']}"))), size=10)
        if line["note"]:
            slip.text(f"   Note: {line['note']}", size=10)
        if line["allergy"] and line["allergy"] != ticket["allergy"]:
            slip.text(f"   ALLERGY: {line['allergy']}", bold=True, size=11)
    slip.code(order_link(ticket["order_id"]), 18)
    return slip


def cancelled_dishes(ticket, at):
    """For the kitchen: what of a printed ticket nobody wants any more."""
    slip = Slip(f"KOT {ticket['number']} cancelled")
    slip.text("CANCELLED", bold=True, size=18, centre=True)
    slip.text(f"KOT {ticket['number']}", bold=True, size=14, centre=True)
    slip.text(ticket["place"], bold=True, size=14, centre=True)
    slip.text(moment(at), centre=True)
    if ticket["station"]:
        slip.text(ticket["station"], bold=True, size=11, centre=True)
    slip.rule()
    for line in ticket["lines"]:
        slip.text(f"{line['quantity']} × {line['name']}", bold=True, size=12)
        if line["options"]:
            slip.text("   " + ", ".join(line["options"]), size=10)
    return slip


def till_report(row, restaurant_name):
    slip = Slip(f"Till {row['cashier']} {row['day']}")
    slip.text(restaurant_name, bold=True, size=14, centre=True)
    slip.text("Till settlement", bold=True, size=11, centre=True)
    slip.pair("Cashier", row["cashier"])
    slip.pair("Opened", moment(row["opened_at"]))
    if row["closed_at"]:
        slip.pair("Closed", moment(row["closed_at"]))
    slip.rule()
    for method in BY_HAND:
        figures = row["by_method"][method.value]
        slip.pair(f"{method.label}, {figures['count']} payment{'' if figures['count'] == 1 else 's'}", rupees(figures["taken"]))
        if figures["tips"]:
            slip.pair("   Tips", rupees(figures["tips"]), size=8)
        if figures["refunded"]:
            slip.pair("   Given back", rupees(-figures["refunded"]), size=8)
    slip.rule()
    slip.pair("Opening cash", rupees(row["opening_cash"]))
    slip.pair("Cash put in", rupees(row["cash_in"]))
    slip.pair("Cash taken out", rupees(-row["cash_out"]))
    slip.pair("Expected cash", rupees(row["expected_cash"]), bold=True)
    for count in row["counts"]:
        slip.rule()
        slip.pair(f"Counted {moment(count['counted_at'])}", rupees(count["counted"]), bold=True)
        slip.pair("Difference", rupees(count["difference"]))
        if count["note"]:
            slip.text(f"Cashier: {count['note']}")
        if count["reviewed_by"]:
            slip.text(f"{'Approved' if count['is_approved'] else 'Rejected'} by {count['reviewed_by']}")
        if count["review_note"]:
            slip.text(f"Note: {count['review_note']}")
    return slip
