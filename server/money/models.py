"""Bills, payments and the till. Amounts are whole paise.

Once a bill is issued, the database itself refuses to change it, and it never lets a payment, refund,
cash movement or till count be edited or deleted (see migration 0002). Corrections are new rows.
"""

from django.db import models
from django.db.models import Q

from people.models import Staff
from service.models import Order, OrderLine


def staff(null=False):
    return models.ForeignKey(Staff, null=null, on_delete=models.PROTECT, related_name="+")


class Method(models.TextChoices):
    CASH = "cash", "Cash"
    UPI = "upi", "UPI"
    CARD = "card", "Card"


class Bill(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Being prepared"
        ISSUED = "issued", "Issued"
        CANCELLED = "cancelled", "Cancelled"

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="bills")
    cashier = staff()  # who is handling it
    status = models.CharField(max_length=10, choices=Status, default=Status.DRAFT)
    started_at = models.DateTimeField(auto_now_add=True)

    # Filled in while it is a draft
    customer_name = models.CharField(max_length=120, blank=True)
    customer_phone = models.CharField(max_length=20, blank=True)
    customer_gstin = models.CharField(max_length=15, blank=True)
    with_service_charge = models.BooleanField(default=False)  # only when the guest agreed

    # Written once, when the bill is issued
    number = models.CharField(max_length=16, blank=True)
    day = models.DateField(null=True)
    issued_at = models.DateTimeField(null=True)
    issued_by = staff(null=True)
    seller = models.JSONField(default=dict)  # restaurant name, address, GSTIN and wording as they were that day
    items_total = models.PositiveBigIntegerField(default=0)
    discount = models.PositiveBigIntegerField(default=0)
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
            models.CheckConstraint(condition=Q(items_total=models.F("discount") + models.F("taxable")), name="bill_discount_adds_up"),
        ]  # fmt: skip

    def __str__(self):
        return f"Bill {self.number}" if self.number else f"Bill for order {self.order_id}"

    @property
    def tax(self):
        return self.cgst + self.sgst + self.igst


class BillLine(models.Model):
    bill = models.ForeignKey(Bill, on_delete=models.PROTECT, related_name="lines")
    name = models.CharField(max_length=120)
    options = models.JSONField(default=list)
    quantity = models.PositiveSmallIntegerField()
    unit_price = models.PositiveBigIntegerField()
    amount = models.PositiveBigIntegerField()
    discount = models.PositiveBigIntegerField()  # given on this dish alone
    taxable = models.PositiveBigIntegerField()  # after every discount
    gst_rate = models.DecimalField(max_digits=4, decimal_places=2)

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


class Discount(models.Model):
    bill = models.ForeignKey(Bill, on_delete=models.PROTECT, related_name="discounts")
    line = models.ForeignKey(OrderLine, null=True, on_delete=models.PROTECT, related_name="+")  # empty: the whole bill
    percent = models.DecimalField(max_digits=5, decimal_places=2, null=True)
    amount = models.PositiveBigIntegerField(null=True)
    reason = models.CharField(max_length=300)
    given_by = staff()
    given_at = models.DateTimeField(auto_now_add=True)
    approval = models.ForeignKey(Approval, null=True, on_delete=models.PROTECT, related_name="+")
    removed_at = models.DateTimeField(null=True)
    taken_off = models.PositiveBigIntegerField(default=0)  # what it came to, written when the bill is issued

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(condition=Q(percent__isnull=True) ^ Q(amount__isnull=True), name="discount_percent_or_amount")
        ]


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

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["day"])]
        constraints = [models.UniqueConstraint(fields=["cashier"], condition=~Q(status="closed"), name="one_till_per_cashier")]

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
    by = staff()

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


class DayClose(models.Model):
    day = models.DateField()
    closed_at = models.DateTimeField(auto_now_add=True)
    closed_by = staff()
    note = models.CharField(max_length=300, blank=True)
    summary = models.JSONField()  # the figures as they were signed off
    reopened_at = models.DateTimeField(null=True)
    reopened_by = staff(null=True)
    reopen_reason = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-id"]
        constraints = [models.UniqueConstraint(fields=["day"], condition=Q(reopened_at__isnull=True), name="day_closed_once")]
