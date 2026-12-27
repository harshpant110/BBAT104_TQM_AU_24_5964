"""The code guests scan with any UPI app. It fills in the restaurant and the amount, but nobody tells us whether they paid."""

from urllib.parse import quote, urlencode

from restaurant.models import Restaurant
from restaurant.qr import qr_code


def link(amount, what):
    """Without an amount, the guest types it in."""
    r = Restaurant.current()
    if not r.upi_address or amount is not None and amount <= 0:
        return ""
    exact = {"am": f"{amount // 100}.{amount % 100:02d}"} if amount else {}
    values = {"pa": r.upi_address, "pn": r.upi_name or r.name, **exact, "cu": "INR", "tn": what[:50]}
    return f"upi://pay?{urlencode(values, quote_via=quote, safe='@')}"


def code(amount, what):
    """The link and its picture, or nothing when the Owner has set no UPI address."""
    found = link(amount, what)
    return (
        {"link": found, "qr": qr_code(found), "amount": amount, "to": Restaurant.current().upi_address, "name": Restaurant.current().upi_name}
        if found
        else None
    )
