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
