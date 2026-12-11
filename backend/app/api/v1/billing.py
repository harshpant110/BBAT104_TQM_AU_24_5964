from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.core.config import settings
from app.core.rbac import has_permission
from app.db.session import get_db
from app.models.domain import (
    AuditLog,
    Bill,
    OrderItem,
    Payment,
    Refund,
    RestaurantOrder,
    Role,
    User,
)
from app.schemas.billing import (
    BillCreate,
    BillResponse,
    PaymentCreate,
    PaymentResponse,
    RefundCreate,
    RefundResponse,
)
from app.services.event_broker import publish

router = APIRouter(prefix="/bills", tags=["Billing"])

ZERO = Decimal("0.00")
CENT = Decimal("0.01")
BILLABLE_ORDER_STATUSES = {"READY", "SERVED"}


def round_final_bill_total(unrounded_total: Decimal) -> tuple[Decimal, Decimal]:
    """Apply the configured paise rule to the final payable amount only."""
    amount = unrounded_total.quantize(CENT, rounding=ROUND_HALF_UP)
    whole_amount = amount.quantize(Decimal("1"), rounding=ROUND_DOWN)
    paise = amount - whole_amount

    if paise == ZERO:
        rounded_total = amount
    elif paise <= Decimal("0.39"):
        rounded_total = whole_amount
    else:
        rounded_total = whole_amount + Decimal("1.00")

    rounded_total = rounded_total.quantize(CENT)
    adjustment = (rounded_total - amount).quantize(CENT)
    return rounded_total, adjustment


def get_bill_for_actor(db: Session, bill_id: UUID, actor: User) -> Bill:
    """
    Customer-facing accounts may only read bills belonging to their own
    orders. Staff roles retain the existing restaurant-wide visibility.
    """
    role = db.get(Role, actor.role_id)

    if role is not None and role.name in {"Customer", "Dine In"}:
        bill = db.scalar(
            select(Bill)
            .join(RestaurantOrder, RestaurantOrder.id == Bill.order_id)
            .where(
                Bill.id == bill_id,
                RestaurantOrder.created_by == actor.id,
            )
        )
    else:
        bill = db.get(Bill, bill_id)

    if bill is None:
        raise HTTPException(status_code=404, detail="Bill not found")

    return bill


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

    configured_tax_rate = (
        payload.tax_rate_percent
        if payload.tax_rate_percent is not None
        else settings.tax_rate_percent
    )
    tax_rate_percent = configured_tax_rate.quantize(
        CENT, rounding=ROUND_HALF_UP
    )
    taxable_subtotal = subtotal - discount

    service_charge_value = payload.service_charge_value.quantize(
        CENT, rounding=ROUND_HALF_UP
    )
    if payload.service_charge_type == "PERCENT":
        service_charge_amount = (
            taxable_subtotal * service_charge_value / Decimal("100")
        ).quantize(CENT, rounding=ROUND_HALF_UP)
    elif payload.service_charge_type == "FIXED":
        service_charge_amount = service_charge_value
    else:
        service_charge_amount = ZERO
        service_charge_value = ZERO

    if service_charge_amount > taxable_subtotal * Decimal("2"):
        raise HTTPException(status_code=422, detail="Service charge is too high")

    # Both GST and custom tax use the pre-tax base including service charge.
    tax_base = taxable_subtotal + service_charge_amount
    tax_amount = (
        tax_base * tax_rate_percent / Decimal("100")
    ).quantize(CENT, rounding=ROUND_HALF_UP)

    custom_tax_rate_percent = payload.custom_tax_rate_percent.quantize(
        CENT, rounding=ROUND_HALF_UP
    )
    custom_tax_amount = (
        tax_base * custom_tax_rate_percent / Decimal("100")
    ).quantize(CENT, rounding=ROUND_HALF_UP)
    custom_tax_name = payload.custom_tax_name
    if custom_tax_rate_percent > ZERO and not custom_tax_name:
        raise HTTPException(
            status_code=422,
            detail="Enter a name for the custom tax",
        )
    if custom_tax_rate_percent == ZERO:
        custom_tax_name = None

    unrounded_total = (
        tax_base + tax_amount + custom_tax_amount
    ).quantize(CENT, rounding=ROUND_HALF_UP)
    total_amount, rounding_adjustment = round_final_bill_total(unrounded_total)

    if total_amount <= ZERO:
        raise HTTPException(
            status_code=422,
            detail="A bill must have a positive total amount",
        )

    bill = Bill(
        bill_number=f"BILL-{uuid4().hex.upper()}",
        order_id=order.id,
        subtotal=subtotal,
        tax_rate_percent=tax_rate_percent,
        tax_amount=tax_amount,
        discount_amount=discount,
        service_charge_type=payload.service_charge_type,
        service_charge_value=service_charge_value,
        service_charge_amount=service_charge_amount,
        custom_tax_name=custom_tax_name,
        custom_tax_rate_percent=custom_tax_rate_percent,
        custom_tax_amount=custom_tax_amount,
        rounding_adjustment=rounding_adjustment,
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
                    "tax_rate_percent": str(tax_rate_percent),
                    "taxable_subtotal": str(taxable_subtotal),
                    "tax_amount": str(tax_amount),
                    "unrounded_total": str(unrounded_total),
                    "rounding_adjustment": str(rounding_adjustment),
                    "total_amount": str(total_amount),
                },
                ip_address=request.client.host if request.client else None,
            )
        )
        db.commit()
        publish("billing.changed")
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

    refunded_amount = (
        db.scalar(
            select(func.coalesce(func.sum(Refund.amount), ZERO))
            .join(Payment, Refund.payment_id == Payment.id)
            .where(
                Payment.bill_id == bill.id,
                Payment.status == "RECORDED",
            )
        )
        or ZERO
    )
    net_paid_amount = paid_amount - refunded_amount
    outstanding = bill.total_amount - net_paid_amount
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

    new_net_paid_amount = net_paid_amount + payload.amount
    if new_net_paid_amount >= bill.total_amount:
        bill.status = "PAID"
    elif new_net_paid_amount <= ZERO:
        bill.status = "UNPAID"
    else:
        bill.status = "PARTIALLY_PAID"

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
                    "outstanding_balance": str(bill.total_amount - new_net_paid_amount),
                },
                ip_address=request.client.host if request.client else None,
            )
        )
        db.commit()
        publish("billing.changed")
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
    "",
    response_model=list[BillResponse],
)
def list_bills(
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("bills.read")),
):
    role = db.get(Role, actor.role_id)
    query = select(Bill).order_by(Bill.issued_at.desc()).limit(200)

    if role is not None and role.name in {"Customer", "Dine In"}:
        query = (
            select(Bill)
            .join(RestaurantOrder, RestaurantOrder.id == Bill.order_id)
            .where(RestaurantOrder.created_by == actor.id)
            .order_by(Bill.issued_at.desc())
            .limit(200)
        )

    return list(db.scalars(query).all())


@router.get(
    "/{bill_id}",
    response_model=BillResponse,
)
def get_bill(
    bill_id: UUID,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("bills.read")),
):
    return get_bill_for_actor(db, bill_id, actor)


@router.get(
    "/{bill_id}/payments",
    response_model=list[PaymentResponse],
)
def list_bill_payments(
    bill_id: UUID,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("payments.read")),
):
    get_bill_for_actor(db, bill_id, actor)

    return list(
        db.scalars(
            select(Payment)
            .where(Payment.bill_id == bill_id)
            .order_by(Payment.paid_at, Payment.id)
        ).all()
    )


def get_idempotent_refund(
    db: Session,
    bill_id: UUID,
    payload: RefundCreate,
    response: Response,
):
    existing = db.scalar(
        select(Refund).where(
            Refund.idempotency_key == payload.idempotency_key
        )
    )
    if existing is None:
        return None

    payment = db.get(Payment, existing.payment_id)
    if (
        payment is None
        or payment.bill_id != bill_id
        or existing.payment_id != payload.payment_id
        or existing.amount != payload.amount
        or existing.reason != payload.reason
    ):
        raise HTTPException(
            status_code=409,
            detail="Idempotency key was already used with different refund details",
        )

    response.status_code = status.HTTP_200_OK
    return existing


@router.post(
    "/{bill_id}/refunds",
    response_model=RefundResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_refund(
    bill_id: UUID,
    payload: RefundCreate,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("payments.refund")),
):
    existing = get_idempotent_refund(db, bill_id, payload, response)
    if existing is not None:
        return existing

    # Lock the bill first, then the payment. This serializes refunds and
    # payment recording for the same bill on PostgreSQL.
    bill = db.scalar(
        select(Bill)
        .where(Bill.id == bill_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if bill is None:
        raise HTTPException(status_code=404, detail="Bill not found")

    existing = get_idempotent_refund(db, bill_id, payload, response)
    if existing is not None:
        return existing

    payment = db.scalar(
        select(Payment)
        .where(
            Payment.id == payload.payment_id,
            Payment.bill_id == bill.id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if payment is None:
        raise HTTPException(
            status_code=404,
            detail="Payment not found for this bill",
        )

    if payment.status != "RECORDED":
        raise HTTPException(
            status_code=409,
            detail="Only recorded payments can be refunded",
        )

    already_refunded = (
        db.scalar(
            select(func.coalesce(func.sum(Refund.amount), ZERO)).where(
                Refund.payment_id == payment.id
            )
        )
        or ZERO
    )

    remaining_refundable = payment.amount - already_refunded
    amount = payload.amount.quantize(CENT, rounding=ROUND_HALF_UP)

    if amount > remaining_refundable:
        raise HTTPException(
            status_code=409,
            detail=(
                "Refund exceeds the remaining refundable payment amount "
                f"of {remaining_refundable:.2f}"
            ),
        )

    refund = Refund(
        payment_id=payment.id,
        amount=amount,
        reason=payload.reason,
        idempotency_key=payload.idempotency_key,
        processed_by=actor.id,
    )
    db.add(refund)

    try:
        db.flush()

        total_paid = (
            db.scalar(
                select(func.coalesce(func.sum(Payment.amount), ZERO)).where(
                    Payment.bill_id == bill.id,
                    Payment.status == "RECORDED",
                )
            )
            or ZERO
        )
        total_refunded = (
            db.scalar(
                select(func.coalesce(func.sum(Refund.amount), ZERO))
                .join(Payment, Refund.payment_id == Payment.id)
                .where(Payment.bill_id == bill.id)
            )
            or ZERO
        )

        net_paid = total_paid - total_refunded

        if net_paid <= ZERO:
            bill.status = "UNPAID"
        elif net_paid >= bill.total_amount:
            bill.status = "PAID"
        else:
            bill.status = "PARTIALLY_PAID"

        db.add(
            AuditLog(
                actor_user_id=actor.id,
                action="payment.refunded",
                entity_type="refund",
                entity_id=str(refund.id),
                details={
                    "bill_id": str(bill.id),
                    "payment_id": str(payment.id),
                    "amount": str(amount),
                    "reason": payload.reason,
                    "payment_amount": str(payment.amount),
                    "payment_previously_refunded": str(already_refunded),
                    "payment_remaining_refundable": str(
                        remaining_refundable - amount
                    ),
                    "net_paid": str(net_paid),
                    "bill_status": bill.status,
                },
                ip_address=request.client.host if request.client else None,
            )
        )

        db.commit()
        publish("billing.changed")

    except IntegrityError:
        db.rollback()
        existing = get_idempotent_refund(db, bill_id, payload, response)
        if existing is not None:
            return existing
        raise HTTPException(
            status_code=409,
            detail="Refund could not be recorded because of a data conflict",
        ) from None

    db.refresh(refund)
    return refund


@router.get(
    "/{bill_id}/refunds",
    response_model=list[RefundResponse],
)
def list_bill_refunds(
    bill_id: UUID,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("payments.read")),
):
    get_bill_for_actor(db, bill_id, actor)

    return list(
        db.scalars(
            select(Refund)
            .join(Payment, Refund.payment_id == Payment.id)
            .where(Payment.bill_id == bill_id)
            .order_by(Refund.created_at, Refund.id)
        ).all()
    )
