"""Bills, payments and the till. Amounts are whole paise.

Once a bill is issued, the database itself refuses to change it, and it never lets a payment, refund,
cash movement or till count be edited or deleted (see migration 0002). Corrections are new rows.
"""

from django.db import models
from django.db.models import Q

from guests.models import Device
from people.models import Staff
from service.models import Booking, Dish, Order, OrderLine, Supply


def staff(null=False):
    return models.ForeignKey(Staff, null=null, on_delete=models.PROTECT, related_name="+")


class Method(models.TextChoices):
    CASH = "cash", "Cash"
    UPI = "upi", "UPI"
    CARD = "card", "Card"
    BANK = "bank", "Bank transfer"
    WALLET = "wallet", "Wallet"
    OTHER = "other", "Other"
    ONLINE = "online", "Online"
    # Not money: something the guest already has here
    POINTS = "points", "Points"
    GIFT = "gift", "Gift card"
    CREDIT = "credit", "Store credit"
    DEPOSIT = "deposit", "Deposit"


NOT_MONEY = [Method.POINTS, Method.GIFT, Method.CREDIT, Method.DEPOSIT]
BY_HAND = [Method.CASH, Method.UPI, Method.CARD, Method.BANK, Method.WALLET, Method.OTHER]  # what staff take themselves; online payments come from the provider


class Bill(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Being prepared"
        ISSUED = "issued", "Issued"
        CANCELLED = "cancelled", "Cancelled"

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="bills")
    cashier = staff(null=True)  # who is handling it; empty: a guest paid online and nobody had to
    status = models.CharField(max_length=10, choices=Status, default=Status.DRAFT)
    started_at = models.DateTimeField(auto_now_add=True)

    # Filled in while it is a draft
    customer_name = models.CharField(max_length=120, blank=True)
    customer_phone = models.CharField(max_length=20, blank=True)
    customer_gstin = models.CharField(max_length=15, blank=True)
    customer_firm = models.CharField(max_length=120, blank=True)  # the legal name that belongs to this GSTIN
    with_service_charge = models.BooleanField(default=True)  # off when the guest does not want to pay it

    # Written once, when the bill is issued
    number = models.CharField(max_length=16, blank=True)
    day = models.DateField(null=True)
    issued_at = models.DateTimeField(null=True)
    issued_by = staff(null=True)
    seller = models.JSONField(default=dict)  # restaurant name, address, GSTIN and wording as they were that day
    items_total = models.PositiveBigIntegerField(default=0)
    discount = models.PositiveBigIntegerField(default=0)
    gst_inside = models.PositiveBigIntegerField(default=0)  # GST that was in the menu prices already
    taxable = models.PositiveBigIntegerField(default=0)  # the sale: dishes after discounts, before GST
    cgst = models.PositiveBigIntegerField(default=0)
    sgst = models.PositiveBigIntegerField(default=0)
    igst = models.PositiveBigIntegerField(default=0)
    service_charge = models.PositiveBigIntegerField(default=0)
    rounding = models.SmallIntegerField(default=0)
    total = models.PositiveBigIntegerField(default=0)

    cancelled_at = models.DateTimeField(null=True)
    cancelled_by = staff(null=True)
    cancel_reason = models.CharField(max_length=300, blank=True)
    # A guest the restaurant knows pays later. The order can end before the money is there.
    paid_offline_at = models.DateTimeField(null=True)  # a device took the payment without a connection
    on_account_at = models.DateTimeField(null=True)
    on_account_by = staff(null=True)

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["day"]), models.Index(fields=["status", "-id"])]
        constraints = [
            models.UniqueConstraint(fields=["number"], condition=~Q(number=""), name="bill_number_once"),
            models.UniqueConstraint(fields=["order"], condition=~Q(status="cancelled"), name="one_live_bill_per_order"),
            models.CheckConstraint(
                condition=Q(status="draft") | Q(total=models.F("taxable") + models.F("cgst") + models.F("sgst") + models.F("igst")
                          + models.F("service_charge") + models.F("rounding")),
                name="bill_adds_up",
            ),
            models.CheckConstraint(condition=Q(items_total=models.F("discount") + models.F("gst_inside") + models.F("taxable")), name="bill_discount_adds_up"),
        ]  # fmt: skip

    def __str__(self):
        return f"Bill {self.number}" if self.number else f"Bill for order {self.order.number}"

    @property
    def tax(self):
        return self.cgst + self.sgst + self.igst


class BillLine(models.Model):
    bill = models.ForeignKey(Bill, on_delete=models.PROTECT, related_name="lines")
    dish = models.ForeignKey(Dish, null=True, on_delete=models.PROTECT, related_name="+")  # for reports; empty on bills from before 23 Dec 2026
    name = models.CharField(max_length=120)
    options = models.JSONField(default=list)
    quantity = models.PositiveSmallIntegerField()
    unit_price = models.PositiveBigIntegerField()
    amount = models.PositiveBigIntegerField()
    discount = models.PositiveBigIntegerField()  # given on this dish alone
    taxable = models.PositiveBigIntegerField()  # after every discount
    gst_rate = models.DecimalField(max_digits=4, decimal_places=2)
    hsn = models.CharField(max_length=8, blank=True)
    supply = models.CharField(max_length=10, choices=Supply, default=Supply.TAXABLE)

    class Meta:
        ordering = ["id"]


class BillTax(models.Model):
    """GST on a bill, one row per rate."""

    bill = models.ForeignKey(Bill, on_delete=models.PROTECT, related_name="taxes")
    rate = models.DecimalField(max_digits=4, decimal_places=2)
    taxable = models.PositiveBigIntegerField()
    cgst = models.PositiveBigIntegerField()
    sgst = models.PositiveBigIntegerField()
    igst = models.PositiveBigIntegerField()

    class Meta:
        ordering = ["rate"]


class Approval(models.Model):
    """A request that someone else must say yes to."""

    class Kind(models.TextChoices):
        DISCOUNT = "discount", "Discount"
        REFUND = "refund", "Refund"
        CANCEL_DISHES = "cancel_dishes", "Cancel dishes"
        CANCEL_BILL = "cancel_bill", "Cancel a bill"
        CASH_OUT = "cash_out", "Take cash from the till"
        REOPEN_DAY = "reopen_day", "Reopen a closed day"
        REFUND_LIMIT = "refund_limit", "Change the refund limit"
        PRICE_CHANGE = "price_change", "Change prices"
        MOVE_TABLE = "move_table", "Move to another table"
        HAND_OVER = "hand_over", "Give an order to someone else"
        EXPENSE = "expense", "Expense"
        DEPOSIT = "deposit", "Give back a deposit"

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        WITHDRAWN = "withdrawn", "Withdrawn"

    kind = models.CharField(max_length=20, choices=Kind)
    status = models.CharField(max_length=10, choices=Status, default=Status.WAITING)
    order = models.ForeignKey(Order, null=True, on_delete=models.PROTECT, related_name="approvals")
    bill = models.ForeignKey(Bill, null=True, on_delete=models.PROTECT, related_name="approvals")
    summary = models.CharField(max_length=300)  # the request in one sentence
    amount = models.PositiveBigIntegerField(null=True)
    details = models.JSONField(default=dict)  # what to do when it is approved
    reason = models.CharField(max_length=300)
    needs_owner = models.BooleanField(default=False)
    asked_by = staff()
    asked_at = models.DateTimeField(auto_now_add=True)
    decided_by = staff(null=True)
    decided_at = models.DateTimeField(null=True)
    note = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["status", "-id"])]
        constraints = [models.CheckConstraint(condition=~Q(decided_by=models.F("asked_by")) | Q(status="withdrawn"), name="nobody_approves_own")]


class Offer(models.Model):
    """What vouchers and happy hours share: a percentage or an amount off the whole bill."""

    percent = models.DecimalField(max_digits=5, decimal_places=2, null=True)
    amount = models.PositiveBigIntegerField(null=True)
    is_on = models.BooleanField(default=True)
    made_by = staff()
    made_at = models.DateTimeField(auto_now_add=True)
    removed_at = models.DateTimeField(null=True)  # bills keep what they got from it

    class Meta:
        abstract = True


class Voucher(Offer):
    """A code the cashier types. It counts as used on every issued bill that has it, so it can never be used too often."""

    code = models.CharField(max_length=24)  # capital letters, digits, - and _
    smallest_bill = models.PositiveBigIntegerField(default=0)  # dishes, before discounts and GST
    most_off = models.PositiveBigIntegerField(null=True)
    first_day = models.DateField(null=True)
    last_day = models.DateField(null=True)
    most_uses = models.PositiveIntegerField(null=True)

    class Meta:
        ordering = ["-id"]
        constraints = [
            models.CheckConstraint(condition=Q(percent__isnull=True) ^ Q(amount__isnull=True), name="voucher_percent_or_amount"),
            models.UniqueConstraint(fields=["code"], condition=Q(removed_at=None), name="one_voucher_of_a_code"),
        ]

    def __str__(self):
        return f"Coupon {self.code}"


class HappyHour(Offer):
    """Applies by itself to every bill that is started in its time. It may run past midnight."""

    name = models.CharField(max_length=60)
    days = models.JSONField()  # 0 is Monday; the day it begins
    starts = models.TimeField()
    ends = models.TimeField()

    class Meta:
        ordering = ["-id"]
        constraints = [models.CheckConstraint(condition=Q(percent__isnull=True) ^ Q(amount__isnull=True), name="happy_percent_or_amount")]

    def __str__(self):
        return self.name


class Discount(models.Model):
    """Given by a person, or by an offer. Of the offers on a bill only the best one counts."""

    bill = models.ForeignKey(Bill, on_delete=models.PROTECT, related_name="discounts")
    line = models.ForeignKey(OrderLine, null=True, on_delete=models.PROTECT, related_name="+")  # empty: the whole bill
    percent = models.DecimalField(max_digits=5, decimal_places=2, null=True)
    amount = models.PositiveBigIntegerField(null=True)
    reason = models.CharField(max_length=300)
    voucher = models.ForeignKey(Voucher, null=True, on_delete=models.PROTECT, related_name="discounts")
    happy_hour = models.ForeignKey(HappyHour, null=True, on_delete=models.PROTECT, related_name="discounts")
    given_by = staff(null=True)  # empty: a happy hour on a bill the guest started
    given_at = models.DateTimeField(auto_now_add=True)
    approval = models.ForeignKey(Approval, null=True, on_delete=models.PROTECT, related_name="+")
    removed_at = models.DateTimeField(null=True)
    taken_off = models.PositiveBigIntegerField(default=0)  # what it came to, written when the bill is issued

    most = None  # the most an offer may take off, worked out with the bill

    class Meta:
        ordering = ["id"]
        constraints = [models.CheckConstraint(condition=Q(percent__isnull=True) ^ Q(amount__isnull=True), name="discount_percent_or_amount")]

    @property
    def offer(self):
        return self.voucher or self.happy_hour


class Shift(models.Model):
    """One cashier's till, from opening cash to an approved count."""

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        COUNTED = "counted", "Waiting for approval"
        RECOUNT = "recount", "Count again"
        CLOSED = "closed", "Closed"

    cashier = staff()
    day = models.DateField()
    opened_at = models.DateTimeField(auto_now_add=True)
    opening_cash = models.PositiveBigIntegerField()
    status = models.CharField(max_length=10, choices=Status, default=Status.OPEN)
    closed_at = models.DateTimeField(null=True)
    # The count of whoever handed this drawer over.
    follows = models.OneToOneField("TillCount", null=True, on_delete=models.PROTECT, related_name="followed_by")

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["day"])]
        constraints = [models.UniqueConstraint(fields=["cashier"], condition=Q(status="open"), name="one_open_till_per_cashier")]

    def __str__(self):
        return f"{self.cashier}'s till"


class TillCount(models.Model):
    """What the cashier counted. A wrong count is rejected and followed by a new one, never edited."""

    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, related_name="counts")
    counted = models.PositiveBigIntegerField()
    expected = models.BigIntegerField()
    note = models.CharField(max_length=300, blank=True)
    counted_at = models.DateTimeField(auto_now_add=True)
    is_approved = models.BooleanField(null=True)  # empty: waiting
    reviewed_by = staff(null=True)
    reviewed_at = models.DateTimeField(null=True)
    review_note = models.CharField(max_length=300, blank=True)
    # Who takes the drawer over with this cash in it. Used once: by the till they open with it.
    next_cashier = staff(null=True)

    class Meta:
        ordering = ["id"]

    @property
    def difference(self):
        return self.counted - self.expected


class MoneyRow(models.Model):
    """What payments, refunds and cash movements share."""

    key = models.UUIDField(unique=True)  # made by the screen, so a double tap or a retry is recorded once
    shift = models.ForeignKey(Shift, null=True, on_delete=models.PROTECT, related_name="%(class)ss")
    day = models.DateField(db_index=True)
    at = models.DateTimeField(auto_now_add=True)
    by = staff(null=True)  # empty: it came in online

    class Meta:
        abstract = True
        ordering = ["id"]


class Payment(MoneyRow):
    bill = models.ForeignKey(Bill, on_delete=models.PROTECT, related_name="payments")
    method = models.CharField(max_length=10, choices=Method)
    amount = models.PositiveBigIntegerField()  # towards the bill
    tip = models.PositiveBigIntegerField(default=0)  # on top of the bill
    tendered = models.PositiveBigIntegerField(null=True)  # cash handed over
    reference = models.CharField(max_length=60, blank=True)

    class Meta(MoneyRow.Meta):
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="payment_is_positive")]


class Refund(MoneyRow):
    bill = models.ForeignKey(Bill, on_delete=models.PROTECT, related_name="refunds")
    method = models.CharField(max_length=10, choices=Method)
    instead_of = models.CharField(max_length=10, choices=Method, blank=True)  # paid this way, and given back as store credit
    amount = models.PositiveBigIntegerField()
    # True: the guest pays less in the end (a credit note). False: a payment is undone and the bill is unpaid again.
    lowers_bill = models.BooleanField()
    credit_note = models.CharField(max_length=16, blank=True)
    taxable = models.PositiveBigIntegerField(default=0)  # the parts of a credit note that were sale and GST
    tax = models.PositiveBigIntegerField(default=0)
    reason = models.CharField(max_length=300)
    approval = models.ForeignKey(Approval, null=True, on_delete=models.PROTECT, related_name="+")

    class Meta(MoneyRow.Meta):
        constraints = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="refund_is_positive"),
            models.UniqueConstraint(fields=["credit_note"], condition=~Q(credit_note=""), name="credit_note_once"),
        ]


class CashMove(MoneyRow):
    """Petty cash put into or taken out of a till."""

    is_out = models.BooleanField()
    amount = models.PositiveBigIntegerField()
    reason = models.CharField(max_length=300)
    approval = models.ForeignKey(Approval, null=True, on_delete=models.PROTECT, related_name="+")

    class Meta(MoneyRow.Meta):
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="cash_move_is_positive")]


class Deposit(MoneyRow):
    """One change of the money held for a booking: received, used on its bill, back from that bill, or returned to the guest."""

    class Why(models.TextChoices):
        IN = "in", "Received"
        USED = "used", "Used on the bill"
        BACK = "back", "Back from the bill"
        RETURNED = "returned", "Given back to the guest"

    booking = models.ForeignKey(Booking, on_delete=models.PROTECT, related_name="deposits")
    why = models.CharField(max_length=10, choices=Why)
    change = models.BigIntegerField()
    method = models.CharField(max_length=10, choices=Method, blank=True)  # how the money came or went; empty for what happens on a bill
    reference = models.CharField(max_length=60, blank=True)
    reason = models.CharField(max_length=300, blank=True)
    payment = models.ForeignKey(Payment, null=True, on_delete=models.PROTECT, related_name="deposits")
    refund = models.ForeignKey(Refund, null=True, on_delete=models.PROTECT, related_name="deposits")
    approval = models.ForeignKey(Approval, null=True, on_delete=models.PROTECT, related_name="+")

    class Meta(MoneyRow.Meta):
        constraints = [
            models.CheckConstraint(
                condition=Q(why__in=["in", "back"], change__gt=0) | Q(why__in=["used", "returned"], change__lt=0), name="deposit_goes_one_way"
            ),
            models.CheckConstraint(condition=Q(why__in=["in", "returned"]) ^ Q(method=""), name="deposit_has_a_way"),
        ]


class ProviderKeys(models.Model):
    """The restaurant's keys for an online payment provider, one set for practice and one for real money. Locked with SECRET_KEY."""

    provider = models.CharField(max_length=20)
    is_live = models.BooleanField()
    locked = models.TextField()
    checked_at = models.DateTimeField(null=True)  # when the provider last accepted them

    class Meta:
        constraints = [models.UniqueConstraint(fields=["provider", "is_live"], name="one_set_of_keys")]


class OnlinePayment(models.Model):
    """A payment page at the provider for one order. Only what the provider itself reports makes it paid."""

    class Status(models.TextChoices):
        OPEN = "open", "Waiting for the guest"
        PAID = "paid", "Paid"
        CLOSED = "closed", "Not paid"
        ODD = "odd", "Needs a look"  # money arrived that does not fit the bill
        RETURNED = "returned", "Given back"  # odd money that went back to the guest

    key = models.CharField(max_length=40, unique=True)  # our reference at the provider
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="online_payments")
    provider = models.CharField(max_length=20)
    is_live = models.BooleanField()
    method = models.CharField(max_length=10, choices=[("upi", "UPI"), ("card", "Card")])
    amount = models.PositiveBigIntegerField()
    status = models.CharField(max_length=10, choices=Status, default=Status.OPEN)
    page_ref = models.CharField(max_length=100)
    page_url = models.CharField(max_length=500)
    made_at = models.DateTimeField(auto_now_add=True)
    ends_at = models.DateTimeField()
    asked_at = models.DateTimeField(auto_now_add=True)  # when we last asked the provider
    device = models.ForeignKey(Device, null=True, on_delete=models.SET_NULL, related_name="+")
    # What the provider reported
    paid_ref = models.CharField(max_length=100, blank=True)
    paid_amount = models.PositiveBigIntegerField(null=True)
    paid_at = models.DateTimeField(null=True)
    payment = models.OneToOneField(Payment, null=True, on_delete=models.PROTECT, related_name="online")
    problem = models.CharField(max_length=300, blank=True)
    solved_by = staff(null=True)
    solved_note = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["status", "-id"])]
        constraints = [
            models.UniqueConstraint(fields=["order"], condition=Q(status="open"), name="one_open_page_per_order"),
            models.UniqueConstraint(fields=["provider", "paid_ref"], condition=~Q(paid_ref=""), name="provider_payment_once"),
        ]


class OnlineRefund(models.Model):
    """Money going back through the provider. It is written down before we ask, so a lost answer is never a lost refund."""

    class Status(models.TextChoices):
        ASKED = "asked", "Sent to the provider"
        ACCEPTED = "accepted", "On its way"
        DONE = "done", "Given back"
        FAILED = "failed", "Refused"

    online = models.ForeignKey(OnlinePayment, on_delete=models.PROTECT, related_name="refunds")
    key = models.UUIDField(unique=True)
    amount = models.PositiveBigIntegerField()
    lowers_bill = models.BooleanField()
    reason = models.CharField(max_length=300)
    by = staff()
    approval = models.ForeignKey(Approval, null=True, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField(auto_now_add=True)
    asked_at = models.DateTimeField(auto_now_add=True)
    status = models.CharField(max_length=10, choices=Status, default=Status.ASKED)
    provider_ref = models.CharField(max_length=100, blank=True)
    problem = models.CharField(max_length=300, blank=True)
    refund = models.OneToOneField(Refund, null=True, on_delete=models.PROTECT, related_name="online")  # once it counts
    solved_by = staff(null=True)  # who looked after one that the provider refused
    solved_note = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-id"]


class DayClose(models.Model):
    day = models.DateField()
    closed_at = models.DateTimeField(auto_now_add=True)
    closed_by = staff()
    note = models.CharField(max_length=300, blank=True)
    opening_cash = models.PositiveBigIntegerField(null=True)  # these three are empty for days closed before cash was counted here
    counted = models.PositiveBigIntegerField(null=True)
    expected = models.BigIntegerField(null=True)
    summary = models.JSONField()  # the figures as they were signed off
    reopened_at = models.DateTimeField(null=True)
    reopened_by = staff(null=True)
    reopen_reason = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-id"]
        constraints = [models.UniqueConstraint(fields=["day"], condition=Q(reopened_at__isnull=True), name="day_closed_once")]
