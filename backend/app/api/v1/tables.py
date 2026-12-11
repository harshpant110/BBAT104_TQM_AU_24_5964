from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.api.pagination import Pagination, pagination_params
from app.db.session import get_db
from app.models.domain import AuditLog, DiningTable, TableSession, User
from app.schemas.tables import (
    TableCreate,
    TableResponse,
    TableSessionResponse,
    TableUpdate,
)
from app.services.event_broker import publish

router = APIRouter(prefix="/tables", tags=["Tables"])


def record_audit(db, actor, action, entity_type, entity_id, details, request):
    db.add(
        AuditLog(
            actor_user_id=actor.id,
            action=action,
            entity_type=entity_type,
            entity_id=str(entity_id),
            details=details,
            ip_address=request.client.host if request.client else None,
        )
    )


def ensure_unique_table_number(db, table_number, exclude_id=None):
    query = select(DiningTable).where(
        func.lower(DiningTable.table_number) == table_number.strip().lower()
    )
    if exclude_id is not None:
        query = query.where(DiningTable.id != exclude_id)
    if db.scalar(query):
        raise HTTPException(status_code=409, detail="Table number already exists")


@router.get("", response_model=list[TableResponse])
def list_tables(
    include_inactive: bool = False,
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("tables.read")),
):
    query = select(DiningTable)
    if not include_inactive:
        query = query.where(DiningTable.is_active.is_(True))
    query = (
        query.order_by(DiningTable.table_number, DiningTable.id)
        .offset(pagination.skip)
        .limit(pagination.limit)
    )
    return list(db.scalars(query).all())


@router.post("", response_model=TableResponse, status_code=status.HTTP_201_CREATED)
def create_table(
    payload: TableCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("tables.manage")),
):
    number = payload.table_number.strip()
    if not number:
        raise HTTPException(status_code=422, detail="Table number cannot be blank")
    ensure_unique_table_number(db, number)
    table = DiningTable(
        table_number=number,
        capacity=payload.capacity,
        location=payload.location.strip() if payload.location else None,
        status="AVAILABLE",
        is_active=True,
    )
    db.add(table)
    db.flush()
    record_audit(
        db,
        actor,
        "table.created",
        "dining_table",
        table.id,
        {"table_number": table.table_number, "capacity": table.capacity},
        request,
    )
    try:
        db.commit()
        publish("tables.changed")
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="Table number already exists"
        ) from None
    db.refresh(table)
    return table


@router.patch("/{table_id}", response_model=TableResponse)
def update_table(
    table_id: UUID,
    payload: TableUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("tables.manage")),
):
    table = db.get(DiningTable, table_id)
    if table is None:
        raise HTTPException(status_code=404, detail="Table not found")
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="At least one field is required")
    if changes.get("table_number") is not None:
        changes["table_number"] = changes["table_number"].strip()
        if not changes["table_number"]:
            raise HTTPException(status_code=422, detail="Table number cannot be blank")
        ensure_unique_table_number(db, changes["table_number"], table.id)
    if changes.get("location") is not None:
        changes["location"] = changes["location"].strip() or None
    if changes.get("is_active") is False:
        active = db.scalar(
            select(TableSession.id)
            .where(TableSession.table_id == table.id, TableSession.status == "OPEN")
            .limit(1)
        )
        if active is not None:
            raise HTTPException(
                status_code=409,
                detail="Close the active table session before deactivating this table",
            )
    for key, value in changes.items():
        setattr(table, key, value)
    record_audit(db, actor, "table.updated", "dining_table", table.id, changes, request)
    try:
        db.commit()
        publish("tables.changed")
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="Table update conflicts with existing data"
        ) from None
    db.refresh(table)
    return table


@router.post(
    "/{table_id}/sessions",
    response_model=TableSessionResponse,
    status_code=status.HTTP_201_CREATED,
)
def open_table_session(
    table_id: UUID,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("tables.manage_sessions")),
):
    table = db.scalar(
        select(DiningTable).where(DiningTable.id == table_id).with_for_update()
    )
    if table is None:
        raise HTTPException(status_code=404, detail="Table not found")
    if not table.is_active:
        raise HTTPException(
            status_code=409, detail="Inactive tables cannot be occupied"
        )
    if table.status != "AVAILABLE":
        raise HTTPException(
            status_code=409, detail="Only available tables can open a session"
        )
    active = db.scalar(
        select(TableSession.id)
        .where(TableSession.table_id == table.id, TableSession.status == "OPEN")
        .limit(1)
    )
    if active is not None:
        raise HTTPException(status_code=409, detail="Table already has an open session")
    session = TableSession(table_id=table.id, opened_by=actor.id, status="OPEN")
    table.status = "OCCUPIED"
    db.add(session)
    db.flush()
    record_audit(
        db,
        actor,
        "table_session.opened",
        "table_session",
        session.id,
        {"table_id": str(table.id), "table_number": table.table_number},
        request,
    )
    try:
        db.commit()
        publish("tables.changed")
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="Another session is already open for this table"
        ) from None
    db.refresh(session)
    return session


@router.get("/{table_id}/sessions", response_model=list[TableSessionResponse])
def list_table_sessions(
    table_id: UUID,
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("tables.manage_sessions")),
):
    if db.get(DiningTable, table_id) is None:
        raise HTTPException(status_code=404, detail="Table not found")
    query = (
        select(TableSession)
        .where(TableSession.table_id == table_id)
        .order_by(TableSession.opened_at.desc(), TableSession.id.desc())
        .offset(pagination.skip)
        .limit(pagination.limit)
    )
    return list(db.scalars(query).all())


@router.post("/sessions/{session_id}/close", response_model=TableSessionResponse)
def close_table_session(
    session_id: UUID,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("tables.manage_sessions")),
):
    session = db.scalar(
        select(TableSession).where(TableSession.id == session_id).with_for_update()
    )
    if session is None:
        raise HTTPException(status_code=404, detail="Table session not found")
    if session.status != "OPEN":
        raise HTTPException(status_code=409, detail="Table session is already closed")
    table = db.scalar(
        select(DiningTable).where(DiningTable.id == session.table_id).with_for_update()
    )
    session.status = "CLOSED"
    session.closed_at = datetime.now(timezone.utc)
    if table is not None and table.status == "OCCUPIED":
        table.status = "AVAILABLE"
    record_audit(
        db,
        actor,
        "table_session.closed",
        "table_session",
        session.id,
        {"table_id": str(session.table_id)},
        request,
    )
    db.commit()
    publish("tables.changed")
    db.refresh(session)
    return session
