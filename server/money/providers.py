"""The companies that take online payments. Each one offers the same few actions, so the rest of the program does not care which it is.

Guests always pay on the provider's own page: no card number ever reaches this server.
"""

import base64
import hashlib
import hmac
import json
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime
from typing import NamedTuple
from urllib.parse import quote, urlencode

from django.conf import settings


class Refused(Exception):
    """The provider answered, and the answer is no."""


class Unclear(Exception):
    """No answer, or none we can rely on. What we asked for may or may not have happened."""


class Page(NamedTuple):
    ref: str
    url: str


class Report(NamedTuple):
    """What the provider says about a payment page."""

    state: str  # open, paid or closed
    paid_ref: str = ""
    amount: int = 0
    currency: str = "INR"


class Provider:
    name = ""
    label = ""
    fields = {}  # the keys the Owner fills in: {field: label}
    hints = {}  # where to find them: {field: sentence}
    how = "Hosted Payment Link"
    limits = ()  # what the Owner should know about it
    docs = ""
    minutes = 20  # how long a page stays open

    def __init__(self, keys, is_live):
        self.keys, self.is_live = keys, is_live

    def ask(self, method, url, body=None, headers=None, form=False):
        data = None if body is None else (urlencode(body) if form else json.dumps(body)).encode()
        request = urllib.request.Request(url, data=data, method=method, headers={
            "Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded" if form else "application/json",
            "User-Agent": "RestroFlow", **self.headers(), **(headers or {}),
        })  # fmt: skip
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            text = error.read()
            # 409 and 429 mean "busy with this very request" or "too fast": ask again later.
            if error.code >= 500 or error.code in (408, 409, 429):
                raise Unclear(f"The provider answered {error.code}.") from None
            raise Refused(self.reason(text) or f"The provider answered {error.code}.") from None
        except (OSError, ValueError) as error:
            raise Unclear(f"The provider did not answer: {type(error).__name__}.") from None

    @staticmethod
    def reason(text):
        try:
            found = json.loads(text)
        except ValueError:
            return ""
        inner = found.get("error")
        return str((inner.get("description") or inner.get("message") if isinstance(inner, dict) else found.get("message")) or "")[:250]


def basic(user, password):
    return {"Authorization": "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()}


def signed(secret, message, how=hashlib.sha256):
    return hmac.new(secret.encode(), message, how)


class Razorpay(Provider):
    """https://razorpay.com/docs/api/payments/payment-links and https://razorpay.com/docs/api/refunds"""

    name, label = "razorpay", "Razorpay"
    fields = {"key_id": "Key ID", "key_secret": "Key secret", "hook_secret": "Webhook secret"}
    hints = {
        "key_id": "Razorpay dashboard, Account & Settings, API keys. Test keys start with rzp_test_, Live keys with rzp_live_.",
        "hook_secret": "The secret you typed when you added the webhook URL below in the Razorpay dashboard. Choose the event payment_link.paid.",
    }
    docs = "https://razorpay.com/docs/payments/payment-links/"
    url = "https://api.razorpay.com/v1"

    def headers(self):
        return basic(self.keys["key_id"], self.keys["key_secret"])

    def check(self):
        prefix = "rzp_live_" if self.is_live else "rzp_test_"
        if not self.keys["key_id"].startswith(prefix):
            raise Refused(f"This key ID does not start with {prefix}, so it is for the other mode.")
        self.ask("GET", f"{self.url}/payment_links?count=1")

    def open_page(self, *, key, amount, what, method, back_to, phone):
        methods = dict.fromkeys(("upi", "card", "netbanking", "wallet", "emi", "paylater"), False)
        found = self.ask("POST", f"{self.url}/payment_links", {
            "amount": amount, "currency": "INR", "accept_partial": False, "reference_id": key, "description": what,
            "expire_by": int(time.time()) + self.minutes * 60, "notify": {"sms": False, "email": False}, "reminder_enable": False,
            "callback_url": back_to, "callback_method": "get", "options": {"checkout": {"method": {**methods, method: True}}},
        })  # fmt: skip
        return Page(found["id"], found["short_url"])

    def look(self, page):
        found = self.ask("GET", f"{self.url}/payment_links/{quote(page)}")
        if found["status"] == "paid":
            paid = found["payments"][0]
            return Report("paid", paid["payment_id"], int(found["amount_paid"]), found["currency"])
        return Report("closed" if found["status"] in ("cancelled", "expired") else "open")

    def close(self, page):
        self.ask("POST", f"{self.url}/payment_links/{quote(page)}/cancel", {})

    def refund(self, paid_ref, amount, key):
        found = self.ask(
            "POST", f"{self.url}/payments/{quote(paid_ref)}/refund", {"amount": amount, "speed": "normal", "receipt": key},
            {"X-Refund-Idempotency": key},
        )  # fmt: skip
        return found["id"], self.step(found["status"])

    def look_refund(self, paid_ref, ref):
        return self.step(self.ask("GET", f"{self.url}/payments/{quote(paid_ref)}/refunds/{quote(ref)}")["status"])

    @staticmethod
    def step(status):
        return {"processed": "done", "failed": "failed"}.get(status, "accepted")

    def page_in_message(self, headers, body):
        if not hmac.compare_digest(signed(self.keys["hook_secret"], body).hexdigest(), headers.get("X-Razorpay-Signature", "")):
            raise Refused("Wrong signature.")
        return json.loads(body).get("payload", {}).get("payment_link", {}).get("entity", {}).get("id", "")


class Cashfree(Provider):
    """https://www.cashfree.com/docs/api-reference/payments/latest/payment-links and .../refunds"""

    name, label = "cashfree", "Cashfree Payments"
    fields = {"key_id": "App ID (client ID)", "key_secret": "Secret key"}
    hints = {
        "key_id": "Cashfree dashboard, Developers, API keys. Use the Test (sandbox) keys in Test mode.",
        "key_secret": "Also used to verify webhook signatures.",
    }
    limits = ("Cashfree requires the payer phone number to create a link.",)
    docs = "https://www.cashfree.com/docs/payments/payment-links"

    @property
    def url(self):
        return "https://api.cashfree.com/pg" if self.is_live else "https://sandbox.cashfree.com/pg"

    def headers(self):
        return {"x-client-id": self.keys["key_id"], "x-client-secret": self.keys["key_secret"], "x-api-version": "2023-08-01"}

    def check(self):
        try:
            self.ask("GET", f"{self.url}/links/restroflow-check")
        except Refused as answer:
            if "authentication" in str(answer).lower():  # "link not found" is what good keys get
                raise

    def open_page(self, *, key, amount, what, method, back_to, phone):
        ends = datetime.fromtimestamp(time.time() + self.minutes * 60, UTC).isoformat(timespec="seconds")
        found = self.ask("POST", f"{self.url}/links", {
            "link_id": key, "link_amount": amount / 100, "link_currency": "INR", "link_purpose": what, "link_expiry_time": ends,
            "customer_details": {"customer_phone": phone[-10:]}, "link_notify": {"send_sms": False, "send_email": False},
            "link_meta": {"return_url": back_to, "payment_methods": "upi" if method == "upi" else "cc,dc"},
        })  # fmt: skip
        return Page(found["link_id"], found["link_url"])

    def look(self, page):
        found = self.ask("GET", f"{self.url}/links/{quote(page)}")
        if found["link_status"] == "PAID":
            orders = self.ask("GET", f"{self.url}/links/{quote(page)}/orders")
            paid = next(order for order in orders if order["order_status"] == "PAID")
            return Report("paid", paid["order_id"], round(found["link_amount_paid"] * 100), found["link_currency"])
        return Report("closed" if found["link_status"] in ("EXPIRED", "CANCELLED") else "open")

    def close(self, page):
        self.ask("POST", f"{self.url}/links/{quote(page)}/cancel", {})

    def refund(self, paid_ref, amount, key):
        found = self.ask(
            "POST", f"{self.url}/orders/{quote(paid_ref)}/refunds", {"refund_amount": amount / 100, "refund_id": key},
            {"x-idempotency-key": key},
        )  # fmt: skip
        return found["refund_id"], self.step(found["refund_status"])

    def look_refund(self, paid_ref, ref):
        return self.step(self.ask("GET", f"{self.url}/orders/{quote(paid_ref)}/refunds/{quote(ref)}")["refund_status"])

    @staticmethod
    def step(status):
        return {"SUCCESS": "done", "CANCELLED": "failed", "FAILED": "failed"}.get(status, "accepted")

    def page_in_message(self, headers, body):
        mine = base64.b64encode(signed(self.keys["key_secret"], headers.get("x-webhook-timestamp", "").encode() + body).digest()).decode()
        if not hmac.compare_digest(mine, headers.get("x-webhook-signature", "")):
            raise Refused("Wrong signature.")
        return json.loads(body).get("data", {}).get("link_id", "")


class Stripe(Provider):
    """https://docs.stripe.com/api/checkout/sessions and https://docs.stripe.com/api/refunds"""

    name, label = "stripe", "Stripe"
    fields = {"key_secret": "Secret key", "hook_secret": "Webhook signing secret"}
    hints = {
        "key_secret": "Stripe dashboard, Developers, API keys.",
        "hook_secret": "Stripe dashboard, Developers, Webhooks, after you added the webhook URL below.",
    }
    how = "Hosted checkout"
    limits = ("New accounts in India are by invitation only.",)
    docs = "https://docs.stripe.com/payments/checkout"
    url = "https://api.stripe.com/v1"
    minutes = 31  # Stripe does not allow less than 30

    def headers(self):
        return {"Authorization": f"Bearer {self.keys['key_secret']}"}

    def check(self):
        if ("_live_" in self.keys["key_secret"]) != self.is_live:
            raise Refused("This secret key is for the other mode.")
        self.ask("GET", f"{self.url}/checkout/sessions?limit=1")

    def open_page(self, *, key, amount, what, method, back_to, phone):
        found = self.ask("POST", f"{self.url}/checkout/sessions", {
            "mode": "payment", "client_reference_id": key, "payment_method_types[0]": method, "success_url": back_to, "cancel_url": back_to,
            "expires_at": int(time.time()) + self.minutes * 60, "line_items[0][quantity]": 1, "line_items[0][price_data][currency]": "inr",
            "line_items[0][price_data][unit_amount]": amount, "line_items[0][price_data][product_data][name]": what,
        }, {"Idempotency-Key": key}, form=True)  # fmt: skip
        return Page(found["id"], found["url"])

    def look(self, page):
        found = self.ask("GET", f"{self.url}/checkout/sessions/{quote(page)}")
        if found["payment_status"] == "paid":
            return Report("paid", found["payment_intent"], found["amount_total"], found["currency"].upper())
        return Report("closed" if found["status"] == "expired" else "open")

    def close(self, page):
        self.ask("POST", f"{self.url}/checkout/sessions/{quote(page)}/expire", {}, form=True)

    def refund(self, paid_ref, amount, key):
        found = self.ask("POST", f"{self.url}/refunds", {"payment_intent": paid_ref, "amount": amount}, {"Idempotency-Key": key}, form=True)
        return found["id"], self.step(found["status"])

    def look_refund(self, paid_ref, ref):
        return self.step(self.ask("GET", f"{self.url}/refunds/{quote(ref)}")["status"])

    @staticmethod
    def step(status):
        return {"succeeded": "done", "failed": "failed", "canceled": "failed"}.get(status, "accepted")

    def page_in_message(self, headers, body):
        parts = [part.split("=", 1) for part in headers.get("Stripe-Signature", "").split(",") if "=" in part]
        at = next((value for name, value in parts if name == "t"), "")
        mine = signed(self.keys["hook_secret"], f"{at}.".encode() + body).hexdigest()
        # While its secret is being replaced, Stripe signs with the old and the new one.
        if not any(name == "v1" and hmac.compare_digest(mine, value) for name, value in parts):
            raise Refused("Wrong signature.")
        return json.loads(body).get("data", {}).get("object", {}).get("id", "")


class Practice(Provider):
    """For a demo server: a pretend payment page of our own. No money moves."""

    name, label = "practice", "Practice (no real money)"

    def check(self):
        pass

    def open_page(self, *, key, amount, what, method, back_to, phone):
        return Page(key, f"{settings.PUBLIC_URL}/pay/{key}")

    def look(self, page):
        return Report("open")  # the pretend page reports its own result, see online.practise

    def close(self, page):
        pass

    def refund(self, paid_ref, amount, key):
        return f"practice-{key}", "done"

    def look_refund(self, paid_ref, ref):
        return "done"

    def page_in_message(self, headers, body):
        raise Refused("There are no messages in practice.")


PROVIDERS = {p.name: p for p in (Razorpay, Cashfree, Stripe, Practice)}
