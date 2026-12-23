"""How money and percentages are written on pages and invoices."""


def rupees(paise, symbol="₹"):
    """1234550 becomes ₹12,345.50 and 100000000 becomes ₹10,00,000: Indian grouping, paise only when there are any."""
    whole, part = divmod(abs(paise), 100)
    text = str(whole)
    head, tail = text[:-3], text[-3:]
    while head:
        head, tail = head[:-2], f"{head[-2:]},{tail}"
    return ("-" if paise < 0 else "") + symbol + tail + (f".{part:02d}" if part else "")


def percent(value):
    return f"{value:f}".rstrip("0").rstrip(".") + "%" if "." in f"{value:f}" else f"{value}%"
