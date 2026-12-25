"""Every figure on every screen comes from here, so the dashboard and the reports can never disagree.

Revenue is food and drink sold, after discounts and refunds, before GST. Service charge, tips and rounding are shown apart.
"""

from django.db.models import Count, Sum

from .bills import name_of, with_due
from .models import NOT_MONEY, Bill, Method, Payment, Refund


def sums(rows, *fields):
    found = rows.aggregate(**{f"s_{f}": Sum(f) for f in fields})
    return {f: found[f"s_{f}"] or 0 for f in fields}


def figures(since, until, by=None):
    """All money figures for a period. `by` limits collections to one cashier."""
    bills = Bill.objects.filter(status="issued", day__range=(since, until))
    credits = Refund.objects.filter(lowers_bill=True, day__range=(since, until))
    payments = Payment.objects.filter(day__range=(since, until))
    refunds = Refund.objects.filter(day__range=(since, until))
    if by:
        bills, credits, payments, refunds = (rows.filter(**{who: by}) for rows, who in
            ((bills, "issued_by"), (credits, "by"), (payments, "by"), (refunds, "by")))  # fmt: skip
    sold = sums(bills, "items_total", "discount", "gst_inside", "taxable", "cgst", "sgst", "igst", "service_charge", "rounding", "total")
    back = sums(credits, "amount", "taxable", "tax")
    count = bills.count()
    paid = {row["method"]: row for row in payments.values("method").annotate(taken=Sum("amount"), tips=Sum("tip"), count=Count("id"))}
    returned = {row["method"]: row["sum"] for row in refunds.values("method").annotate(sum=Sum("amount"))}
    methods = [
        {
            "method": m.value, "name": m.label, "taken": paid.get(m, {}).get("taken", 0), "refunded": returned.get(m, 0),
            "net": paid.get(m, {}).get("taken", 0) - returned.get(m, 0), "tips": paid.get(m, {}).get("tips", 0),
            "count": paid.get(m, {}).get("count", 0), "is_money": m not in NOT_MONEY,
        }
        for m in Method
    ]  # fmt: skip
    revenue = sold["taxable"] - back["taxable"]
    cancelled = Bill.objects.filter(status="cancelled", day__range=(since, until))
    return {
        "revenue": revenue,
        "gst": sold["cgst"] + sold["sgst"] + sold["igst"] - back["tax"],
        "sold": sold,
        "credit_notes": {**back, "count": credits.count()},
        "bills": count,
        "average_bill": round(sold["taxable"] / count) if count else 0,
        "collected": sum(m["net"] for m in methods if m["is_money"]),
        "methods": methods,
        "tips": sum(m["tips"] for m in methods),
        "refunds": {"count": refunds.count(), "amount": sum(returned.values())},
        "cancelled_bills": {"count": cancelled.count(), "amount": sums(cancelled, "total")["total"]},
        "outstanding": with_due(bills).aggregate(sum=Sum("due"))["sum"] or 0,
    }


def refund_rows(rows):
    return [
        {
            "id": r.id, "bill_id": r.bill_id, "bill": r.bill.number, "day": r.day, "at": r.at, "amount": r.amount,
            "method": r.method, "instead_of": r.instead_of, "lowers_bill": r.lowers_bill, "credit_note": r.credit_note, "reason": r.reason, "by": name_of(r.by),
            "approved_by": r.approval.decided_by.full_name if r.approval else "",
        }
        for r in rows.select_related("bill", "by", "approval__decided_by")
    ]  # fmt: skip
