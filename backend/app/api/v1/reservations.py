from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.api.dependencies import get_current_user
from app.api.pagination import Pagination, pagination_params
from app.db.session import get_db
from app.models.domain import AuditLog, Customer, DiningTable, Reservation, Role, User
from app.schemas.reservations import (
    CustomerReservationCreate,
    PublicReservationCreate,
    ReservationResponse,
    ReservationUpdate,
)
from app.services.event_broker import publish

router = APIRouter(prefix="/reservations", tags=["Reservations"])
ACTIVE = {"PENDING", "CONFIRMED"}
STATUSES = ACTIVE | {"CANCELLED", "COMPLETED", "NO_SHOW"}


def aware(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def has_overlap(db, table_id, start_time, duration, exclude_id=None):
    start = aware(start_time)
    end = start + timedelta(minutes=duration)
    query = select(Reservation).where(
        Reservation.table_id == table_id,
        Reservation.status.in_(ACTIVE),
    )
    if exclude_id:
        query = query.where(Reservation.id != exclude_id)
    for item in db.scalars(query):
        other_start = aware(item.start_time)
        other_end = other_start + timedelta(minutes=item.duration_minutes)
        if start < other_end and other_start < end:
            return True
    return False


def get_table(db, table_id, party_size):
    table = db.scalar(
        select(DiningTable).where(DiningTable.id == table_id).with_for_update()
    )
    if table is None or not table.is_active:
        raise HTTPException(404, "Active table not found")
    if table.capacity < party_size:
        raise HTTPException(422, "Party size exceeds table capacity")
    if table.status == "MAINTENANCE":
        raise HTTPException(409, "Table is under maintenance")
    return table


def audit(db, actor, action, reservation, details, request):
    db.add(
        AuditLog(
            actor_user_id=actor.id if actor else None,
            action=action,
            entity_type="reservation",
            entity_id=str(reservation.id),
            details=details,
            ip_address=request.client.host if request.client else None,
        )
    )


@router.post(
    "", response_model=ReservationResponse, status_code=status.HTTP_201_CREATED
)
def create_reservation(
    payload: PublicReservationCreate, request: Request, db: Session = Depends(get_db)
):
    start = aware(payload.start_time)
    if start <= datetime.now(timezone.utc):
        raise HTTPException(422, "Reservation must be in the future")
    phone = payload.phone.strip()
    if not phone:
        raise HTTPException(422, "Phone number is required")
    customer = db.scalar(
        select(Customer).where(Customer.phone == phone).with_for_update()
    )
    if customer is None:
        customer = Customer(
            name=payload.customer_name.strip(),
            phone=phone,
            email=payload.email.strip() if payload.email else None,
        )
        db.add(customer)
        db.flush()
    table = None
    if payload.table_id:
        table = get_table(db, payload.table_id, payload.party_size)
        if has_overlap(db, table.id, start, payload.duration_minutes):
            raise HTTPException(409, "Table is already reserved for that time")
    reservation = Reservation(
        customer_id=customer.id,
        table_id=table.id if table else None,
        start_time=start,
        duration_minutes=payload.duration_minutes,
        party_size=payload.party_size,
        status="PENDING",
        notes=payload.notes.strip() if payload.notes else None,
    )
    db.add(reservation)
    db.flush()
    audit(
        db,
        None,
        "reservation.created_public",
        reservation,
        {
            "party_size": reservation.party_size,
            "table_id": str(reservation.table_id) if reservation.table_id else None,
        },
        request,
    )
    try:
        db.commit()
        publish("reservations.changed")
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Reservation conflicts with existing data") from None
    db.refresh(reservation)
    return reservation


def get_linked_customer(db: Session, actor: User) -> Customer:
    role = db.scalar(select(Role).where(Role.id == actor.role_id))
    if role is None or role.name != "Customer":
        raise HTTPException(403, "Customer account required")

    customer = db.scalar(
        select(Customer).where(Customer.user_id == actor.id)
    )
    if customer is None:
        raise HTTPException(404, "Customer profile not found")
    return customer


@router.get("/mine", response_model=list[ReservationResponse])
def list_my_reservations(
    reservation_status: str | None = Query(default=None, alias="status"),
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
    actor: User = Depends(get_current_user),
):
    customer = get_linked_customer(db, actor)
    query = select(Reservation).where(
        Reservation.customer_id == customer.id
    )
    if reservation_status:
        value = reservation_status.upper()
        if value not in STATUSES:
            raise HTTPException(422, "Invalid reservation status")
        query = query.where(Reservation.status == value)

    query = (
        query.order_by(Reservation.start_time.desc(), Reservation.id)
        .offset(pagination.skip)
        .limit(pagination.limit)
    )
    return list(db.scalars(query).all())


@router.post(
    "/mine",
    response_model=ReservationResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_my_reservation(
    payload: CustomerReservationCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(get_current_user),
):
    customer = get_linked_customer(db, actor)
    start = aware(payload.start_time)
    if start <= datetime.now(timezone.utc):
        raise HTTPException(422, "Reservation must be in the future")

    table = None
    if payload.table_id:
        table = get_table(db, payload.table_id, payload.party_size)
        if has_overlap(db, table.id, start, payload.duration_minutes):
            raise HTTPException(409, "Table is already reserved for that time")

    reservation = Reservation(
        customer_id=customer.id,
        table_id=table.id if table else None,
        start_time=start,
        duration_minutes=payload.duration_minutes,
        party_size=payload.party_size,
        status="PENDING",
        notes=payload.notes.strip() if payload.notes else None,
    )
    db.add(reservation)
    db.flush()
    audit(
        db,
        actor,
        "reservation.created_customer",
        reservation,
        {
            "party_size": reservation.party_size,
            "table_id": str(reservation.table_id) if reservation.table_id else None,
        },
        request,
    )
    try:
        db.commit()
        publish("reservations.changed")
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Reservation conflicts with existing data") from None

    db.refresh(reservation)
    return reservation



@router.get("", response_model=list[ReservationResponse])
def list_reservations(
    reservation_status: str | None = Query(default=None, alias="status"),
    from_time: datetime | None = None,
    to_time: datetime | None = None,
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("reservations.read")),
):
    query = select(Reservation)
    if reservation_status:
        value = reservation_status.upper()
        if value not in STATUSES:
            raise HTTPException(422, "Invalid reservation status")
        query = query.where(Reservation.status == value)
    if from_time:
        query = query.where(Reservation.start_time >= from_time)
    if to_time:
        query = query.where(Reservation.start_time <= to_time)
    query = (
        query.order_by(Reservation.start_time, Reservation.id)
        .offset(pagination.skip)
        .limit(pagination.limit)
    )
    return list(db.scalars(query).all())


@router.patch("/{reservation_id}", response_model=ReservationResponse)
def update_reservation(
    reservation_id: UUID,
    payload: ReservationUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("reservations.manage")),
):
    item = db.scalar(
        select(Reservation).where(Reservation.id == reservation_id).with_for_update()
    )
    if item is None:
        raise HTTPException(404, "Reservation not found")
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, "At least one field is required")
    new_status = changes.get("status", item.status)
    if new_status is not None:
        new_status = new_status.upper()
        if new_status not in STATUSES:
            raise HTTPException(422, "Invalid reservation status")
        if (
            item.status in {"CANCELLED", "COMPLETED", "NO_SHOW"}
            and new_status != item.status
        ):
            raise HTTPException(409, "Finalized reservations cannot be reopened")
        changes["status"] = new_status
    new_start = aware(changes.get("start_time", item.start_time))
    new_party = changes.get("party_size", item.party_size)
    new_duration = changes.get("duration_minutes", item.duration_minutes)
    new_table = changes.get("table_id", item.table_id)
    if new_status in ACTIVE:
        if new_start <= datetime.now(timezone.utc):
            raise HTTPException(422, "Active reservation must be in the future")
        if new_table:
            get_table(db, new_table, new_party)
            if has_overlap(db, new_table, new_start, new_duration, item.id):
                raise HTTPException(409, "Table is already reserved for that time")
    changes["start_time"] = new_start if "start_time" in changes else item.start_time
    if "notes" in changes and changes["notes"] is not None:
        changes["notes"] = changes["notes"].strip() or None
    for key, value in changes.items():
        setattr(item, key, value)
    details = {
        key: value.isoformat()
        if isinstance(value, datetime)
        else str(value)
        if isinstance(value, UUID)
        else value
        for key, value in changes.items()
    }
    audit(db, actor, "reservation.updated", item, details, request)
    try:
        db.commit()
        publish("reservations.changed")
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            409, "Reservation update conflicts with existing data"
        ) from None
    db.refresh(item)
    return item
