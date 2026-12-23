"""How money and percentages are written on pages and invoices."""

from urllib.parse import quote


def rupees(paise, symbol="₹"):
    """1234550 becomes ₹12,345.50 and 100000000 becomes ₹10,00,000: Indian grouping, paise only when there are any."""
    whole, part = divmod(abs(paise), 100)
    text = str(whole)
    head, tail = text[:-3], text[-3:]
    while head:
        head, tail = head[:-2], f"{head[-2:]},{tail}"
    return ("-" if paise < 0 else "") + symbol + tail + (f".{part:02d}" if part else "")


def whatsapp(phone, text):
    """A link that opens WhatsApp with the message written. A person reads it and presses send."""
    digits = "".join(c for c in phone if c.isdigit()).lstrip("0")
    return f"https://wa.me/{'91' if len(digits) == 10 else ''}{digits}?text={quote(text)}"


def percent(value):
    return f"{value:f}".rstrip("0").rstrip(".") + "%" if "." in f"{value:f}" else f"{value}%"
