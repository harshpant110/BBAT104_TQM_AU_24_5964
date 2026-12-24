"""Every figure on every screen comes from here, so the dashboard and the reports can never disagree.

Revenue is food and drink sold, after discounts and refunds, before GST. Service charge, tips and rounding are shown apart.
"""

from collections import defaultdict
from datetime import timedelta

from django.db.models import Avg, Count, F, Q, Sum, Value
from django.db.models.functions import Coalesce

from service.models import Order, OrderLine

from .bills import name_of, with_due
from .models import NOT_MONEY, Bill, BillTax, Discount, Method, Payment, Refund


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


def start_of(day, since, step):
    """The first day of the week (from Monday) or month a day falls in, but never before the period begins."""
    if step == "week":
        return max(since, day - timedelta(days=day.weekday()))
    return max(since, day.replace(day=1)) if step == "month" else day


def buckets(since, until, step):
    """Revenue and collections per day, week (from Monday) or month."""

    def start(day):
        return start_of(day, since, step)

    rows = defaultdict(lambda: {"revenue": 0, "gst": 0, "collected": 0, "bills": 0})
    day = since
    while day <= until:
        rows[start(day)]  # quiet days show as zero
        day += timedelta(days=1)
    span = {"day__range": (since, until)}
    issued = Bill.objects.filter(status="issued", **span).values("day").order_by("day")
    for row in issued.annotate(sale=Sum("taxable"), tax=Sum(F("cgst") + F("sgst") + F("igst")), n=Count("id")):
        bucket = rows[start(row["day"])]
        bucket["revenue"] += row["sale"]
        bucket["gst"] += row["tax"]
        bucket["bills"] += row["n"]
    for row in Payment.objects.filter(**span).exclude(method__in=NOT_MONEY).values("day").order_by("day").annotate(sum=Sum("amount")):
        rows[start(row["day"])]["collected"] += row["sum"]
    returned = Refund.objects.filter(**span).values("day").order_by("day")
    for row in returned.annotate(sum=Sum("amount", filter=~Q(method__in=NOT_MONEY)), sale=Sum("taxable"), vat=Sum("tax")):
        bucket = rows[start(row["day"])]
        bucket["collected"] -= row["sum"] or 0
        bucket["revenue"] -= row["sale"]
        bucket["gst"] -= row["vat"]
    return [{"from": day, **row} for day, row in sorted(rows.items())]


def gst_by_rate(since, until):
    rows = BillTax.objects.filter(bill__status="issued", bill__day__range=(since, until)).values("rate").order_by("rate")
    return [
        {**row, "rate": str(row["rate"])}
        for row in rows.annotate(sale=Sum("taxable"), cgst_sum=Sum("cgst"), sgst_sum=Sum("sgst"), igst_sum=Sum("igst"))
    ]


def discounts(since, until, most=500):
    given = Discount.objects.filter(
        removed_at__isnull=True, taken_off__gt=0, bill__status="issued", bill__day__range=(since, until)
    ).select_related("given_by", "bill", "approval__decided_by")
    by_cashier, by_reason = defaultdict(int), defaultdict(int)
    rows = []
    for d in given:
        who = d.given_by.full_name if d.given_by else "By itself"
        by_cashier[who] += d.taken_off
        by_reason[d.reason] += d.taken_off
        rows.append(
            {
                "id": d.id, "bill_id": d.bill_id, "bill": d.bill.number, "day": d.bill.day, "by": who,
                "reason": d.reason, "amount": d.taken_off,
                "approved_by": d.approval.decided_by.full_name if d.approval else "",
            }
        )  # fmt: skip
    ranked = lambda totals: [{"name": n, "amount": a} for n, a in sorted(totals.items(), key=lambda pair: -pair[1])]  # noqa: E731
    return {"total": sum(by_cashier.values()), "by_cashier": ranked(by_cashier), "by_reason": ranked(by_reason), "rows": rows[-most:] if most else rows}


def refund_rows(rows):
    return [
        {
            "id": r.id, "bill_id": r.bill_id, "bill": r.bill.number, "day": r.day, "at": r.at, "amount": r.amount,
            "method": r.method, "instead_of": r.instead_of, "lowers_bill": r.lowers_bill, "credit_note": r.credit_note, "reason": r.reason, "by": name_of(r.by),
            "approved_by": r.approval.decided_by.full_name if r.approval else "",
        }
        for r in rows.select_related("bill", "by", "approval__decided_by")
    ]  # fmt: skip


def cancelled_bills(since, until):
    return [
        {
            "id": b.id, "number": b.number, "day": b.day, "total": b.total, "reason": b.cancel_reason,
            "by": b.cancelled_by.full_name, "at": b.cancelled_at,
        }
        for b in Bill.objects.filter(status="cancelled", day__range=(since, until)).select_related("cancelled_by")
    ]  # fmt: skip


def orders(since, until):
    found = Order.objects.filter(day__range=(since, until)).exclude(ended="joined")  # their dishes are on the order they joined
    lines = OrderLine.objects.filter(order__in=found, part_of=None)
    sold = lines.exclude(status="cancelled")
    amount = Sum(F("unit_price") * F("quantity"))
    minutes = lines.filter(ready_at__isnull=False).aggregate(avg=Avg(F("ready_at") - F("ticket__sent_at")))["avg"]
    return {
        **found.aggregate(
            all=Count("id"), open=Count("id", filter=Q(status="open")), closed=Count("id", filter=Q(status="closed")),
            cancelled=Count("id", filter=Q(status="cancelled")), dine_in=Count("id", filter=Q(kind="dine_in")),
            takeaway=Count("id", filter=Q(kind="takeaway")), guests=Sum("guests"),
        ),
        "kitchen_minutes": round(minutes.total_seconds() / 60, 1) if minutes is not None else None,
        "cancelled_dishes": lines.filter(status="cancelled").aggregate(sum=Sum("quantity"))["sum"] or 0,
        "waiters": list(
            sold.values(who=Coalesce("order__waiter__full_name", Value("Website"))).annotate(orders=Count("order", distinct=True), amount=amount).order_by("-amount")
        ),
        "dishes": list(sold.values("name").annotate(sold=Sum("quantity"), amount=amount).order_by("-sold", "name")[:20]),
    }  # fmt: skip
