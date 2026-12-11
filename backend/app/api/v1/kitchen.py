from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.api.pagination import Pagination, pagination_params
from app.core.rbac import has_permission
from app.db.session import get_db
from app.models.domain import AuditLog, OrderItem, RestaurantOrder, User
from app.schemas.kitchen import KitchenStatusUpdate
from app.services.event_broker import publish
from app.services.inventory_reservations import (
    consume_order_item_reservations,
    release_order_item_reservations,
)

router = APIRouter(prefix="/kitchen", tags=["Kitchen Display System"])

TRANSITIONS = {
    "QUEUED": {"ACCEPTED", "CANCELLED"},
    "ACCEPTED": {"PREPARING", "CANCELLED"},
    "PREPARING": {"READY", "CANCELLED"},
    "READY": {"SERVED", "CANCELLED"},
    "SERVED": set(),
    "CANCELLED": set(),
}


def derive_order_status(items: list[OrderItem]) -> str:
    statuses = [item.kitchen_status for item in items]
    active = [status for status in statuses if status != "CANCELLED"]
    if not active:
        return "CANCELLED"
    if all(status == "SERVED" for status in active):
        return "SERVED"
    if all(status in {"READY", "SERVED"} for status in active):
        return "READY"
    if any(status in {"ACCEPTED", "PREPARING", "READY", "SERVED"} for status in active):
        return "PREPARING"
    return "PLACED"


@router.get("/queue")
def kitchen_queue(
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("kitchen.read")),
):
    rows = db.execute(
        select(OrderItem, RestaurantOrder)
        .join(RestaurantOrder, RestaurantOrder.id == OrderItem.order_id)
        .where(
            OrderItem.kitchen_status.in_(("QUEUED", "ACCEPTED", "PREPARING", "READY"))
        )
        .order_by(RestaurantOrder.created_at.asc(), OrderItem.id.asc())
        .offset(pagination.skip)
        .limit(pagination.limit)
    ).all()
    return [
        {
            "order_id": order.id,
            "order_number": order.order_number,
            "order_type": order.order_type,
            "table_session_id": order.table_session_id,
            "order_created_at": order.created_at,
            "order_notes": order.notes,
            "item_id": item.id,
            "menu_item_id": item.menu_item_id,
            "item_name": item.item_name,
            "quantity": item.quantity,
            "special_instructions": item.special_instructions,
            "configuration": item.configuration,
            "kitchen_status": item.kitchen_status,
        }
        for item, order in rows
    ]


@router.patch("/items/{item_id}/status")
def update_kitchen_item_status(
    item_id: UUID,
    payload: KitchenStatusUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("kitchen.read")),
):
    target = payload.status

    order_id = db.scalar(select(OrderItem.order_id).where(OrderItem.id == item_id))
    if order_id is None:
        raise HTTPException(status_code=404, detail="Order item not found")

    order = db.scalar(
        select(RestaurantOrder).where(RestaurantOrder.id == order_id).with_for_update()
    )
    if order is None:
        raise HTTPException(status_code=409, detail="Parent order not found")

    items = list(
        db.scalars(
            select(OrderItem)
            .where(OrderItem.order_id == order.id)
            .order_by(OrderItem.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()
    )
    item = next((row for row in items if row.id == item_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail="Order item not found")

    if target not in TRANSITIONS[item.kitchen_status]:
        raise HTTPException(
            status_code=409,
            detail=f"Transition from {item.kitchen_status} to {target} is not allowed",
        )

    required = (
        "kitchen.serve"
        if target == "SERVED"
        else "orders.cancel"
        if target == "CANCELLED"
        else "kitchen.update"
    )
    if not has_permission(db, actor, required):
        raise HTTPException(status_code=403, detail="Insufficient permission")

    previous = item.kitchen_status
    if target == "CANCELLED":
        release_order_item_reservations(db, item)
    elif target == "SERVED":
        consume_order_item_reservations(db, item, actor.id)
    item.kitchen_status = target
    order.status = derive_order_status(items)

    db.add(
        AuditLog(
            actor_user_id=actor.id,
            action="kitchen.item_status_changed",
            entity_type="order_item",
            entity_id=str(item.id),
            details={
                "order_id": str(order.id),
                "order_number": order.order_number,
                "from": previous,
                "to": target,
                "order_status": order.status,
            },
            ip_address=request.client.host if request.client else None,
        )
    )
    db.commit()
    publish("kitchen.changed")
    publish("orders.changed")
    publish("inventory.changed")
    db.refresh(item)
    db.refresh(order)
    return {
        "item_id": item.id,
        "kitchen_status": item.kitchen_status,
        "order_id": order.id,
        "order_status": order.status,
    }
