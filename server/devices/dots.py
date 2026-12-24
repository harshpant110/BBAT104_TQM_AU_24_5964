"""Slips as dots for a receipt printer (ESC/POS).

Everything is drawn here and sent as a picture. So English, Hindi and the ₹ sign come out on any printer,
and the paper looks the same as the PDF.
"""

from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfbase import pdfmetrics

from money.pdf import Code

DOTS = {58: 384, 72: 512, 80: 576}  # across the paper, at 203 dots per inch. 72: paper of 80 mm in a printer that leaves wide edges
POINT = 203 / 72
START, CUT = b"\x1b@", b"\x1bd\x02\x1dV\x42\x00"
KICK = b"\x1bp\x00\x19\xfa"  # opens the drawer that hangs on the printer
BAND = 240  # rows in one piece: small printers have little memory


def missing_letters(slip):
    """Letters that our fonts do not have, once each. They come out as an empty box."""
    gone = {}
    for kind, *what in slip.said:
        if kind in ("text", "pair"):
            known = pdfmetrics.getFont(what[2]).face.charToGlyph
            gone |= dict.fromkeys(letter for letter in what[0] + what[1] if not letter.isspace() and ord(letter) not in known)
    return "".join(gone)


def picture(slip, paper):
    """The slip in black (0) and white (255)."""
    width = DOTS[paper]
    rows = list(slip.rows(width / POINT))
    tall = [16 if row is None else round(row.size * POINT) + 16 if isinstance(row, Code) else round(row[3] * 1.35 * POINT) for row in rows]
    sheet = Image.new("L", (width, sum(tall) + 8), 255)
    pen, fonts, y = ImageDraw.Draw(sheet), {}, 0
    for row, height in zip(rows, tall, strict=True):
        if row is None:
            pen.rectangle((0, y + 7, width, y + 8), fill=0)
        elif isinstance(row, Code):
            dot = round(row.size * POINT) // len(row.rows)
            left = (width - dot * len(row.rows)) // 2
            for down, line in enumerate(row.rows):
                for along, dark in enumerate(line):
                    if dark:
                        pen.rectangle((left + along * dot, y + 8 + down * dot, left + along * dot + dot - 1, y + 8 + down * dot + dot - 1), fill=0)
        else:
            text, right, name, size, centre = row
            font = fonts.get((name, size))
            if not font:
                font = fonts[name, size] = ImageFont.truetype(pdfmetrics.getFont(name).face.filename, round(size * POINT))
            line = y + round(size * POINT)
            pen.text((width // 2, line) if centre else (0, line), text, fill=0, font=font, anchor="ms" if centre else "ls")
            if right:
                pen.text((width, line), right, fill=0, font=font, anchor="rs")
        y += height
    return sheet.point(lambda grey: 0 if grey < 140 else 255)


def printable(sheet):
    """The picture as the printer reads it: a dot is a 1, the first one at the left in the highest bit."""
    out = [START]
    for top in range(0, sheet.height, BAND):
        band = sheet.crop((0, top, sheet.width, min(top + BAND, sheet.height)))
        across = sheet.width // 8
        out.append(b"\x1dv0\x00" + across.to_bytes(2, "little") + band.height.to_bytes(2, "little"))
        out.append(band.point(lambda grey: 255 - grey).convert("1", dither=Image.Dither.NONE).tobytes())
    return b"".join([*out, CUT])
