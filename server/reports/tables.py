"""What a report is made of, and how it becomes a screen, a spreadsheet or a PDF.

A column has a kind, so an amount is written the same way everywhere:
text, number, amount (of stock), money (paise), percent, minutes, day, moment, bill (id and number), any (each cell brings its own kind).
"""

import io
from decimal import Decimal
from typing import NamedTuple

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer, TableStyle

from money import pdf
from people.access import Problem
from restaurant.words import percent, rupees
from stock.units import shown

ON_SCREEN = 5000  # rows of one table; the file has them all
IN_PDF = 3000
RIGHT = ("number", "amount", "money", "percent", "minutes", "any")


class Cell(NamedTuple):
    kind: str
    value: object


class Table(NamedTuple):
    title: str
    head: list  # (name, kind)
    rows: list
    foot: list | None = None
    chart: tuple | None = None  # the columns that make a good bar chart: names, values


class Made(NamedTuple):
    figures: list  # (name, kind, value): the few that matter most
    tables: list
    note: str = ""


def money_or_none(paise):
    return None if paise is None else round(Decimal(paise) / 100, 2)


def for_screen(made):
    def value(kind, one):
        return {"kind": one.kind, "value": one.value} if isinstance(one, Cell) else one

    return {
        "figures": [{"name": name, "kind": kind, "value": one} for name, kind, one in made.figures],
        "tables": [
            {
                "title": t.title, "head": [{"name": name, "kind": kind} for name, kind in t.head], "count": len(t.rows),
                "rows": [[value(kind, one) for (_, kind), one in zip(t.head, row, strict=True)] for row in t.rows[:ON_SCREEN]],
                "foot": t.foot, "chart": t.chart,
            }
            for t in made.tables
        ],
        "note": made.note,
    }  # fmt: skip


# ---------------------------------------------------------------- spreadsheets


def for_sheet(kind, value):
    if isinstance(value, Cell):
        kind, value = value
    if value is None:
        return None
    if kind == "money":
        return money_or_none(value)
    return value["number"] if kind == "bill" else value


def heading(name, kind):
    return f"{name} (₹)" if kind == "money" else f"{name} (%)" if kind == "percent" else f"{name} (minutes)" if kind == "minutes" else name


def sheets(made):
    """{title: rows} for the spreadsheet: numbers stay numbers."""
    found = {}
    if made.figures:
        found["Figures"] = [["What", "Value"], *([heading(name, kind), for_sheet(kind, value)] for name, kind, value in made.figures)]
    for t in made.tables:
        rows = [[for_sheet(kind, one) for (_, kind), one in zip(t.head, row, strict=True)] for row in [*t.rows, *([t.foot] if t.foot else [])]]
        found[t.title] = [[heading(name, kind) for name, kind in t.head], *rows]
    return found


# ---------------------------------------------------------------- PDF


def written(kind, value):
    if isinstance(value, Cell):
        kind, value = value
    if value is None or isinstance(value, str):  # also "Total" under a column of days
        return value or ""
    if kind == "money":
        return rupees(value)
    if kind == "percent":
        return percent(value)
    if kind == "minutes":
        return f"{value:g} min" if isinstance(value, float) else f"{value} min"
    if kind == "amount":
        return shown(value)
    if kind == "day":
        return f"{value:%d %b %Y}"
    if kind == "moment":
        return f"{timezone.localtime(value):%d %b %Y %H:%M}"
    return value["number"] if kind == "bill" else str(value)


def safe(text):
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def paragraph(text, style):
    font = pdf.fitting(text, style.fontName)
    return Paragraph(safe(text), ParagraphStyle(font + style.name, style, fontName=font, shaping=pdf.is_joined(font)))


TITLE = ParagraphStyle("title", fontName="Bold", fontSize=16, leading=20)
QUIET = ParagraphStyle("quiet", fontName="Regular", fontSize=9, leading=12, textColor=colors.HexColor("#555555"))
HEAD = ParagraphStyle("head", fontName="Bold", fontSize=11, leading=14, spaceBefore=10, spaceAfter=4)
CELL = ParagraphStyle("cell", fontName="Regular", fontSize=8, leading=10)


def widths(rows, kinds, room):
    """As wide as the content, and words share what is left when that is too much."""
    wide = [max(pdfmetrics.stringWidth(row[i], pdf.fitting(row[i], "Bold"), 8) for row in rows) + 5 * mm for i in range(len(kinds))]
    words = [i for i, kind in enumerate(kinds) if kind == "text"]
    fixed = sum(wide) - sum(wide[i] for i in words)
    if sum(wide) > room and words:
        left, asked = max(room - fixed, 18 * mm * len(words)), sum(wide[i] for i in words)
        for i in words:
            wide[i] = left * wide[i] / asked
    if sum(wide) > room:
        wide = [w * room / sum(wide) for w in wide]
    return wide


def as_pdf(title, under, restaurant, made):
    if sum(len(t.rows) for t in made.tables) > IN_PDF:
        raise Problem(422, "too_long", f"This is more than {IN_PDF:,} lines, too long for a PDF. Choose fewer days, or take the Excel file.")
    page = landscape(A4) if any(len(t.head) > 7 for t in made.tables) else A4
    out, edge = io.BytesIO(), 14 * mm
    room = page[0] - 2 * edge
    story = [paragraph(title, TITLE), paragraph(under, QUIET), Spacer(1, 4 * mm)]

    def lay(rows, kinds, foot=False):
        wide = widths(rows, kinds, room)
        body = [
            [paragraph(text, CELL) if (i and kind == "text" and pdfmetrics.stringWidth(text, "Regular", 8) > w - 4 * mm) or pdf.fitting(text, "") else text for text, kind, w in zip(row, kinds, wide, strict=True)]
            for i, row in enumerate(rows)
        ]
        style = [
            ("FONT", (0, 0), (-1, -1), "Regular", 8), ("FONT", (0, 0), (-1, 0), "Bold", 8), ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.black), ("LINEBELOW", (0, 1), (-1, -1), 0.25, colors.HexColor("#cccccc")),
            ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ]  # fmt: skip
        style += [("ALIGN", (i, 0), (i, -1), "RIGHT") for i, kind in enumerate(kinds) if kind in RIGHT]
        if foot:
            style.append(("FONT", (0, -1), (-1, -1), "Bold", 8))
        return LongTable(body, colWidths=wide, repeatRows=1, style=TableStyle(style), hAlign="LEFT")

    if made.figures:
        story.append(lay([["", ""], *([name, written(kind, value)] for name, kind, value in made.figures)], ["text", "any"]))
    for t in made.tables:
        kinds = [kind for _, kind in t.head]
        rows = [[written(kind, one) for kind, one in zip(kinds, row, strict=True)] for row in [*t.rows, *([t.foot] if t.foot else [])]]
        story.append(paragraph(t.title, HEAD))
        story.append(lay([[name for name, _ in t.head], *rows], kinds, foot=bool(t.foot)) if rows else Paragraph("Nothing in this period.", QUIET))
    if made.note:
        story += [Spacer(1, 4 * mm), paragraph(made.note, QUIET)]

    def foot(canvas, doc):
        font = pdf.fitting(restaurant.name, "Regular")
        canvas.setFont(font, 8)
        canvas.drawString(edge, 8 * mm, pdf.joined(f"{restaurant.name}, made {timezone.localtime():%d %b %Y %H:%M}", font, 8))
        canvas.drawRightString(page[0] - edge, 8 * mm, f"Page {doc.page}")

    SimpleDocTemplate(out, pagesize=page, leftMargin=edge, rightMargin=edge, topMargin=edge, bottomMargin=16 * mm, title=title).build(story, onFirstPage=foot, onLaterPages=foot)
    return out.getvalue()
