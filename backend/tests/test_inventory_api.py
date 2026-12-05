from decimal import Decimal
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.dependencies import get_current_user
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.domain import (
    AuditLog,
    Ingredient,
    InventoryStock,
    Permission,
    Role,
    RolePermission,
    StockMovement,
    User,
)


@pytest.fixture
def inventory_client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    Base.metadata.create_all(engine)
    db = factory()

    role = Role(name="Inventory Test Role", description="Test", is_system=True)
    db.add(role)
    db.flush()
    permissions = {}
    for key in ("inventory.read", "inventory.manage"):
        permission = Permission(key=key, description="Test", category="inventory")
        db.add(permission)
        db.flush()
        db.add(RolePermission(role_id=role.id, permission_id=permission.id))
        permissions[key] = permission

    actor = User(
        username="inventory_tester",
        email="inventory@example.com",
        password_hash="unused",
        full_name="Inventory Tester",
        role_id=role.id,
        is_active=True,
        is_owner=True,
    )
    db.add(actor)
    db.commit()

    def override_db():
        with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: actor
    with TestClient(app) as client:
        yield client, factory, actor.id, role.id, permissions

    app.dependency_overrides.clear()
    db.close()
    Base.metadata.drop_all(engine)
    engine.dispose()


def test_create_ingredient_initializes_zero_stock_and_audit(inventory_client):
    client, factory, actor_id, _, _ = inventory_client
    response = client.post(
        "/api/v1/inventory/ingredients",
        json={
            "name": "  Paneer  ",
            "category": "Dairy",
            "base_unit": "g",
            "reorder_level": "500.000",
        },
    )
    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Paneer"
    assert body["base_unit"] == "G"
    assert body["on_hand_quantity"] == "0.000"
    assert body["reserved_quantity"] == "0.000"
    assert body["available_quantity"] == "0.000"

    with factory() as db:
        stock = db.scalar(
            select(InventoryStock).where(
                InventoryStock.ingredient_id == UUID(body["id"])
            )
        )
        audit = db.scalar(select(AuditLog).where(AuditLog.entity_id == body["id"]))
        assert stock is not None
        assert audit is not None
        assert audit.actor_user_id == actor_id


def test_duplicate_ingredient_name_is_case_insensitive(inventory_client):
    client, *_ = inventory_client
    first = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Tomato", "base_unit": "G"},
    )
    assert first.status_code == 201
    duplicate = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "tomato", "base_unit": "G"},
    )
    assert duplicate.status_code == 409


def test_database_enforces_case_insensitive_ingredient_name_uniqueness(
    inventory_client,
):
    _, factory, *_ = inventory_client
    with factory() as db:
        db.add(Ingredient(name="Onion", base_unit="G"))
        db.commit()

    with factory() as db:
        db.add(Ingredient(name="ONION", base_unit="G"))
        with pytest.raises(IntegrityError):
            db.commit()


def test_empty_ingredient_patch_is_rejected_without_audit(inventory_client):
    client, factory, *_ = inventory_client
    created = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Garlic", "base_unit": "G"},
    )
    ingredient_id = created.json()["id"]

    response = client.patch(
        f"/api/v1/inventory/ingredients/{ingredient_id}",
        json={},
    )
    assert response.status_code == 422

    with factory() as db:
        audit_count = (
            db.query(AuditLog)
            .filter_by(
                entity_id=ingredient_id,
                action="inventory.ingredient.updated",
            )
            .count()
        )
        assert audit_count == 0


def test_list_ingredients_filters_and_reports_stock(inventory_client):
    client, factory, *_ = inventory_client
    created = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Olive Oil", "category": "Oils", "base_unit": "ML"},
    )
    assert created.status_code == 201
    ingredient_id = UUID(created.json()["id"])

    with factory() as db:
        stock = db.scalar(
            select(InventoryStock).where(InventoryStock.ingredient_id == ingredient_id)
        )
        stock.on_hand_quantity = Decimal("1200.000")
        stock.reserved_quantity = Decimal("200.000")
        db.commit()

    response = client.get("/api/v1/inventory/ingredients?q=olive&category=oils")
    assert response.status_code == 200
    assert len(response.json()) == 1
    assert response.json()[0]["available_quantity"] == "1000.000"


def test_update_ingredient_and_reject_unit_change_after_stock_activity(
    inventory_client,
):
    client, factory, *_ = inventory_client
    created = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Rice", "base_unit": "G"},
    )
    ingredient_id = UUID(created.json()["id"])

    updated = client.patch(
        f"/api/v1/inventory/ingredients/{ingredient_id}",
        json={"reorder_level": "2500.000", "category": "Grains"},
    )
    assert updated.status_code == 200
    assert updated.json()["reorder_level"] == "2500.000"

    with factory() as db:
        ingredient = db.get(Ingredient, ingredient_id)
        db.add(
            StockMovement(
                ingredient_id=ingredient.id,
                movement_type="PURCHASE_RECEIPT",
                quantity=Decimal("1000.000"),
            )
        )
        db.commit()

    rejected = client.patch(
        f"/api/v1/inventory/ingredients/{ingredient_id}",
        json={"base_unit": "PIECE"},
    )
    assert rejected.status_code == 409


def test_deactivate_ingredient_preserves_record(inventory_client):
    client, factory, *_ = inventory_client
    created = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Coriander", "base_unit": "G"},
    )
    ingredient_id = UUID(created.json()["id"])
    response = client.patch(
        f"/api/v1/inventory/ingredients/{ingredient_id}",
        json={"is_active": False},
    )
    assert response.status_code == 200
    assert response.json()["is_active"] is False

    with factory() as db:
        assert db.get(Ingredient, ingredient_id) is not None


def test_inventory_write_requires_manage_permission(inventory_client):
    client, factory, _, role_id, permissions = inventory_client
    with factory() as db:
        db.query(RolePermission).filter_by(
            role_id=role_id,
            permission_id=permissions["inventory.manage"].id,
        ).delete(synchronize_session=False)
        db.commit()

    response = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Restricted", "base_unit": "G"},
    )
    assert response.status_code == 403


def _create_recipe_test_menu_item(factory, name="Paneer Tikka"):
    from decimal import Decimal

    from app.models.domain import MenuCategory, MenuItem

    with factory() as db:
        category = db.scalar(
            select(MenuCategory).where(MenuCategory.name == "Test Category")
        )
        if category is None:
            category = MenuCategory(
                name="Test Category", display_order=0, is_active=True
            )
            db.add(category)
            db.flush()
        item = MenuItem(
            category_id=category.id,
            name=name,
            price=Decimal("250.00"),
            is_available=True,
            is_active=True,
        )
        db.add(item)
        db.commit()
        return item.id


def test_create_recipe_with_ingredients_and_audit(inventory_client):
    client, factory, actor_id, *_ = inventory_client
    menu_id = _create_recipe_test_menu_item(factory)
    ingredient = client.post(
        "/api/v1/inventory/ingredients", json={"name": "Paneer", "base_unit": "G"}
    ).json()
    response = client.post(
        "/api/v1/inventory/recipes",
        json={
            "menu_item_id": str(menu_id),
            "instructions": " Grill until golden ",
            "ingredients": [{"ingredient_id": ingredient["id"], "quantity": "180"}],
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["menu_item_name"] == "Paneer Tikka"
    assert body["instructions"] == "Grill until golden"
    assert body["ingredients"][0]["base_unit"] == "G"
    assert body["ingredients"][0]["quantity"] == "180.000"
    with factory() as db:
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.entity_id == body["id"],
                AuditLog.action == "inventory.recipe.created",
            )
        )
        assert audit is not None and audit.actor_user_id == actor_id


def test_recipe_duplicate_menu_item_and_duplicate_lines_are_rejected(inventory_client):
    client, factory, *_ = inventory_client
    menu_id = _create_recipe_test_menu_item(factory)
    ingredient = client.post(
        "/api/v1/inventory/ingredients", json={"name": "Tomato", "base_unit": "G"}
    ).json()
    payload = {
        "menu_item_id": str(menu_id),
        "ingredients": [{"ingredient_id": ingredient["id"], "quantity": "20"}],
    }
    assert client.post("/api/v1/inventory/recipes", json=payload).status_code == 201
    assert client.post("/api/v1/inventory/recipes", json=payload).status_code == 409
    other_menu = _create_recipe_test_menu_item(factory, "Tomato Soup")
    duplicate = {
        "menu_item_id": str(other_menu),
        "ingredients": [
            {"ingredient_id": ingredient["id"], "quantity": "20"},
            {"ingredient_id": ingredient["id"], "quantity": "30"},
        ],
    }
    assert client.post("/api/v1/inventory/recipes", json=duplicate).status_code == 422


def test_recipe_rejects_inactive_ingredient(inventory_client):
    client, factory, *_ = inventory_client
    menu_id = _create_recipe_test_menu_item(factory)
    ingredient = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Inactive Stock", "base_unit": "G"},
    ).json()
    client.patch(
        f"/api/v1/inventory/ingredients/{ingredient['id']}", json={"is_active": False}
    )
    response = client.post(
        "/api/v1/inventory/recipes",
        json={
            "menu_item_id": str(menu_id),
            "ingredients": [{"ingredient_id": ingredient["id"], "quantity": "10"}],
        },
    )
    assert response.status_code == 422


def test_recipe_ingredient_crud_and_recipe_deactivation(inventory_client):
    client, factory, *_ = inventory_client
    menu_id = _create_recipe_test_menu_item(factory)
    flour = client.post(
        "/api/v1/inventory/ingredients", json={"name": "Flour", "base_unit": "G"}
    ).json()
    oil = client.post(
        "/api/v1/inventory/ingredients", json={"name": "Oil", "base_unit": "ML"}
    ).json()
    created = client.post(
        "/api/v1/inventory/recipes",
        json={
            "menu_item_id": str(menu_id),
            "ingredients": [{"ingredient_id": flour["id"], "quantity": "100"}],
        },
    )
    assert created.status_code == 201, created.text
    recipe_id = created.json()["id"]
    added = client.post(
        f"/api/v1/inventory/recipes/{recipe_id}/ingredients",
        json={"ingredient_id": oil["id"], "quantity": "15"},
    )
    assert added.status_code == 201, added.text
    line_id = added.json()["id"]
    changed = client.patch(
        f"/api/v1/inventory/recipes/{recipe_id}/ingredients/{line_id}",
        json={"quantity": "25"},
    )
    assert changed.status_code == 200 and changed.json()["quantity"] == "25.000"
    detail = client.get(f"/api/v1/inventory/recipes/{recipe_id}").json()
    assert len(detail["ingredients"]) == 2
    assert (
        client.delete(
            f"/api/v1/inventory/recipes/{recipe_id}/ingredients/{line_id}"
        ).status_code
        == 204
    )
    disabled = client.patch(
        f"/api/v1/inventory/recipes/{recipe_id}", json={"is_active": False}
    )
    assert disabled.status_code == 200 and disabled.json()["is_active"] is False


def test_recipe_list_filters_and_empty_patch(inventory_client):
    client, factory, *_ = inventory_client
    menu_id = _create_recipe_test_menu_item(factory)
    ingredient = client.post(
        "/api/v1/inventory/ingredients", json={"name": "Cheese", "base_unit": "G"}
    ).json()
    created = client.post(
        "/api/v1/inventory/recipes",
        json={
            "menu_item_id": str(menu_id),
            "ingredients": [{"ingredient_id": ingredient["id"], "quantity": "50"}],
        },
    )
    recipe_id = created.json()["id"]
    result = client.get("/api/v1/inventory/recipes?q=Paneer")
    assert result.status_code == 200 and len(result.json()) == 1
    assert (
        client.patch(f"/api/v1/inventory/recipes/{recipe_id}", json={}).status_code
        == 422
    )


def test_recipe_write_requires_inventory_manage(inventory_client):
    client, factory, _, role_id, permissions = inventory_client
    menu_id = _create_recipe_test_menu_item(factory)
    ingredient = client.post(
        "/api/v1/inventory/ingredients", json={"name": "Salt", "base_unit": "G"}
    ).json()
    with factory() as db:
        db.query(RolePermission).filter(
            RolePermission.role_id == role_id,
            RolePermission.permission_id == permissions["inventory.manage"].id,
        ).delete()
        db.commit()
    response = client.post(
        "/api/v1/inventory/recipes",
        json={
            "menu_item_id": str(menu_id),
            "ingredients": [{"ingredient_id": ingredient["id"], "quantity": "5"}],
        },
    )
    assert response.status_code == 403


def test_recipe_update_rejects_null_is_active(inventory_client):
    client, factory, *_ = inventory_client
    menu_id = _create_recipe_test_menu_item(factory)
    ingredient = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Null Guard Ingredient", "base_unit": "G"},
    ).json()
    created = client.post(
        "/api/v1/inventory/recipes",
        json={
            "menu_item_id": str(menu_id),
            "ingredients": [{"ingredient_id": ingredient["id"], "quantity": "10"}],
        },
    )
    assert created.status_code == 201, created.text
    response = client.patch(
        f"/api/v1/inventory/recipes/{created.json()['id']}",
        json={"is_active": None},
    )
    assert response.status_code == 422


def test_active_recipe_cannot_remove_final_ingredient(inventory_client):
    client, factory, *_ = inventory_client
    menu_id = _create_recipe_test_menu_item(factory)
    ingredient = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Final Ingredient Guard", "base_unit": "G"},
    ).json()
    created = client.post(
        "/api/v1/inventory/recipes",
        json={
            "menu_item_id": str(menu_id),
            "ingredients": [{"ingredient_id": ingredient["id"], "quantity": "10"}],
        },
    )
    assert created.status_code == 201, created.text
    recipe_id = created.json()["id"]
    line_id = created.json()["ingredients"][0]["id"]
    response = client.delete(
        f"/api/v1/inventory/recipes/{recipe_id}/ingredients/{line_id}"
    )
    assert response.status_code == 409
    detail = client.get(f"/api/v1/inventory/recipes/{recipe_id}").json()
    assert len(detail["ingredients"]) == 1


def test_inactive_recipe_can_remove_final_ingredient(inventory_client):
    client, factory, *_ = inventory_client
    menu_id = _create_recipe_test_menu_item(factory)
    ingredient = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Inactive Recipe Ingredient", "base_unit": "G"},
    ).json()
    created = client.post(
        "/api/v1/inventory/recipes",
        json={
            "menu_item_id": str(menu_id),
            "ingredients": [{"ingredient_id": ingredient["id"], "quantity": "10"}],
        },
    )
    assert created.status_code == 201, created.text
    recipe_id = created.json()["id"]
    line_id = created.json()["ingredients"][0]["id"]
    deactivated = client.patch(
        f"/api/v1/inventory/recipes/{recipe_id}",
        json={"is_active": False},
    )
    assert deactivated.status_code == 200
    removed = client.delete(
        f"/api/v1/inventory/recipes/{recipe_id}/ingredients/{line_id}"
    )
    assert removed.status_code == 204
    detail = client.get(f"/api/v1/inventory/recipes/{recipe_id}")
    assert detail.status_code == 200
    assert detail.json()["ingredients"] == []


def test_purchase_receipt_updates_stock_and_records_ledger_and_audit(inventory_client):
    client, factory, actor_id, *_ = inventory_client
    ingredient = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Receipt Flour", "base_unit": "G"},
    ).json()
    response = client.post(
        "/api/v1/inventory/movements",
        json={
            "ingredient_id": ingredient["id"],
            "movement_type": "PURCHASE_RECEIPT",
            "quantity": "2500.500",
            "reference_type": "SUPPLIER_INVOICE",
            "notes": "Initial delivery",
        },
    )
    assert response.status_code == 201, response.text
    assert response.json()["quantity"] == "2500.500"
    assert response.json()["created_by"] == str(actor_id)
    current = client.get(f"/api/v1/inventory/ingredients/{ingredient['id']}").json()
    assert current["on_hand_quantity"] == "2500.500"
    assert current["available_quantity"] == "2500.500"

    with factory() as db:
        movement = db.scalar(
            select(StockMovement).where(
                StockMovement.ingredient_id == UUID(ingredient["id"])
            )
        )
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.entity_id == str(movement.id),
                AuditLog.action == "inventory.stock_movement.created",
            )
        )
        assert movement is not None
        assert audit is not None
        assert audit.actor_user_id == actor_id


def test_wastage_and_signed_adjustments_update_stock(inventory_client):
    client, *_ = inventory_client
    ingredient = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Movement Sugar", "base_unit": "G"},
    ).json()
    receipt = client.post(
        "/api/v1/inventory/movements",
        json={
            "ingredient_id": ingredient["id"],
            "movement_type": "PURCHASE_RECEIPT",
            "quantity": "1000",
        },
    )
    assert receipt.status_code == 201, receipt.text
    wastage = client.post(
        "/api/v1/inventory/movements",
        json={
            "ingredient_id": ingredient["id"],
            "movement_type": "WASTAGE",
            "quantity": "-100",
            "notes": "Spillage",
        },
    )
    assert wastage.status_code == 201, wastage.text
    increase = client.post(
        "/api/v1/inventory/movements",
        json={
            "ingredient_id": ingredient["id"],
            "movement_type": "ADJUSTMENT",
            "quantity": "50",
            "notes": "Count correction",
        },
    )
    assert increase.status_code == 201, increase.text
    decrease = client.post(
        "/api/v1/inventory/movements",
        json={
            "ingredient_id": ingredient["id"],
            "movement_type": "ADJUSTMENT",
            "quantity": "-25",
            "notes": "Damaged stock correction",
        },
    )
    assert decrease.status_code == 201, decrease.text
    current = client.get(f"/api/v1/inventory/ingredients/{ingredient['id']}").json()
    assert current["on_hand_quantity"] == "925.000"


def test_movement_sign_validation_and_zero_quantity(inventory_client):
    client, *_ = inventory_client
    ingredient = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Movement Validation", "base_unit": "G"},
    ).json()
    for movement_type, quantity in (
        ("PURCHASE_RECEIPT", "-1"),
        ("WASTAGE", "1"),
        ("ADJUSTMENT", "0"),
    ):
        response = client.post(
            "/api/v1/inventory/movements",
            json={
                "ingredient_id": ingredient["id"],
                "movement_type": movement_type,
                "quantity": quantity,
            },
        )
        assert response.status_code == 422


def test_movement_cannot_reduce_stock_below_reserved_quantity(inventory_client):
    client, factory, *_ = inventory_client
    ingredient = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Reserved Movement", "base_unit": "G"},
    ).json()
    with factory() as db:
        stock = db.scalar(
            select(InventoryStock).where(
                InventoryStock.ingredient_id == UUID(ingredient["id"])
            )
        )
        stock.on_hand_quantity = Decimal("100")
        stock.reserved_quantity = Decimal("30")
        db.commit()
    response = client.post(
        "/api/v1/inventory/movements",
        json={
            "ingredient_id": ingredient["id"],
            "movement_type": "WASTAGE",
            "quantity": "-71",
        },
    )
    assert response.status_code == 409
    current = client.get(f"/api/v1/inventory/ingredients/{ingredient['id']}").json()
    assert current["on_hand_quantity"] == "100.000"
    assert current["reserved_quantity"] == "30.000"


def test_movement_history_filters_and_paginates(inventory_client):
    client, *_ = inventory_client
    first = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "History Flour", "base_unit": "G"},
    ).json()
    second = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "History Oil", "base_unit": "ML"},
    ).json()
    for ingredient_id, movement_type, quantity in (
        (first["id"], "PURCHASE_RECEIPT", "500"),
        (first["id"], "WASTAGE", "-20"),
        (second["id"], "PURCHASE_RECEIPT", "1000"),
    ):
        result = client.post(
            "/api/v1/inventory/movements",
            json={
                "ingredient_id": ingredient_id,
                "movement_type": movement_type,
                "quantity": quantity,
            },
        )
        assert result.status_code == 201, result.text
    filtered = client.get(
        "/api/v1/inventory/movements",
        params={"ingredient_id": first["id"], "movement_type": "PURCHASE_RECEIPT"},
    )
    assert filtered.status_code == 200
    assert len(filtered.json()) == 1
    assert filtered.json()[0]["ingredient_name"] == "History Flour"
    page = client.get("/api/v1/inventory/movements?limit=1&skip=1")
    assert page.status_code == 200
    assert len(page.json()) == 1


def test_movement_history_rejects_reversed_date_range(inventory_client):
    client, *_ = inventory_client
    response = client.get(
        "/api/v1/inventory/movements",
        params={
            "created_from": "2026-12-02T00:00:00",
            "created_to": "2026-12-01T00:00:00",
        },
    )
    assert response.status_code == 422


def test_movement_write_requires_inventory_manage(inventory_client):
    client, factory, _, role_id, permissions = inventory_client
    ingredient = client.post(
        "/api/v1/inventory/ingredients",
        json={"name": "Restricted Movement", "base_unit": "G"},
    ).json()
    with factory() as db:
        db.query(RolePermission).filter(
            RolePermission.role_id == role_id,
            RolePermission.permission_id == permissions["inventory.manage"].id,
        ).delete()
        db.commit()
    response = client.post(
        "/api/v1/inventory/movements",
        json={
            "ingredient_id": ingredient["id"],
            "movement_type": "PURCHASE_RECEIPT",
            "quantity": "100",
        },
    )
    assert response.status_code == 403


def test_movement_history_requires_inventory_read(inventory_client):
    client, factory, _, role_id, permissions = inventory_client
    with factory() as db:
        db.query(RolePermission).filter(
            RolePermission.role_id == role_id,
            RolePermission.permission_id == permissions["inventory.read"].id,
        ).delete()
        db.commit()
    response = client.get("/api/v1/inventory/movements")
    assert response.status_code == 403
