"""What the restaurant spends: expenses, the petty cash box, budgets, and the bank statement to check them against."""

from django.db import models
from django.db.models import Q
from django.db.models.functions import Now

from money.models import Approval, CashMove
from people.models import Staff
from stock.models import InvoicePayment


def staff(**options):
    return models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+", **options)


class Category(models.Model):
    name = models.CharField(max_length=60)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name", "id"]
        constraints = [models.UniqueConstraint(models.functions.Lower("name"), name="category_of_expense_once")]

    def __str__(self):
        return self.name


class Expense(models.Model):
    """Money spent on anything but goods for the kitchen, which come with supplier invoices. Never deleted, only voided."""

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        VOID = "void", "Voided"

    class Source(models.TextChoices):
        TILL = "till", "The till"
        BOX = "box", "The petty cash box"
        BANK = "bank", "The bank or another way"

    key = models.UUIDField(unique=True)
    day = models.DateField()
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="expenses")
    amount = models.PositiveBigIntegerField()
    paid_from = models.CharField(max_length=4, choices=Source)
    payee = models.CharField(max_length=120, blank=True)
    receipt = models.CharField(max_length=60, blank=True)  # the number on it
    note = models.CharField(max_length=300, blank=True)
    status = models.CharField(max_length=10, choices=Status, default=Status.WAITING)
    approval = models.OneToOneField(Approval, null=True, on_delete=models.PROTECT, related_name="expense")
    cash_move = models.OneToOneField(CashMove, null=True, on_delete=models.PROTECT, related_name="expense")
    by = staff()
    at = models.DateTimeField(db_default=Now())
    voided_by = staff(null=True)
    voided_at = models.DateTimeField(null=True)
    void_reason = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-day", "-id"]
        indexes = [models.Index(fields=["day"])]
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="expense_costs_something")]

    def __str__(self):
        return f"{self.category}: {self.note}" if self.note else str(self.category)


class BoxEntry(models.Model):
    """The petty cash box. What is in it is the sum of these lines, and they stay as written."""

    class Kind(models.TextChoices):
        PUT_IN = "put_in", "Put in"
        EXPENSE = "expense", "Taken for an expense"
        BACK = "back", "Put back"
        COUNT = "count", "Counted"

    key = models.UUIDField(unique=True, null=True)  # empty when an expense made it
    kind = models.CharField(max_length=10, choices=Kind)
    amount = models.BigIntegerField()  # below zero: taken out
    counted = models.PositiveBigIntegerField(null=True)
    expense = models.ForeignKey(Expense, null=True, on_delete=models.PROTECT, related_name="box_entries")
    note = models.CharField(max_length=300, blank=True)
    day = models.DateField()
    by = staff()
    at = models.DateTimeField(db_default=Now())

    class Meta:
        ordering = ["-id"]


class Budget(models.Model):
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="budgets")
    month = models.DateField()  # its first day
    amount = models.PositiveBigIntegerField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["category", "month"], name="one_budget_per_month")]


class BankLine(models.Model):
    """One line of a bank statement. Money that went out is matched with what was written down here."""

    day = models.DateField()
    text = models.CharField(max_length=300, blank=True)
    amount = models.BigIntegerField()  # below zero: it went out
    nth = models.PositiveSmallIntegerField(default=1)  # the same day, text and amount can really happen twice
    expense = models.OneToOneField(Expense, null=True, on_delete=models.PROTECT, related_name="bank_line")
    payment = models.OneToOneField(InvoicePayment, null=True, on_delete=models.PROTECT, related_name="bank_line")
    is_set_aside = models.BooleanField(default=False)  # not a cost of the restaurant

    class Meta:
        ordering = ["-day", "-id"]
        constraints = [
            models.UniqueConstraint(fields=["day", "text", "amount", "nth"], name="bank_line_once"),
            models.CheckConstraint(condition=Q(expense=None) | Q(payment=None), name="bank_line_fits_one"),
        ]
