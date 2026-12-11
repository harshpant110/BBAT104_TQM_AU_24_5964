from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.db.session import get_db
from app.models.domain import Bill, OrderItem, Payment, Refund, RestaurantOrder

router = APIRouter(prefix="/reports", tags=["Reports"])

ZERO = Decimal("0.00")


def money(value) -> float:
    return round(float(value or ZERO), 2)


def enum_value(value) -> str:
    return str(getattr(value, "value", value))


@router.get(
    "/financial",
    dependencies=[Depends(require_permission("reports.financial"))],
)
def get_financial_report(
    start_date: date = Query(...),
    end_date: date = Query(...),
    db: Session = Depends(get_db),
):
    """Return financial and sales analytics for an inclusive date range."""

    if end_date < start_date:
        raise HTTPException(
            status_code=422,
            detail="end_date must be on or after start_date.",
        )

    if (end_date - start_date).days > 366:
        raise HTTPException(
            status_code=422,
            detail="Date range cannot exceed 367 calendar days.",
        )

    start = datetime.combine(start_date, time.min, tzinfo=timezone.utc)
    end = datetime.combine(
        end_date + timedelta(days=1),
        time.min,
        tzinfo=timezone.utc,
    )

    # Bills issued during the selected period.
    bills = db.scalars(
        select(Bill).where(
            Bill.issued_at >= start,
            Bill.issued_at < end,
        )
    ).all()

    bill_ids = [bill.id for bill in bills]
    total_billed = sum(
        (Decimal(str(bill.total_amount or 0)) for bill in bills),
        ZERO,
    )

    # Payments received during the selected period.
    payment_rows = db.execute(
        select(
            Payment.method,
            func.coalesce(func.sum(Payment.amount), 0),
        )
        .where(
            Payment.paid_at >= start,
            Payment.paid_at < end,
            Payment.status == "RECORDED",
        )
        .group_by(Payment.method)
    ).all()

    collected_value = db.scalar(
        select(func.coalesce(func.sum(Payment.amount), 0)).where(
            Payment.paid_at >= start,
            Payment.paid_at < end,
            Payment.status == "RECORDED",
        )
    ) or ZERO

    # Refunds processed during the selected period.
    refunded_value = db.scalar(
        select(func.coalesce(func.sum(Refund.amount), 0))
        .join(Payment, Refund.payment_id == Payment.id)
        .where(
            Refund.created_at >= start,
            Refund.created_at < end,
        )
    ) or ZERO

    # Calculate outstanding balances for bills issued in this period.
    # Include payments and refunds recorded at any time for those bills.
    paid_by_bill = {}
    refunded_by_bill = {}

    if bill_ids:
        paid_rows = db.execute(
            select(
                Payment.bill_id,
                func.coalesce(func.sum(Payment.amount), 0),
            )
            .where(
                Payment.bill_id.in_(bill_ids),
                Payment.status == "RECORDED",
            )
            .group_by(Payment.bill_id)
        ).all()

        paid_by_bill = {
            row[0]: Decimal(str(row[1] or 0))
            for row in paid_rows
        }

        refund_rows = db.execute(
            select(
                Payment.bill_id,
                func.coalesce(func.sum(Refund.amount), 0),
            )
            .join(Refund, Refund.payment_id == Payment.id)
            .where(Payment.bill_id.in_(bill_ids))
            .group_by(Payment.bill_id)
        ).all()

        refunded_by_bill = {
            row[0]: Decimal(str(row[1] or 0))
            for row in refund_rows
        }

    outstanding = ZERO

    for bill in bills:
        total = Decimal(str(bill.total_amount or 0))
        paid = paid_by_bill.get(bill.id, ZERO)
        refunded = refunded_by_bill.get(bill.id, ZERO)
        outstanding += max(ZERO, total - paid + refunded)

    # Daily billed revenue.
    daily_rows = db.execute(
        select(
            func.date(Bill.issued_at),
            func.coalesce(func.sum(Bill.total_amount), 0),
        )
        .where(
            Bill.issued_at >= start,
            Bill.issued_at < end,
        )
        .group_by(func.date(Bill.issued_at))
        .order_by(func.date(Bill.issued_at))
    ).all()

    # Order status distribution for orders created in this period.
    status_rows = db.execute(
        select(
            RestaurantOrder.status,
            func.count(RestaurantOrder.id),
        )
        .where(
            RestaurantOrder.created_at >= start,
            RestaurantOrder.created_at < end,
        )
        .group_by(RestaurantOrder.status)
    ).all()

    # Top-selling items from orders that have a bill in this period.
    item_rows = db.execute(
        select(
            OrderItem.item_name,
            func.coalesce(func.sum(OrderItem.quantity), 0),
            func.coalesce(
                func.sum(OrderItem.quantity * OrderItem.unit_price), 0
            ),
        )
        .join(RestaurantOrder, OrderItem.order_id == RestaurantOrder.id)
        .join(Bill, Bill.order_id == RestaurantOrder.id)
        .where(
            Bill.issued_at >= start,
            Bill.issued_at < end,
            OrderItem.kitchen_status != "CANCELLED",
        )
        .group_by(OrderItem.item_name)
        .order_by(func.sum(OrderItem.quantity).desc())
        .limit(10)
    ).all()

    collected = Decimal(str(collected_value or 0))
    refunded = Decimal(str(refunded_value or 0))

    return {
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "summary": {
            "total_billed": money(total_billed),
            "total_collected": money(collected),
            "total_refunded": money(refunded),
            "net_collected": money(collected - refunded),
            "outstanding": money(outstanding),
            "bills_count": len(bills),
        },
        "daily_revenue": [
            {"date": str(day), "revenue": money(amount)}
            for day, amount in daily_rows
        ],
        "order_status": [
            {"status": enum_value(status), "count": count}
            for status, count in status_rows
        ],
        "payment_methods": [
            {"method": enum_value(method), "amount": money(amount)}
            for method, amount in payment_rows
        ],
        "top_items": [
            {
                "item_name": name,
                "quantity": int(quantity or 0),
                "revenue": money(revenue),
            }
            for name, quantity, revenue in item_rows
        ],
    }
