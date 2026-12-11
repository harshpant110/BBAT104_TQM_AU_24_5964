from datetime import datetime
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
    MenuItem,
    Recipe,
    RecipeIngredient,
    StockMovement,
    User,
)
from app.schemas.inventory import (
    IngredientCreate,
    IngredientResponse,
    IngredientUpdate,
    RecipeCreate,
    RecipeIngredientInput,
    RecipeIngredientQuantityUpdate,
    RecipeIngredientResponse,
    RecipeResponse,
    RecipeUpdate,
    StockMovementCreate,
    StockMovementResponse,
)
from app.services.event_broker import publish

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
    publish("inventory.changed")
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
    publish("inventory.changed")
    db.refresh(ingredient)
    stock = db.scalar(
        select(InventoryStock).where(InventoryStock.ingredient_id == ingredient.id)
    )
    return _ingredient_response(ingredient, stock)


def _recipe_response(db: Session, recipe: Recipe) -> dict:
    menu_item = db.get(MenuItem, recipe.menu_item_id)
    rows = db.execute(
        select(RecipeIngredient, Ingredient)
        .join(Ingredient, Ingredient.id == RecipeIngredient.ingredient_id)
        .where(RecipeIngredient.recipe_id == recipe.id)
        .order_by(Ingredient.name)
    ).all()
    return {
        "id": recipe.id,
        "menu_item_id": recipe.menu_item_id,
        "menu_item_name": menu_item.name if menu_item else "[deleted menu item]",
        "instructions": recipe.instructions,
        "is_active": recipe.is_active,
        "ingredients": [
            {
                "id": line.id,
                "ingredient_id": ingredient.id,
                "ingredient_name": ingredient.name,
                "base_unit": ingredient.base_unit,
                "quantity": line.quantity,
            }
            for line, ingredient in rows
        ],
    }


def _recipe_audit(db, actor, action, recipe, details, request):
    db.add(
        AuditLog(
            actor_user_id=actor.id,
            action=action,
            entity_type="recipe",
            entity_id=str(recipe.id),
            details=details,
            ip_address=request.client.host if request.client else None,
        )
    )


def _validate_active_recipe_ingredients(
    db: Session, lines: list[RecipeIngredientInput]
):
    ids = [line.ingredient_id for line in lines]
    if len(ids) != len(set(ids)):
        raise HTTPException(422, "An ingredient may appear only once in a recipe")
    active = list(
        db.scalars(
            select(Ingredient).where(
                Ingredient.id.in_(ids), Ingredient.is_active.is_(True)
            )
        ).all()
    )
    found = {item.id for item in active}
    missing = [str(item_id) for item_id in ids if item_id not in found]
    if missing:
        raise HTTPException(
            422,
            detail={
                "message": "Ingredients must exist and be active",
                "ingredient_ids": missing,
            },
        )


@router.get(
    "/recipes",
    response_model=list[RecipeResponse],
    dependencies=[Depends(require_permission("inventory.read"))],
)
def list_recipes(
    menu_item_id: UUID | None = None,
    is_active: bool | None = None,
    q: str | None = Query(default=None, max_length=150),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    query = select(Recipe).join(MenuItem, MenuItem.id == Recipe.menu_item_id)
    if menu_item_id is not None:
        query = query.where(Recipe.menu_item_id == menu_item_id)
    if is_active is not None:
        query = query.where(Recipe.is_active.is_(is_active))
    if q and q.strip():
        query = query.where(MenuItem.name.ilike(f"%{q.strip()}%"))
    items = db.scalars(query.order_by(MenuItem.name).offset(skip).limit(limit)).all()
    return [_recipe_response(db, item) for item in items]


@router.post(
    "/recipes", response_model=RecipeResponse, status_code=status.HTTP_201_CREATED
)
def create_recipe(
    payload: RecipeCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("inventory.manage")),
):
    menu_item = db.get(MenuItem, payload.menu_item_id)
    if menu_item is None or not menu_item.is_active:
        raise HTTPException(404, "Active menu item not found")
    if db.scalar(select(Recipe.id).where(Recipe.menu_item_id == menu_item.id)):
        raise HTTPException(409, "A recipe already exists for this menu item")
    _validate_active_recipe_ingredients(db, payload.ingredients)
    recipe = Recipe(menu_item_id=menu_item.id, instructions=payload.instructions)
    db.add(recipe)
    db.flush()
    for line in payload.ingredients:
        db.add(
            RecipeIngredient(
                recipe_id=recipe.id,
                ingredient_id=line.ingredient_id,
                quantity=line.quantity,
            )
        )
    _recipe_audit(
        db,
        actor,
        "inventory.recipe.created",
        recipe,
        {
            "menu_item_id": str(menu_item.id),
            "ingredient_count": len(payload.ingredients),
        },
        request,
    )
    db.commit()
    publish("inventory.changed")
    db.refresh(recipe)
    return _recipe_response(db, recipe)


@router.get(
    "/recipes/{recipe_id}",
    response_model=RecipeResponse,
    dependencies=[Depends(require_permission("inventory.read"))],
)
def get_recipe(recipe_id: UUID, db: Session = Depends(get_db)):
    recipe = db.get(Recipe, recipe_id)
    if recipe is None:
        raise HTTPException(404, "Recipe not found")
    return _recipe_response(db, recipe)


@router.patch("/recipes/{recipe_id}", response_model=RecipeResponse)
def update_recipe(
    recipe_id: UUID,
    payload: RecipeUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("inventory.manage")),
):
    recipe = db.get(Recipe, recipe_id)
    if recipe is None:
        raise HTTPException(404, "Recipe not found")
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, "At least one field must be provided")
    for key, value in changes.items():
        setattr(recipe, key, value)
    _recipe_audit(db, actor, "inventory.recipe.updated", recipe, changes, request)
    db.commit()
    publish("inventory.changed")
    db.refresh(recipe)
    return _recipe_response(db, recipe)


@router.post(
    "/recipes/{recipe_id}/ingredients",
    response_model=RecipeIngredientResponse,
    status_code=status.HTTP_201_CREATED,
)
def add_recipe_ingredient(
    recipe_id: UUID,
    payload: RecipeIngredientInput,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("inventory.manage")),
):
    recipe = db.get(Recipe, recipe_id)
    if recipe is None:
        raise HTTPException(404, "Recipe not found")
    ingredient = db.get(Ingredient, payload.ingredient_id)
    if ingredient is None or not ingredient.is_active:
        raise HTTPException(422, "Active ingredient not found")
    duplicate = db.scalar(
        select(RecipeIngredient.id).where(
            RecipeIngredient.recipe_id == recipe.id,
            RecipeIngredient.ingredient_id == ingredient.id,
        )
    )
    if duplicate:
        raise HTTPException(409, "Ingredient already exists in this recipe")
    line = RecipeIngredient(
        recipe_id=recipe.id, ingredient_id=ingredient.id, quantity=payload.quantity
    )
    db.add(line)
    _recipe_audit(
        db,
        actor,
        "inventory.recipe.ingredient_added",
        recipe,
        {
            "ingredient_id": str(ingredient.id),
            "quantity": str(payload.quantity),
            "base_unit": ingredient.base_unit,
        },
        request,
    )
    db.commit()
    publish("inventory.changed")
    db.refresh(line)
    return {
        "id": line.id,
        "ingredient_id": ingredient.id,
        "ingredient_name": ingredient.name,
        "base_unit": ingredient.base_unit,
        "quantity": line.quantity,
    }


@router.patch(
    "/recipes/{recipe_id}/ingredients/{line_id}",
    response_model=RecipeIngredientResponse,
)
def update_recipe_ingredient(
    recipe_id: UUID,
    line_id: UUID,
    payload: RecipeIngredientQuantityUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("inventory.manage")),
):
    recipe = db.get(Recipe, recipe_id)
    if recipe is None:
        raise HTTPException(404, "Recipe not found")
    line = db.get(RecipeIngredient, line_id)
    if line is None or line.recipe_id != recipe.id:
        raise HTTPException(404, "Recipe ingredient not found")
    ingredient = db.get(Ingredient, line.ingredient_id)
    old_quantity = line.quantity
    line.quantity = payload.quantity
    _recipe_audit(
        db,
        actor,
        "inventory.recipe.ingredient_updated",
        recipe,
        {
            "ingredient_id": str(ingredient.id),
            "old_quantity": str(old_quantity),
            "new_quantity": str(payload.quantity),
            "base_unit": ingredient.base_unit,
        },
        request,
    )
    db.commit()
    publish("inventory.changed")
    db.refresh(line)
    return {
        "id": line.id,
        "ingredient_id": ingredient.id,
        "ingredient_name": ingredient.name,
        "base_unit": ingredient.base_unit,
        "quantity": line.quantity,
    }


@router.delete(
    "/recipes/{recipe_id}/ingredients/{line_id}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_recipe_ingredient(
    recipe_id: UUID,
    line_id: UUID,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("inventory.manage")),
):
    recipe = db.get(Recipe, recipe_id)
    if recipe is None:
        raise HTTPException(404, "Recipe not found")
    line = db.get(RecipeIngredient, line_id)
    if line is None or line.recipe_id != recipe.id:
        raise HTTPException(404, "Recipe ingredient not found")
    ingredient_id = line.ingredient_id
    remaining_line = db.scalar(
        select(RecipeIngredient.id)
        .where(
            RecipeIngredient.recipe_id == recipe.id,
            RecipeIngredient.id != line.id,
        )
        .limit(1)
    )
    if recipe.is_active and remaining_line is None:
        raise HTTPException(
            status_code=409,
            detail="Deactivate the recipe before removing its final ingredient",
        )
    db.delete(line)
    _recipe_audit(
        db,
        actor,
        "inventory.recipe.ingredient_removed",
        recipe,
        {"ingredient_id": str(ingredient_id)},
        request,
    )
    db.commit()
    publish("inventory.changed")


@router.post(
    "/movements",
    response_model=StockMovementResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_stock_movement(
    payload: StockMovementCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("inventory.manage")),
):
    ingredient = db.get(Ingredient, payload.ingredient_id)
    if ingredient is None:
        raise HTTPException(status_code=404, detail="Ingredient not found")

    stock = db.scalar(
        select(InventoryStock)
        .where(InventoryStock.ingredient_id == ingredient.id)
        .with_for_update()
    )
    if stock is None:
        raise HTTPException(
            status_code=409,
            detail="Inventory stock record is missing for this ingredient",
        )

    new_on_hand = stock.on_hand_quantity + payload.quantity
    if new_on_hand < stock.reserved_quantity:
        raise HTTPException(
            status_code=409,
            detail="Movement would reduce physical stock below the reserved quantity",
        )
    if new_on_hand > Decimal("99999999999.999"):
        raise HTTPException(
            status_code=422,
            detail="Resulting stock exceeds the supported inventory quantity",
        )

    movement = StockMovement(
        ingredient_id=ingredient.id,
        movement_type=payload.movement_type,
        quantity=payload.quantity,
        reference_type=payload.reference_type,
        reference_id=payload.reference_id,
        notes=payload.notes,
        created_by=actor.id,
    )
    stock.on_hand_quantity = new_on_hand
    db.add(movement)
    db.flush()
    db.add(
        AuditLog(
            actor_user_id=actor.id,
            action="inventory.stock_movement.created",
            entity_type="stock_movement",
            entity_id=str(movement.id),
            details={
                "ingredient_id": str(ingredient.id),
                "movement_type": payload.movement_type,
                "quantity": str(payload.quantity),
                "resulting_on_hand": str(new_on_hand),
                "base_unit": ingredient.base_unit,
                "reference_type": payload.reference_type,
                "reference_id": (
                    str(payload.reference_id) if payload.reference_id else None
                ),
            },
            ip_address=request.client.host if request.client else None,
        )
    )
    db.commit()
    publish("inventory.changed")
    db.refresh(movement)
    return {
        "id": movement.id,
        "ingredient_id": ingredient.id,
        "ingredient_name": ingredient.name,
        "base_unit": ingredient.base_unit,
        "movement_type": movement.movement_type,
        "quantity": movement.quantity,
        "reference_type": movement.reference_type,
        "reference_id": movement.reference_id,
        "notes": movement.notes,
        "created_by": movement.created_by,
        "created_at": movement.created_at,
    }


@router.get(
    "/movements",
    response_model=list[StockMovementResponse],
    dependencies=[Depends(require_permission("inventory.read"))],
)
def list_stock_movements(
    ingredient_id: UUID | None = None,
    movement_type: str | None = Query(
        default=None,
        pattern="^(PURCHASE_RECEIPT|CONSUMPTION|WASTAGE|ADJUSTMENT)$",
    ),
    created_from: datetime | None = None,
    created_to: datetime | None = None,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    if created_from is not None and created_to is not None:
        if created_from > created_to:
            raise HTTPException(
                status_code=422,
                detail="created_from must be earlier than or equal to created_to",
            )

    query = select(StockMovement, Ingredient).join(
        Ingredient, Ingredient.id == StockMovement.ingredient_id
    )
    if ingredient_id is not None:
        query = query.where(StockMovement.ingredient_id == ingredient_id)
    if movement_type is not None:
        query = query.where(StockMovement.movement_type == movement_type)
    if created_from is not None:
        query = query.where(StockMovement.created_at >= created_from)
    if created_to is not None:
        query = query.where(StockMovement.created_at <= created_to)

    rows = db.execute(
        query.order_by(StockMovement.created_at.desc(), StockMovement.id.desc())
        .offset(skip)
        .limit(limit)
    ).all()
    return [
        {
            "id": movement.id,
            "ingredient_id": ingredient.id,
            "ingredient_name": ingredient.name,
            "base_unit": ingredient.base_unit,
            "movement_type": movement.movement_type,
            "quantity": movement.quantity,
            "reference_type": movement.reference_type,
            "reference_id": movement.reference_id,
            "notes": movement.notes,
            "created_by": movement.created_by,
            "created_at": movement.created_at,
        }
        for movement, ingredient in rows
    ]
