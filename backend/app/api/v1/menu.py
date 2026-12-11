from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.api.pagination import Pagination, pagination_params
from app.db.session import get_db
from app.models.domain import (
    AuditLog,
    MenuCategory,
    MenuItem,
    MenuItemAddon,
    MenuItemAddonGroup,
    MenuItemVariant,
    User,
)
from app.schemas.menu import (
    AvailabilityUpdate,
    CategoryCreate,
    CategoryResponse,
    CategoryUpdate,
    MenuItemAddonCreate,
    MenuItemAddonGroupCreate,
    MenuItemAddonGroupResponse,
    MenuItemAddonGroupUpdate,
    MenuItemAddonResponse,
    MenuItemAddonUpdate,
    MenuItemConfigurationResponse,
    MenuItemCreate,
    MenuItemResponse,
    MenuItemUpdate,
    MenuItemVariantCreate,
    MenuItemVariantResponse,
    MenuItemVariantUpdate,
)
from app.services.event_broker import publish

router = APIRouter(prefix="/menu", tags=["Menu"])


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


def ensure_unique_category_name(db, name, exclude_id=None):
    query = select(MenuCategory).where(
        func.lower(MenuCategory.name) == name.strip().lower()
    )
    if exclude_id is not None:
        query = query.where(MenuCategory.id != exclude_id)
    if db.scalar(query):
        raise HTTPException(status_code=409, detail="Category name already exists")


@router.get("/categories", response_model=list[CategoryResponse])
def list_categories(
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
):
    query = (
        select(MenuCategory)
        .where(MenuCategory.is_active.is_(True))
        .order_by(MenuCategory.display_order, MenuCategory.name, MenuCategory.id)
        .offset(pagination.skip)
        .limit(pagination.limit)
    )
    return list(db.scalars(query).all())


@router.get(
    "/management/categories",
    response_model=list[CategoryResponse],
    dependencies=[Depends(require_permission("menu.read"))],
)
def list_all_categories(
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
):
    query = (
        select(MenuCategory)
        .order_by(MenuCategory.display_order, MenuCategory.name, MenuCategory.id)
        .offset(pagination.skip)
        .limit(pagination.limit)
    )
    return list(db.scalars(query).all())


@router.post(
    "/categories",
    response_model=CategoryResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_category(
    payload: CategoryCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    ensure_unique_category_name(db, payload.name)
    category = MenuCategory(**payload.model_dump())
    db.add(category)
    db.flush()
    record_audit(
        db,
        actor,
        "menu.category.created",
        "menu_category",
        category.id,
        {"name": category.name},
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(category)
    return category


@router.patch("/categories/{category_id}", response_model=CategoryResponse)
def update_category(
    category_id: UUID,
    payload: CategoryUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    category = db.get(MenuCategory, category_id)
    if category is None:
        raise HTTPException(status_code=404, detail="Category not found")

    changes = payload.model_dump(exclude_unset=True)
    if changes.get("name") is not None:
        ensure_unique_category_name(db, changes["name"], category.id)

    for key, value in changes.items():
        setattr(category, key, value)

    record_audit(
        db,
        actor,
        "menu.category.updated",
        "menu_category",
        category.id,
        changes,
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(category)
    return category


@router.delete("/categories/{category_id}", status_code=204)
def delete_category(
    category_id: UUID,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    category = db.get(MenuCategory, category_id)
    if category is None:
        raise HTTPException(status_code=404, detail="Category not found")

    item_exists = db.scalar(
        select(MenuItem.id).where(MenuItem.category_id == category.id).limit(1)
    )
    if item_exists:
        raise HTTPException(
            status_code=409,
            detail="Category contains menu items. Deactivate it instead.",
        )

    record_audit(
        db,
        actor,
        "menu.category.deleted",
        "menu_category",
        category.id,
        {"name": category.name},
        request,
    )
    db.delete(category)
    db.commit()
    publish("menu.changed")


@router.get("/items", response_model=list[MenuItemResponse])
def list_menu_items(
    category_id: UUID | None = None,
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
):
    query = (
        select(MenuItem)
        .join(MenuCategory)
        .where(
            MenuCategory.is_active.is_(True),
            MenuItem.is_active.is_(True),
            MenuItem.is_available.is_(True),
        )
        .order_by(MenuItem.name, MenuItem.id)
        .offset(pagination.skip)
        .limit(pagination.limit)
    )
    if category_id is not None:
        query = query.where(MenuItem.category_id == category_id)
    return list(db.scalars(query).all())


@router.get(
    "/management/items",
    response_model=list[MenuItemResponse],
    dependencies=[Depends(require_permission("menu.read"))],
)
def list_all_menu_items(
    category_id: UUID | None = None,
    include_inactive: bool = True,
    include_unavailable: bool = True,
    pagination: Pagination = Depends(pagination_params),
    db: Session = Depends(get_db),
):
    query = select(MenuItem).join(MenuCategory).order_by(MenuItem.name, MenuItem.id)
    if category_id is not None:
        query = query.where(MenuItem.category_id == category_id)
    if not include_inactive:
        query = query.where(
            MenuItem.is_active.is_(True), MenuCategory.is_active.is_(True)
        )
    if not include_unavailable:
        query = query.where(MenuItem.is_available.is_(True))
    query = query.offset(pagination.skip).limit(pagination.limit)
    return list(db.scalars(query).all())


@router.post(
    "/items",
    response_model=MenuItemResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_menu_item(
    payload: MenuItemCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    category = db.get(MenuCategory, payload.category_id)
    if category is None or not category.is_active:
        raise HTTPException(status_code=422, detail="Active category required")

    item = MenuItem(**payload.model_dump())
    db.add(item)
    db.flush()
    record_audit(
        db,
        actor,
        "menu.item.created",
        "menu_item",
        item.id,
        {"name": item.name, "price": str(item.price)},
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(item)
    return item


@router.get("/items/{item_id}", response_model=MenuItemResponse)
def get_menu_item(item_id: UUID, db: Session = Depends(get_db)):
    item = db.get(MenuItem, item_id)
    if item is None or not item.is_active or not item.is_available:
        raise HTTPException(status_code=404, detail="Menu item not found")
    category = db.get(MenuCategory, item.category_id)
    if category is None or not category.is_active:
        raise HTTPException(status_code=404, detail="Menu item not found")
    return item


@router.patch("/items/{item_id}", response_model=MenuItemResponse)
def update_menu_item(
    item_id: UUID,
    payload: MenuItemUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    item = db.get(MenuItem, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Menu item not found")

    changes = payload.model_dump(exclude_unset=True)
    if changes.get("category_id") is not None:
        category = db.get(MenuCategory, changes["category_id"])
        if category is None or not category.is_active:
            raise HTTPException(status_code=422, detail="Active category required")

    for key, value in changes.items():
        setattr(item, key, value)

    record_audit(
        db,
        actor,
        "menu.item.updated",
        "menu_item",
        item.id,
        {key: str(value) for key, value in changes.items()},
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(item)
    return item


@router.patch("/items/{item_id}/availability", response_model=MenuItemResponse)
def update_availability(
    item_id: UUID,
    payload: AvailabilityUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    item = db.get(MenuItem, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Menu item not found")

    previous = item.is_available
    item.is_available = payload.is_available
    record_audit(
        db,
        actor,
        "menu.item.availability_changed",
        "menu_item",
        item.id,
        {"previous": previous, "current": item.is_available},
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(item)
    return item


def require_menu_item(db: Session, item_id: UUID, public: bool = False):
    item = db.get(MenuItem, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Menu item not found")

    if public:
        category = db.get(MenuCategory, item.category_id)
        if (
            not item.is_active
            or not item.is_available
            or category is None
            or not category.is_active
        ):
            raise HTTPException(status_code=404, detail="Menu item not found")

    return item


def validate_update_values(changes: dict, required_fields: set[str]):
    for field in required_fields:
        if field in changes and changes[field] is None:
            raise HTTPException(
                status_code=422,
                detail=field + " cannot be null",
            )


def ensure_unique_variant_name(db: Session, item_id: UUID, name: str, exclude_id=None):
    query = select(MenuItemVariant).where(
        MenuItemVariant.menu_item_id == item_id,
        func.lower(MenuItemVariant.name) == name.strip().lower(),
    )
    if exclude_id is not None:
        query = query.where(MenuItemVariant.id != exclude_id)
    if db.scalar(query):
        raise HTTPException(status_code=409, detail="Variant name already exists")


def ensure_unique_group_name(db: Session, item_id: UUID, name: str, exclude_id=None):
    query = select(MenuItemAddonGroup).where(
        MenuItemAddonGroup.menu_item_id == item_id,
        func.lower(MenuItemAddonGroup.name) == name.strip().lower(),
    )
    if exclude_id is not None:
        query = query.where(MenuItemAddonGroup.id != exclude_id)
    if db.scalar(query):
        raise HTTPException(status_code=409, detail="Add-on group name already exists")


def ensure_unique_addon_name(db: Session, group_id: UUID, name: str, exclude_id=None):
    query = select(MenuItemAddon).where(
        MenuItemAddon.group_id == group_id,
        func.lower(MenuItemAddon.name) == name.strip().lower(),
    )
    if exclude_id is not None:
        query = query.where(MenuItemAddon.id != exclude_id)
    if db.scalar(query):
        raise HTTPException(status_code=409, detail="Add-on name already exists")


def build_menu_configuration(db: Session, item_id: UUID, public: bool):
    item = require_menu_item(db, item_id, public=public)

    variant_query = select(MenuItemVariant).where(
        MenuItemVariant.menu_item_id == item.id
    )
    group_query = select(MenuItemAddonGroup).where(
        MenuItemAddonGroup.menu_item_id == item.id
    )

    if public:
        variant_query = variant_query.where(MenuItemVariant.is_available.is_(True))
        group_query = group_query.where(MenuItemAddonGroup.is_active.is_(True))

    variants = list(
        db.scalars(
            variant_query.order_by(
                MenuItemVariant.display_order,
                MenuItemVariant.name,
            )
        ).all()
    )
    groups = list(
        db.scalars(
            group_query.order_by(
                MenuItemAddonGroup.display_order,
                MenuItemAddonGroup.name,
            )
        ).all()
    )

    result_groups = []
    for group in groups:
        addon_query = select(MenuItemAddon).where(MenuItemAddon.group_id == group.id)
        if public:
            addon_query = addon_query.where(MenuItemAddon.is_available.is_(True))

        addons = list(
            db.scalars(
                addon_query.order_by(
                    MenuItemAddon.display_order,
                    MenuItemAddon.name,
                )
            ).all()
        )
        result_groups.append(
            {
                "id": group.id,
                "menu_item_id": group.menu_item_id,
                "name": group.name,
                "min_selections": group.min_selections,
                "max_selections": group.max_selections,
                "display_order": group.display_order,
                "is_active": group.is_active,
                "addons": addons,
            }
        )

    return {
        "item_id": item.id,
        "variants": variants,
        "addon_groups": result_groups,
    }


@router.get(
    "/items/{item_id}/configuration",
    response_model=MenuItemConfigurationResponse,
)
def get_public_menu_configuration(
    item_id: UUID,
    db: Session = Depends(get_db),
):
    return build_menu_configuration(db, item_id, public=True)


@router.get(
    "/management/items/{item_id}/configuration",
    response_model=MenuItemConfigurationResponse,
    dependencies=[Depends(require_permission("menu.read"))],
)
def get_management_menu_configuration(
    item_id: UUID,
    db: Session = Depends(get_db),
):
    return build_menu_configuration(db, item_id, public=False)


@router.post(
    "/items/{item_id}/variants",
    response_model=MenuItemVariantResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_menu_item_variant(
    item_id: UUID,
    payload: MenuItemVariantCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    item = require_menu_item(db, item_id)
    ensure_unique_variant_name(db, item.id, payload.name)

    variant = MenuItemVariant(
        menu_item_id=item.id,
        **payload.model_dump(),
    )
    db.add(variant)
    db.flush()
    record_audit(
        db,
        actor,
        "menu.variant.created",
        "menu_item_variant",
        variant.id,
        {"item_id": str(item.id), "name": variant.name, "price": str(variant.price)},
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(variant)
    return variant


@router.patch(
    "/variants/{variant_id}",
    response_model=MenuItemVariantResponse,
)
def update_menu_item_variant(
    variant_id: UUID,
    payload: MenuItemVariantUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    variant = db.get(MenuItemVariant, variant_id)
    if variant is None:
        raise HTTPException(status_code=404, detail="Variant not found")

    changes = payload.model_dump(exclude_unset=True)
    validate_update_values(changes, {"name", "price"})

    if "name" in changes:
        ensure_unique_variant_name(
            db, variant.menu_item_id, changes["name"], variant.id
        )

    for key, value in changes.items():
        setattr(variant, key, value)

    record_audit(
        db,
        actor,
        "menu.variant.updated",
        "menu_item_variant",
        variant.id,
        {key: str(value) for key, value in changes.items()},
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(variant)
    return variant


@router.post(
    "/items/{item_id}/addon-groups",
    response_model=MenuItemAddonGroupResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_menu_item_addon_group(
    item_id: UUID,
    payload: MenuItemAddonGroupCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    item = require_menu_item(db, item_id)

    if payload.max_selections < payload.min_selections:
        raise HTTPException(
            status_code=422,
            detail="max_selections cannot be less than min_selections",
        )

    ensure_unique_group_name(db, item.id, payload.name)
    group = MenuItemAddonGroup(
        menu_item_id=item.id,
        is_active=False,
        **payload.model_dump(),
    )
    db.add(group)
    db.flush()
    record_audit(
        db,
        actor,
        "menu.addon_group.created",
        "menu_item_addon_group",
        group.id,
        {
            "item_id": str(item.id),
            "name": group.name,
            "min_selections": group.min_selections,
            "max_selections": group.max_selections,
        },
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(group)
    return group


@router.patch(
    "/addon-groups/{group_id}",
    response_model=MenuItemAddonGroupResponse,
)
def update_menu_item_addon_group(
    group_id: UUID,
    payload: MenuItemAddonGroupUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    group = db.get(MenuItemAddonGroup, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Add-on group not found")

    changes = payload.model_dump(exclude_unset=True)
    validate_update_values(
        changes,
        {"name", "min_selections", "max_selections"},
    )

    next_min = changes.get("min_selections", group.min_selections)
    next_max = changes.get("max_selections", group.max_selections)
    next_active = changes.get("is_active", group.is_active)

    if next_max < next_min:
        raise HTTPException(
            status_code=422,
            detail="max_selections cannot be less than min_selections",
        )

    if next_active:
        available_count = db.scalar(
            select(func.count(MenuItemAddon.id)).where(
                MenuItemAddon.group_id == group.id,
                MenuItemAddon.is_available.is_(True),
            )
        )
        if available_count < next_min:
            raise HTTPException(
                status_code=409,
                detail="Add more available options before activating this group",
            )

    if "name" in changes:
        ensure_unique_group_name(db, group.menu_item_id, changes["name"], group.id)

    for key, value in changes.items():
        setattr(group, key, value)

    record_audit(
        db,
        actor,
        "menu.addon_group.updated",
        "menu_item_addon_group",
        group.id,
        {key: str(value) for key, value in changes.items()},
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(group)
    return group


@router.post(
    "/addon-groups/{group_id}/addons",
    response_model=MenuItemAddonResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_menu_item_addon(
    group_id: UUID,
    payload: MenuItemAddonCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    group = db.get(MenuItemAddonGroup, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Add-on group not found")

    ensure_unique_addon_name(db, group.id, payload.name)
    addon = MenuItemAddon(
        group_id=group.id,
        **payload.model_dump(),
    )
    db.add(addon)
    db.flush()
    record_audit(
        db,
        actor,
        "menu.addon.created",
        "menu_item_addon",
        addon.id,
        {
            "group_id": str(group.id),
            "name": addon.name,
            "price": str(addon.price),
        },
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(addon)
    return addon


@router.patch(
    "/addons/{addon_id}",
    response_model=MenuItemAddonResponse,
)
def update_menu_item_addon(
    addon_id: UUID,
    payload: MenuItemAddonUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("menu.manage")),
):
    addon = db.get(MenuItemAddon, addon_id)
    if addon is None:
        raise HTTPException(status_code=404, detail="Add-on not found")

    changes = payload.model_dump(exclude_unset=True)
    validate_update_values(changes, {"name", "price"})

    if "name" in changes:
        ensure_unique_addon_name(db, addon.group_id, changes["name"], addon.id)

    next_available = changes.get("is_available", addon.is_available)
    if not next_available:
        group = db.get(MenuItemAddonGroup, addon.group_id)
        if group is not None and group.is_active and group.min_selections > 0:
            available_count = db.scalar(
                select(func.count(MenuItemAddon.id)).where(
                    MenuItemAddon.group_id == group.id,
                    MenuItemAddon.is_available.is_(True),
                    MenuItemAddon.id != addon.id,
                )
            )
            if available_count < group.min_selections:
                raise HTTPException(
                    status_code=409,
                    detail="Group minimum would not be met",
                )

    for key, value in changes.items():
        setattr(addon, key, value)

    record_audit(
        db,
        actor,
        "menu.addon.updated",
        "menu_item_addon",
        addon.id,
        {key: str(value) for key, value in changes.items()},
        request,
    )
    db.commit()
    publish("menu.changed")
    db.refresh(addon)
    return addon
