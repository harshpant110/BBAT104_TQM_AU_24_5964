"""Invoices, kitchen tickets and till reports as 80 mm slips, the width of a receipt printer."""

import io
from pathlib import Path

import segno
from django.http import HttpResponse
from django.utils import timezone
from reportlab.lib.units import mm
from reportlab.lib.utils import simpleSplit
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

from restaurant.models import Restaurant
from restaurant.words import percent, rupees
from service.models import Supply

from . import upi
from .maths import share
from .models import BY_HAND, Method

# shortcut: this font has Latin letters and ₹ only, add an Indic font when dish names are written in other scripts
for name in ("Regular", "Bold"):
    pdfmetrics.registerFont(TTFont(name, Path(__file__).parent / "fonts" / f"AnekLatin-{name}.ttf"))

WIDTH, EDGE = 80 * mm, 5 * mm
ROOM, CODE = WIDTH - 2 * EDGE, 34 * mm


class Slip:
    """Collects lines of text, then draws them on a page exactly as tall as they need."""

    def __init__(self):
        self.rows = []  # (text at the left, text at the right, font, size, centred)

    def text(self, text, *, bold=False, size=9, centre=False):
        font = "Bold" if bold else "Regular"
        for line in str(text).split("\n"):
            self.rows += [(part, "", font, size, centre) for part in simpleSplit(line, font, size, ROOM)]

    def pair(self, left, right, *, bold=False, size=9):
        font = "Bold" if bold else "Regular"
        room = ROOM - pdfmetrics.stringWidth(right, font, size) - 3 * mm
        first, *rest = simpleSplit(str(left), font, size, room) or [""]
        self.rows.append((first, right, font, size, False))
        self.rows += [(part, "", font, size, False) for part in rest]

    def rule(self):
        self.rows.append(None)

    def code(self, link):
        """A QR code, 34 mm wide in the middle."""
        self.rows.append([bytes(row) for row in segno.make(link, error="m").matrix])

    def pdf(self, title):
        height = sum(3 * mm if row is None else CODE + 2 * mm if isinstance(row, list) else row[3] * 1.35 for row in self.rows) + 2 * EDGE
        out = io.BytesIO()
        canvas = Canvas(out, pagesize=(WIDTH, height))
        canvas.setTitle(title)
        y = height - EDGE
        for row in self.rows:
            if row is None:
                y -= 3 * mm
                canvas.setLineWidth(0.5)
                canvas.line(EDGE, y + 1.2 * mm, WIDTH - EDGE, y + 1.2 * mm)
                continue
            if isinstance(row, list):
                dot = CODE / len(row)
                for down, line in enumerate(row):
                    for along, dark in enumerate(line):
                        if dark:
                            canvas.rect((WIDTH - CODE) / 2 + along * dot, y - (down + 1) * dot, dot * 1.02, dot * 1.02, stroke=0, fill=1)
                y -= CODE + 2 * mm
                continue
            left, right, font, size, centre = row
            y -= size * 1.35
            canvas.setFont(font, size)
            if centre:
                canvas.drawCentredString(WIDTH / 2, y + size * 0.35, left)
            else:
                canvas.drawString(EDGE, y + size * 0.35, left)
                canvas.drawRightString(WIDTH - EDGE, y + size * 0.35, right)
        canvas.save()
        return out.getvalue()


def answer(slip, title, download):
    response = HttpResponse(slip.pdf(title), content_type="application/pdf")
    name = "".join(c if c.isalnum() or c == "-" else "-" for c in title)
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


def invoice(bill, *, hide_customer=False, download=False):
    slip, seller = Slip(), bill.seller
    if seller["gst_status"] == "composition":
        slip.text("Composition taxable person, not eligible to collect tax on supplies", size=8, centre=True)
    heading(slip, seller)
    slip.rule()
    title = {"regular": "Tax invoice", "composition": "Bill of supply"}.get(seller["gst_status"], "Bill")
    slip.text(f"{title} (cancelled)" if bill.status == "cancelled" else title, bold=True, size=11, centre=True)
    slip.pair("Number", bill.number, bold=True)
    slip.pair("Date", moment(bill.issued_at))
    slip.pair("Order", f"{bill.order_id}, {bill.order.place}")
    if bill.issued_by:
        slip.pair("Cashier", bill.issued_by.full_name)
    if not hide_customer:
        for label, value in (("Customer", bill.customer_name), ("Phone", bill.customer_phone), ("Customer GSTIN", bill.customer_gstin)):
            if value:
                slip.pair(label, value)
    slip.rule()
    usual = seller.get("hsn", "996331")
    for line in bill.lines.all():
        slip.pair(f"{line.quantity} × {line.name}", rupees(line.amount))
        extras = ", ".join(option["name"] for option in line.options)
        if extras:
            slip.text(f"   {extras}", size=8)
        about = [line.hsn] if line.hsn and line.hsn != usual else []
        about += [Supply(line.supply).label] if seller["gst_status"] == "regular" and line.supply != Supply.TAXABLE else []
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
        slip.pair("Taxable value", rupees(bill.taxable))
    tax_rows(slip, [(t.rate, t.taxable, t.cgst, t.sgst, t.igst) for t in taxes])
    if bill.service_charge:
        slip.pair("Service charge (voluntary)", rupees(bill.service_charge))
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
    if taxes:
        if seller.get("state"):
            slip.text(f"Place of supply: {seller['state']}", size=8)
        slip.text(f"{'SAC 996331, restaurant service' if usual == '996331' else f'HSN/SAC {usual}'}. Reverse charge: no.", size=8)
    pay_code(slip, bill)
    if seller["footer"]:
        slip.text(seller["footer"], centre=True)
    return answer(slip, f"{title} {bill.number}", download)


def credit_note(refund, *, hide_customer=False, download=False):
    slip, bill = Slip(), refund.bill
    heading(slip, bill.seller)
    slip.rule()
    slip.text("Credit note", bold=True, size=11, centre=True)
    slip.pair("Number", refund.credit_note, bold=True)
    slip.pair("Date", moment(refund.at))
    slip.pair("For bill", f"{bill.number}, {timezone.localtime(bill.issued_at):%d %b %Y}")
    if not hide_customer:
        for label, value in (("Customer", bill.customer_name), ("Customer GSTIN", bill.customer_gstin)):
            if value:
                slip.pair(label, value)
    slip.rule()
    slip.pair("Taxable value" if refund.tax else "Value", rupees(refund.taxable))
    if refund.tax:
        tax_rows(slip, credited_taxes(refund))
    other = refund.amount - refund.taxable - refund.tax
    if other:
        slip.pair("Service charge", rupees(other))
    slip.pair("Given back", rupees(refund.amount), bold=True, size=13)
    slip.pair("By", Method(refund.method).label)
    slip.text(f"Reason: {refund.reason}")
    return answer(slip, f"Credit note {refund.credit_note}", download)


def gift_card(card, code, download=False):
    slip, name = Slip(), Restaurant.current().name
    slip.text(name, bold=True, size=14, centre=True)
    slip.text("Gift card", bold=True, size=11, centre=True)
    slip.rule()
    slip.text(rupees(card.value), bold=True, size=20, centre=True)
    slip.text(code, bold=True, size=14, centre=True)
    slip.rule()
    slip.text("Give this code when you pay. Keep it safe: whoever has it can use it.", centre=True)
    slip.text(f"Made on {moment(card.at)}", size=8, centre=True)
    return answer(slip, f"Gift card {card.ending}", download)


def kitchen_ticket(ticket):
    """For the kitchen: what, how many, how, and where. No prices."""
    slip = Slip()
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
    return answer(slip, f"KOT {ticket['number']}", False)


def till_report(row, restaurant_name, download=False):
    slip = Slip()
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
    return answer(slip, f"Till {row['cashier']} {row['day']}", download)
