from collections import defaultdict
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.domain import (
    Ingredient,
    InventoryStock,
    OrderItem,
    Recipe,
    RecipeIngredient,
    StockReservation,
)


def reserve_order_items(db: Session, order_items: list[OrderItem]) -> None:
    demand_by_item = {}
    total_by_ingredient = defaultdict(lambda: Decimal("0"))
    ingredient_names = {}

    for order_item in order_items:
        recipe = db.scalar(
            select(Recipe).where(
                Recipe.menu_item_id == order_item.menu_item_id,
                Recipe.is_active.is_(True),
            )
        )
        if recipe is None:
            raise HTTPException(
                status_code=409,
                detail=f"No active inventory recipe exists for {order_item.item_name}",
            )
        rows = db.execute(
            select(RecipeIngredient, Ingredient)
            .join(Ingredient, Ingredient.id == RecipeIngredient.ingredient_id)
            .where(RecipeIngredient.recipe_id == recipe.id)
            .order_by(RecipeIngredient.ingredient_id)
        ).all()
        if not rows:
            raise HTTPException(
                status_code=409,
                detail=f"Active recipe for {order_item.item_name} has no ingredients",
            )
        item_demand = {}
        for recipe_line, ingredient in rows:
            if not ingredient.is_active:
                raise HTTPException(
                    status_code=409,
                    detail=f"Recipe ingredient {ingredient.name} is inactive",
                )
            required = Decimal(recipe_line.quantity) * order_item.quantity
            item_demand[ingredient.id] = (
                item_demand.get(ingredient.id, Decimal("0")) + required
            )
            total_by_ingredient[ingredient.id] += required
            ingredient_names[ingredient.id] = ingredient.name
        demand_by_item[order_item.id] = item_demand

    ingredient_ids = sorted(total_by_ingredient, key=str)
    stocks = list(
        db.scalars(
            select(InventoryStock)
            .where(InventoryStock.ingredient_id.in_(ingredient_ids))
            .order_by(InventoryStock.ingredient_id)
            .with_for_update()
        ).all()
    )
    stock_by_ingredient = {stock.ingredient_id: stock for stock in stocks}

    for ingredient_id in ingredient_ids:
        stock = stock_by_ingredient.get(ingredient_id)
        if stock is None:
            raise HTTPException(
                status_code=409,
                detail=(
                    "Inventory stock record missing for "
                    f"{ingredient_names[ingredient_id]}"
                ),
            )
        available = Decimal(stock.on_hand_quantity) - Decimal(stock.reserved_quantity)
        required = total_by_ingredient[ingredient_id]
        if available < required:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": "Insufficient available inventory",
                    "ingredient": ingredient_names[ingredient_id],
                    "required": str(required),
                    "available": str(available),
                },
            )

    for ingredient_id in ingredient_ids:
        stock_by_ingredient[ingredient_id].reserved_quantity += total_by_ingredient[
            ingredient_id
        ]

    for order_item in order_items:
        for ingredient_id, quantity in demand_by_item[order_item.id].items():
            db.add(
                StockReservation(
                    order_item_id=order_item.id,
                    ingredient_id=ingredient_id,
                    quantity=quantity,
                    status="RESERVED",
                )
            )


def release_order_item_reservations(db: Session, order_item: OrderItem) -> int:
    reservations = list(
        db.scalars(
            select(StockReservation)
            .where(
                StockReservation.order_item_id == order_item.id,
                StockReservation.status == "RESERVED",
            )
            .order_by(StockReservation.ingredient_id)
        ).all()
    )
    if not reservations:
        return 0

    ingredient_ids = sorted({row.ingredient_id for row in reservations}, key=str)
    stocks = list(
        db.scalars(
            select(InventoryStock)
            .where(InventoryStock.ingredient_id.in_(ingredient_ids))
            .order_by(InventoryStock.ingredient_id)
            .with_for_update()
        ).all()
    )
    stock_by_ingredient = {stock.ingredient_id: stock for stock in stocks}

    for reservation in reservations:
        stock = stock_by_ingredient.get(reservation.ingredient_id)
        if stock is None:
            raise HTTPException(
                status_code=409,
                detail="Cannot release reservation: inventory stock record is missing",
            )
        if Decimal(stock.reserved_quantity) < Decimal(reservation.quantity):
            raise HTTPException(
                status_code=409,
                detail="Cannot release reservation: reserved balance is inconsistent",
            )

    for reservation in reservations:
        stock_by_ingredient[
            reservation.ingredient_id
        ].reserved_quantity -= reservation.quantity
        reservation.status = "RELEASED"
    return len(reservations)


def consume_order_item_reservations(
    db: Session, order_item: OrderItem, actor_id
) -> int:
    # Consume an order item's reserved ingredients exactly once.
    from app.models.domain import StockMovement

    reservations = list(
        db.scalars(
            select(StockReservation)
            .where(
                StockReservation.order_item_id == order_item.id,
                StockReservation.status == "RESERVED",
            )
            .order_by(StockReservation.ingredient_id)
            .with_for_update()
        ).all()
    )
    if not reservations:
        raise HTTPException(
            status_code=409,
            detail="Cannot serve order item: no active stock reservations exist",
        )

    ingredient_ids = sorted({row.ingredient_id for row in reservations}, key=str)
    stocks = list(
        db.scalars(
            select(InventoryStock)
            .where(InventoryStock.ingredient_id.in_(ingredient_ids))
            .order_by(InventoryStock.ingredient_id)
            .with_for_update()
        ).all()
    )
    stock_by_ingredient = {stock.ingredient_id: stock for stock in stocks}

    # Validate all balances before changing any rows.
    for reservation in reservations:
        stock = stock_by_ingredient.get(reservation.ingredient_id)
        quantity = Decimal(reservation.quantity)
        if stock is None:
            raise HTTPException(
                status_code=409,
                detail="Cannot consume reservation: inventory stock record is missing",
            )
        if (
            Decimal(stock.reserved_quantity) < quantity
            or Decimal(stock.on_hand_quantity) < quantity
        ):
            raise HTTPException(
                status_code=409,
                detail="Cannot consume reservation: inventory balance is inconsistent",
            )

    for reservation in reservations:
        quantity = Decimal(reservation.quantity)
        stock = stock_by_ingredient[reservation.ingredient_id]
        stock.reserved_quantity -= quantity
        stock.on_hand_quantity -= quantity
        reservation.status = "CONSUMED"
        db.add(
            StockMovement(
                ingredient_id=reservation.ingredient_id,
                movement_type="CONSUMPTION",
                quantity=-quantity,
                reference_type="ORDER_ITEM",
                reference_id=order_item.id,
                notes="Consumed when order item was served",
                created_by=actor_id,
            )
        )
    return len(reservations)
