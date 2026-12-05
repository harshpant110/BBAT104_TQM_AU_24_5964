from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.core.rbac import has_permission
from app.db.session import get_db
from app.models.domain import AuditLog, Bill, OrderItem, Payment, RestaurantOrder, User
from app.schemas.billing import (
    BillCreate,
    BillResponse,
    PaymentCreate,
    PaymentResponse,
)

router = APIRouter(prefix="/bills", tags=["Billing"])

ZERO = Decimal("0.00")
CENT = Decimal("0.01")
BILLABLE_ORDER_STATUSES = {"READY", "SERVED"}


@router.post(
    "",
    response_model=BillResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_bill(
    payload: BillCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("bills.create")),
):
    order = db.scalar(
        select(RestaurantOrder)
        .where(RestaurantOrder.id == payload.order_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")

    existing_bill = db.scalar(select(Bill).where(Bill.order_id == order.id))
    if existing_bill is not None:
        raise HTTPException(
            status_code=409,
            detail="A bill already exists for this order",
        )

    if order.status not in BILLABLE_ORDER_STATUSES:
        raise HTTPException(
            status_code=409,
            detail="Only READY or SERVED orders can be billed",
        )

    all_items = list(
        db.scalars(
            select(OrderItem)
            .where(OrderItem.order_id == order.id)
            .order_by(OrderItem.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()
    )
    items = [item for item in all_items if item.kitchen_status != "CANCELLED"]

    if not items:
        raise HTTPException(
            status_code=409,
            detail="An order without active items cannot be billed",
        )

    subtotal = sum(
        ((item.unit_price - item.discount) * item.quantity for item in items),
        ZERO,
    ).quantize(CENT, rounding=ROUND_HALF_UP)

    discount = payload.discount_amount.quantize(
        CENT,
        rounding=ROUND_HALF_UP,
    )

    if discount > ZERO and not has_permission(db, actor, "bills.discount"):
        raise HTTPException(
            status_code=403,
            detail="You do not have permission to apply bill discounts.",
        )

    if discount > subtotal:
        raise HTTPException(
            status_code=422,
            detail="Bill discount cannot exceed the subtotal",
        )

    tax_amount = ZERO
    total_amount = (subtotal + tax_amount - discount).quantize(
        CENT,
        rounding=ROUND_HALF_UP,
    )

    if total_amount <= ZERO:
        raise HTTPException(
            status_code=422,
            detail="A bill must have a positive total amount",
        )

    bill = Bill(
        bill_number=f"BILL-{uuid4().hex.upper()}",
        order_id=order.id,
        subtotal=subtotal,
        tax_amount=tax_amount,
        discount_amount=discount,
        total_amount=total_amount,
        status="UNPAID",
    )
    db.add(bill)

    try:
        db.flush()
        db.add(
            AuditLog(
                actor_user_id=actor.id,
                action="bill.created",
                entity_type="bill",
                entity_id=str(bill.id),
                details={
                    "bill_number": bill.bill_number,
                    "order_id": str(order.id),
                    "order_number": order.order_number,
                    "subtotal": str(subtotal),
                    "discount_amount": str(discount),
                    "tax_amount": str(tax_amount),
                    "total_amount": str(total_amount),
                },
                ip_address=request.client.host if request.client else None,
            )
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="A bill already exists or a data conflict occurred",
        ) from None

    db.refresh(bill)
    return bill


def payment_matches(
    payment: Payment,
    bill_id,
    payload: PaymentCreate,
) -> bool:
    return (
        payment.bill_id == bill_id
        and payment.amount == payload.amount
        and payment.method == payload.method
        and payment.reference == payload.reference
    )


def get_idempotent_payment(
    db: Session,
    bill_id,
    payload: PaymentCreate,
    response: Response,
):
    existing = db.scalar(
        select(Payment).where(Payment.idempotency_key == payload.idempotency_key)
    )
    if existing is None:
        return None

    if not payment_matches(existing, bill_id, payload):
        raise HTTPException(
            status_code=409,
            detail="Idempotency key was already used with different payment details",
        )

    response.status_code = status.HTTP_200_OK
    return existing


@router.post(
    "/{bill_id}/payments",
    response_model=PaymentResponse,
    status_code=status.HTTP_201_CREATED,
)
def record_payment(
    bill_id: UUID,
    payload: PaymentCreate,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("payments.record")),
):
    existing = get_idempotent_payment(db, bill_id, payload, response)
    if existing is not None:
        return existing

    bill = db.scalar(
        select(Bill)
        .where(Bill.id == bill_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if bill is None:
        raise HTTPException(status_code=404, detail="Bill not found")

    # Recheck after acquiring the bill lock. This serializes requests for
    # the same bill and prevents duplicate recording for the same key.
    existing = get_idempotent_payment(db, bill_id, payload, response)
    if existing is not None:
        return existing

    paid_amount = (
        db.scalar(
            select(func.coalesce(func.sum(Payment.amount), ZERO)).where(
                Payment.bill_id == bill.id,
                Payment.status == "RECORDED",
            )
        )
        or ZERO
    )

    outstanding = bill.total_amount - paid_amount
    if outstanding <= ZERO:
        raise HTTPException(
            status_code=409,
            detail="Bill has no outstanding balance",
        )

    if payload.amount > outstanding:
        raise HTTPException(
            status_code=409,
            detail=f"Payment exceeds outstanding balance of {outstanding:.2f}",
        )

    payment = Payment(
        bill_id=bill.id,
        amount=payload.amount,
        method=payload.method,
        status="RECORDED",
        reference=payload.reference,
        idempotency_key=payload.idempotency_key,
        received_by=actor.id,
    )
    db.add(payment)

    new_paid_amount = paid_amount + payload.amount
    bill.status = "PAID" if new_paid_amount == bill.total_amount else "PARTIALLY_PAID"

    try:
        db.flush()
        db.add(
            AuditLog(
                actor_user_id=actor.id,
                action="payment.recorded",
                entity_type="payment",
                entity_id=str(payment.id),
                details={
                    "bill_id": str(bill.id),
                    "bill_number": bill.bill_number,
                    "amount": str(payload.amount),
                    "method": payload.method,
                    "reference": payload.reference,
                    "bill_status": bill.status,
                    "outstanding_balance": str(bill.total_amount - new_paid_amount),
                },
                ip_address=request.client.host if request.client else None,
            )
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = get_idempotent_payment(db, bill_id, payload, response)
        if existing is not None:
            return existing
        raise HTTPException(
            status_code=409,
            detail="Payment could not be recorded because of a data conflict",
        ) from None

    db.refresh(payment)
    return payment


@router.get(
    "/{bill_id}",
    response_model=BillResponse,
)
def get_bill(
    bill_id: UUID,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("bills.read")),
):
    bill = db.get(Bill, bill_id)
    if bill is None:
        raise HTTPException(status_code=404, detail="Bill not found")
    return bill


@router.get(
    "/{bill_id}/payments",
    response_model=list[PaymentResponse],
)
def list_bill_payments(
    bill_id: UUID,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("payments.read")),
):
    bill = db.get(Bill, bill_id)
    if bill is None:
        raise HTTPException(status_code=404, detail="Bill not found")

    return list(
        db.scalars(
            select(Payment)
            .where(Payment.bill_id == bill_id)
            .order_by(Payment.paid_at, Payment.id)
        ).all()
    )
