from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.db.session import get_db
from app.models.domain import (
    AuditLog,
    Ingredient,
    InventoryStock,
    RecipeIngredient,
    StockMovement,
    User,
)
from app.schemas.inventory import IngredientCreate, IngredientResponse, IngredientUpdate

router = APIRouter(prefix="/inventory", tags=["Inventory"])


def _ingredient_response(ingredient: Ingredient, stock: InventoryStock | None) -> dict:
    on_hand = stock.on_hand_quantity if stock else Decimal("0")
    reserved = stock.reserved_quantity if stock else Decimal("0")
    return {
        "id": ingredient.id,
        "name": ingredient.name,
        "category": ingredient.category,
        "base_unit": ingredient.base_unit,
        "reorder_level": ingredient.reorder_level,
        "is_active": ingredient.is_active,
        "on_hand_quantity": on_hand,
        "reserved_quantity": reserved,
        "available_quantity": on_hand - reserved,
    }


def _record_audit(
    db: Session,
    actor: User,
    action: str,
    ingredient: Ingredient,
    details: dict,
    request: Request,
) -> None:
    db.add(
        AuditLog(
            actor_user_id=actor.id,
            action=action,
            entity_type="ingredient",
            entity_id=str(ingredient.id),
            details=details,
            ip_address=request.client.host if request.client else None,
        )
    )


def _ensure_unique_name(db: Session, name: str, exclude_id: UUID | None = None) -> None:
    query = select(Ingredient.id).where(func.lower(Ingredient.name) == name.lower())
    if exclude_id is not None:
        query = query.where(Ingredient.id != exclude_id)
    if db.scalar(query.limit(1)) is not None:
        raise HTTPException(status_code=409, detail="Ingredient name already exists")


@router.get(
    "/ingredients",
    response_model=list[IngredientResponse],
    dependencies=[Depends(require_permission("inventory.read"))],
)
def list_ingredients(
    q: str | None = Query(default=None, max_length=150),
    category: str | None = Query(default=None, max_length=60),
    is_active: bool | None = None,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    query = (
        select(Ingredient, InventoryStock)
        .outerjoin(InventoryStock, InventoryStock.ingredient_id == Ingredient.id)
        .order_by(Ingredient.name)
        .offset(skip)
        .limit(limit)
    )
    if q and q.strip():
        query = query.where(Ingredient.name.ilike(f"%{q.strip()}%"))
    if category and category.strip():
        query = query.where(func.lower(Ingredient.category) == category.strip().lower())
    if is_active is not None:
        query = query.where(Ingredient.is_active.is_(is_active))

    return [
        _ingredient_response(ingredient, stock)
        for ingredient, stock in db.execute(query).all()
    ]


@router.post(
    "/ingredients",
    response_model=IngredientResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_ingredient(
    payload: IngredientCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("inventory.manage")),
):
    _ensure_unique_name(db, payload.name)
    ingredient = Ingredient(**payload.model_dump())
    db.add(ingredient)
    db.flush()

    stock = InventoryStock(
        ingredient_id=ingredient.id,
        on_hand_quantity=Decimal("0"),
        reserved_quantity=Decimal("0"),
    )
    db.add(stock)
    _record_audit(
        db,
        actor,
        "inventory.ingredient.created",
        ingredient,
        {
            "name": ingredient.name,
            "base_unit": ingredient.base_unit,
            "category": ingredient.category,
        },
        request,
    )
    db.commit()
    db.refresh(ingredient)
    db.refresh(stock)
    return _ingredient_response(ingredient, stock)


@router.get(
    "/ingredients/{ingredient_id}",
    response_model=IngredientResponse,
    dependencies=[Depends(require_permission("inventory.read"))],
)
def get_ingredient(ingredient_id: UUID, db: Session = Depends(get_db)):
    ingredient = db.get(Ingredient, ingredient_id)
    if ingredient is None:
        raise HTTPException(status_code=404, detail="Ingredient not found")
    stock = db.scalar(
        select(InventoryStock).where(InventoryStock.ingredient_id == ingredient.id)
    )
    return _ingredient_response(ingredient, stock)


@router.patch("/ingredients/{ingredient_id}", response_model=IngredientResponse)
def update_ingredient(
    ingredient_id: UUID,
    payload: IngredientUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("inventory.manage")),
):
    ingredient = db.get(Ingredient, ingredient_id)
    if ingredient is None:
        raise HTTPException(status_code=404, detail="Ingredient not found")

    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(
            status_code=422,
            detail="At least one field must be provided",
        )
    if "name" in changes and changes["name"] is not None:
        _ensure_unique_name(db, changes["name"], exclude_id=ingredient.id)

    new_unit = changes.get("base_unit")
    if new_unit is not None and new_unit != ingredient.base_unit:
        recipe_usage = db.scalar(
            select(RecipeIngredient.id)
            .where(RecipeIngredient.ingredient_id == ingredient.id)
            .limit(1)
        )
        movement_exists = db.scalar(
            select(StockMovement.id)
            .where(StockMovement.ingredient_id == ingredient.id)
            .limit(1)
        )
        stock = db.scalar(
            select(InventoryStock).where(InventoryStock.ingredient_id == ingredient.id)
        )
        has_balance = stock is not None and (
            stock.on_hand_quantity != 0 or stock.reserved_quantity != 0
        )
        if recipe_usage or movement_exists or has_balance:
            raise HTTPException(
                status_code=409,
                detail=(
                    "Base unit cannot change after recipe usage "
                    "or stock activity exists"
                ),
            )

    for field, value in changes.items():
        setattr(ingredient, field, value)

    audit_changes = {
        key: str(value) if isinstance(value, Decimal) else value
        for key, value in changes.items()
    }
    _record_audit(
        db,
        actor,
        "inventory.ingredient.updated",
        ingredient,
        audit_changes,
        request,
    )
    db.commit()
    db.refresh(ingredient)
    stock = db.scalar(
        select(InventoryStock).where(InventoryStock.ingredient_id == ingredient.id)
    )
    return _ingredient_response(ingredient, stock)
