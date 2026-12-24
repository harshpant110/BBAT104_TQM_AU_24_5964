"""Spreadsheets: reading what people fill in, and writing what they download. CSV and Excel (.xlsx)."""

import csv
import io
import zipfile
from datetime import date, datetime

from django.http import HttpResponse
from django.utils import timezone
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

from people.access import Problem

MOST_BYTES, MOST_LINES, MOST_COLUMNS = 2 * 1024 * 1024, 2000, 60
MOST_ROWS = 50_000  # in one file that somebody takes
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def read_sheet(request, columns, most=MOST_LINES):
    """The uploaded file as [(line number, {column: text})]. `columns` maps what the heading may be called to the field."""
    raw = request.read(MOST_BYTES + 1)
    if len(raw) > MOST_BYTES:
        raise Problem(413, "too_big", "This file is over 2 MB. Split it into smaller ones.")
    lines = from_excel(raw, most) if raw[:2] == b"PK" else from_csv(raw)
    lines = [(number, cells) for number, cells in lines if any(cells)]
    if not lines:
        raise Problem(422, "empty_file", "This file is empty.")
    _, head = lines.pop(0)
    names = [columns.get(" ".join(cell.lower().replace("_", " ").replace("*", "").split())) for cell in head]
    if not any(names):
        raise Problem(422, "no_headings", "The first line must hold the headings. Download the empty file to see them.")
    if len(lines) > most:
        raise Problem(422, "too_many_lines", f"This file has more than {most:,} lines. Split it into smaller ones.")
    return [(number, {name: cell for name, cell in zip(names, cells, strict=False) if name}) for number, cells in lines]


def from_csv(raw):
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            text = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise Problem(422, "not_a_sheet", "This file cannot be read. Save it as Excel (.xlsx) or CSV.")
    if "\0" in text:
        raise Problem(422, "not_a_sheet", "This file cannot be read. Save it as Excel (.xlsx) or CSV.")
    first = text.split("\n", 1)[0]
    separator = max(",;\t", key=first.count)
    try:
        return [(i, [cell.strip() for cell in row[:MOST_COLUMNS]]) for i, row in enumerate(csv.reader(io.StringIO(text), delimiter=separator), start=1)]
    except csv.Error:
        raise Problem(422, "not_a_sheet", "This file cannot be read. Save it as Excel (.xlsx) or CSV.") from None


def from_excel(raw, most):
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as parts:
            if sum(part.file_size for part in parts.infolist()) > 40 * MOST_BYTES:
                raise Problem(413, "too_big", "This file is too large to open. Save only this one sheet, or use CSV.")
        sheet = load_workbook(io.BytesIO(raw), read_only=True, keep_links=False).worksheets[0]
        rows = sheet.iter_rows(max_row=most + 10, max_col=MOST_COLUMNS, values_only=True)
        return [(i, [as_text(value) for value in row]) for i, row in enumerate(rows, start=1)]
    except Problem:
        raise
    except Exception:  # a broken file can fail in a hundred ways inside the library
        raise Problem(422, "not_a_sheet", "This file cannot be read. Save it as Excel (.xlsx) or CSV.") from None


def as_text(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, datetime):
        return value.date().isoformat() if not value.time() else value.isoformat(sep=" ", timespec="minutes")
    return str(value).replace("\0", "").strip()


def is_formula(text):
    """Text that a spreadsheet program would run instead of show."""
    return text[:1] in ("=", "+", "-", "@", "\t", "\r") and not text[1:].replace(".", "", 1).isdecimal()


# ---------------------------------------------------------------- downloads


def harmless(value):
    """A name such as "=1+1", typed by anyone, must stay text in the file that someone else opens."""
    return f"'{value}" if isinstance(value, str) and is_formula(value) else value


def cell_value(value):
    if isinstance(value, datetime):
        return timezone.localtime(value).replace(tzinfo=None, microsecond=0)
    return harmless(value)


def every_row(found):
    """The rows for a file, or a clear no. A list that is quietly cut looks whole, and its sums are wrong."""
    if found[: MOST_ROWS + 1].count() > MOST_ROWS:
        raise Problem(422, "too_long", f"This is more than {MOST_ROWS:,} lines. Choose fewer days.")
    return found


def download(name, sheets, kind):
    """`sheets` is {title: rows}, headings first. A CSV file holds only the first one, or all below each other."""
    if kind == "csv":
        out = io.StringIO()
        write = csv.writer(out)
        for i, (title, rows) in enumerate(sheets.items()):
            if len(sheets) > 1:
                write.writerows([[]] * bool(i) + [[title]])
            write.writerows([in_csv(cell_value(value)) for value in row] for row in rows)
        body, content_type = ("\ufeff" + out.getvalue()).encode(), "text/csv; charset=utf-8"
    else:
        book = Workbook()
        book.remove(book.active)
        for title, rows in sheets.items():
            sheet = book.create_sheet(title[:31])
            widths = {}
            for i, row in enumerate(rows):
                sheet.append([cell_value(value) for value in row])
                for j, value in enumerate(row, start=1):
                    widths[j] = max(widths.get(j, 8), min(len(str(value or "")) + 2, 50))
                if not i:
                    for cell in sheet[1]:
                        cell.font = Font(bold=True)
            for j, width in widths.items():
                sheet.column_dimensions[get_column_letter(j)].width = width
            sheet.freeze_panes = "A2"
        out = io.BytesIO()
        book.save(out)
        body, content_type = out.getvalue(), XLSX
    response = HttpResponse(body, content_type=content_type)
    response["Content-Disposition"] = f'attachment; filename="{name}.{kind}"'
    response["Cache-Control"] = "private, no-store"
    return response


def in_csv(value):
    if isinstance(value, datetime):
        return f"{value:%Y-%m-%d %H:%M}"
    return value.isoformat() if isinstance(value, date) else value
