from decimal import Decimal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.api.pagination import Pagination, pagination_params
from app.core.rbac import has_permission
from app.db.session import get_db
from app.models.domain import (
    AuditLog,
    Customer,
    MenuItem,
    MenuItemAddon,
    MenuItemAddonGroup,
    MenuItemVariant,
    OrderItem,
    RestaurantOrder,
    Role,
    TableSession,
    User,
)
from app.schemas.orders import OrderCreate, OrderResponse
from app.services.event_broker import publish
from app.services.inventory_reservations import reserve_order_items

router = APIRouter(prefix="/orders", tags=["Orders"])
ALLOWED_ORDER_TYPES = {"DINE_IN", "TAKEAWAY", "QR"}


def build_item_snapshot(db: Session, item_payload):
    menu_item = db.scalar(
        select(MenuItem)
        .where(MenuItem.id == item_payload.menu_item_id)
        .with_for_update()
    )
    if menu_item is None or not menu_item.is_active or not menu_item.is_available:
        raise HTTPException(status_code=409, detail="Menu item is unavailable")

    unit_price = Decimal(menu_item.price)
    snapshot = {
        "menu_item_id": str(menu_item.id),
        "item_name": menu_item.name,
        "base_price": str(menu_item.price),
        "variant": None,
        "addons": [],
    }

    if item_payload.variant_id is not None:
        variant = db.scalar(
            select(MenuItemVariant).where(
                MenuItemVariant.id == item_payload.variant_id,
                MenuItemVariant.menu_item_id == menu_item.id,
            )
        )
        if variant is None or not variant.is_available:
            raise HTTPException(
                status_code=422, detail="Selected variant is unavailable or invalid"
            )
        unit_price += Decimal(variant.price)
        snapshot["variant"] = {
            "id": str(variant.id),
            "name": variant.name,
            "price": str(variant.price),
        }

    selected_ids = item_payload.addon_ids
    if len(selected_ids) != len(set(selected_ids)):
        raise HTTPException(status_code=422, detail="Duplicate add-ons are not allowed")

    groups = list(
        db.scalars(
            select(MenuItemAddonGroup).where(
                MenuItemAddonGroup.menu_item_id == menu_item.id,
                MenuItemAddonGroup.is_active.is_(True),
            )
        ).all()
    )
    selected_by_group = {group.id: [] for group in groups}
    selected_addons = []
    if selected_ids:
        addons = list(
            db.scalars(
                select(MenuItemAddon).where(MenuItemAddon.id.in_(selected_ids))
            ).all()
        )
        if len(addons) != len(selected_ids):
            raise HTTPException(
                status_code=422, detail="One or more selected add-ons do not exist"
            )
        group_by_id = {group.id: group for group in groups}
        for addon in addons:
            group = group_by_id.get(addon.group_id)
            if group is None or not addon.is_available:
                raise HTTPException(
                    status_code=422, detail="Selected add-on is unavailable or invalid"
                )
            selected_by_group[group.id].append(addon)
            selected_addons.append(addon)

    for group in groups:
        chosen = selected_by_group[group.id]
        if len(chosen) < group.min_selections or len(chosen) > group.max_selections:
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Select between {group.min_selections} and "
                    f"{group.max_selections} options for {group.name}"
                ),
            )

    for addon in selected_addons:
        unit_price += Decimal(addon.price)
        snapshot["addons"].append(
            {
                "id": str(addon.id),
                "group_id": str(addon.group_id),
                "name": addon.name,
                "price": str(addon.price),
            }
        )

    return menu_item, unit_price, snapshot


def record_audit(db, actor, action, order, details, request):
    db.add(
        AuditLog(
            actor_user_id=actor.id,
            action=action,
            entity_type="order",
            entity_id=str(order.id),
            details=details,
            ip_address=request.client.host if request.client else None,
        )
    )


def actor_role_name(db: Session, actor: User) -> str | None:
    role = db.get(Role, actor.role_id)
    return role.name if role else None


def order_response(db, order):
    items = list(
        db.scalars(
            select(OrderItem)
            .where(OrderItem.order_id == order.id)
            .order_by(OrderItem.id)
        ).all()
    )
    subtotal = sum(
        (Decimal(item.unit_price) - Decimal(item.discount)) * item.quantity
        for item in items
    )
    return {
        "id": order.id,
        "order_number": order.order_number,
        "table_session_id": order.table_session_id,
        "customer_id": order.customer_id,
        "created_by": order.created_by,
        "order_type": order.order_type,
        "status": order.status,
        "notes": order.notes,
        "items": items,
        "subtotal": subtotal,
    }


@router.post("", response_model=OrderResponse, status_code=status.HTTP_201_CREATED)
def create_order(
    payload: OrderCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("orders.create")),
):
    order_type = payload.order_type.strip().upper()
    if order_type not in ALLOWED_ORDER_TYPES:
        raise HTTPException(
            status_code=422, detail="Order type must be DINE_IN, TAKEAWAY, or QR"
        )

    role_name = actor_role_name(db, actor)

    if role_name == "Customer" and order_type != "TAKEAWAY":
        raise HTTPException(
            status_code=403,
            detail="Customer accounts can only create takeaway orders.",
        )

    if role_name == "Dine In" and order_type in {"DINE_IN", "QR"}:
        raise HTTPException(
            status_code=403,
            detail=(
                "Dine In table ordering is unavailable until a verified "
                "table-session association is established."
            ),
        )

    if role_name == "Dine In":
        raise HTTPException(
            status_code=403,
            detail="Dine In accounts cannot create takeaway orders.",
        )

    if order_type == "DINE_IN":
        if payload.table_session_id is None:
            raise HTTPException(
                status_code=422, detail="DINE_IN orders require an open table session"
            )
    if order_type == "TAKEAWAY" and payload.table_session_id is not None:
        raise HTTPException(
            status_code=422, detail="TAKEAWAY orders cannot use a table session"
        )
    if order_type == "QR" and payload.table_session_id is None:
        raise HTTPException(status_code=422, detail="QR orders require a table session")

    if payload.table_session_id is not None:
        table_session = db.scalar(
            select(TableSession)
            .where(TableSession.id == payload.table_session_id)
            .with_for_update()
        )
        if table_session is None or table_session.status != "OPEN":
            raise HTTPException(status_code=409, detail="Table session is not open")

    if payload.customer_id is not None:
        if role_name in {"Customer", "Dine In"}:
            raise HTTPException(
                status_code=403,
                detail=(
                    "Customer-facing accounts cannot assign another "
                    "customer record."
                ),
            )
        if db.get(Customer, payload.customer_id) is None:
            raise HTTPException(status_code=404, detail="Customer not found")

    prepared_items = []
    for item_payload in payload.items:
        menu_item, unit_price, snapshot = build_item_snapshot(db, item_payload)
        discount = item_payload.discount.quantize(Decimal("0.01"))

        if discount > unit_price:
            raise HTTPException(
                status_code=422,
                detail="Item discount cannot exceed the final unit price",
            )

        if discount > 0 and not has_permission(db, actor, "orders.discount"):
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to apply order-item discounts.",
            )

        prepared_items.append(
            (item_payload, menu_item, unit_price, snapshot, discount)
        )

    order = RestaurantOrder(
        order_number=f"ORD-{uuid4().hex[:12].upper()}",
        table_session_id=payload.table_session_id,
        customer_id=payload.customer_id,
        created_by=actor.id,
        order_type=order_type,
        status="PLACED",
        notes=payload.notes.strip() if payload.notes else None,
    )
    db.add(order)
    db.flush()

    created_items = []
    for item_payload, menu_item, unit_price, snapshot, discount in prepared_items:
        order_item = OrderItem(
            order_id=order.id,
            menu_item_id=menu_item.id,
            item_name=menu_item.name,
            quantity=item_payload.quantity,
            unit_price=unit_price,
            discount=discount,
            special_instructions=(
                item_payload.special_instructions.strip()
                if item_payload.special_instructions
                else None
            ),
            configuration=snapshot,
        )
        db.add(order_item)
        created_items.append(order_item)

    db.flush()
    reserve_order_items(db, created_items)

    record_audit(
        db,
        actor,
        "order.created",
        order,
        {
            "order_number": order.order_number,
            "order_type": order.order_type,
            "item_count": len(prepared_items),
            "item_discounts": [
                {
                    "item_name": menu_item.name,
                    "quantity": item_payload.quantity,
                    "unit_discount": str(discount),
                    "line_discount": str(discount * item_payload.quantity),
                }
                for item_payload, menu_item, _, _, discount in prepared_items
                if discount > 0
            ],
        },
        request,
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="Order could not be created due to a data conflict"
        ) from None
    publish("orders.changed")
    publish("kitchen.changed")
    publish("inventory.changed")
    db.refresh(order)
    return order_response(db, order)


@router.get("", response_model=list[OrderResponse])
def list_orders(
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("orders.read")),
):
    query = select(RestaurantOrder)

    if actor_role_name(db, actor) in {"Customer", "Dine In"}:
        query = query.where(RestaurantOrder.created_by == actor.id)

    orders = list(
        db.scalars(
            query
            .order_by(
                RestaurantOrder.created_at.desc(),
                RestaurantOrder.id.desc(),
            )
            .offset(pagination.skip)
            .limit(pagination.limit)
        ).all()
    )
    return [order_response(db, order) for order in orders]


@router.get("/{order_id}", response_model=OrderResponse)
def get_order(
    order_id: UUID,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("orders.read")),
):
    query = select(RestaurantOrder).where(RestaurantOrder.id == order_id)

    if actor_role_name(db, actor) in {"Customer", "Dine In"}:
        query = query.where(RestaurantOrder.created_by == actor.id)

    order = db.scalar(query)

    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")

    return order_response(db, order)
