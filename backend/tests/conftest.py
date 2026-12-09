from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.dependencies import get_current_user
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.domain import (
    DiningTable,
    Ingredient,
    InventoryStock,
    MenuCategory,
    MenuItem,
    Permission,
    Recipe,
    RecipeIngredient,
    Role,
    RolePermission,
    TableSession,
    User,
)


@pytest.fixture
def order_client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    Base.metadata.create_all(engine)
    db = factory()

    role = Role(name="Order Test Role", description="Test", is_system=True)
    db.add(role)
    db.flush()
    for key in (
        "orders.create",
        "orders.read",
        "orders.update",
        "orders.discount",
        "kitchen.read",
        "kitchen.update",
        "orders.cancel",
        "bills.create",
        "bills.read",
        "bills.discount",
        "payments.read",
        "payments.record",
        "payments.refund",
    ):
        permission = Permission(key=key, description="Test", category="orders")
        db.add(permission)
        db.flush()
        db.add(RolePermission(role_id=role.id, permission_id=permission.id))

    actor = User(
        username="order_tester",
        email="order@example.com",
        password_hash="unused",
        full_name="Order Tester",
        role_id=role.id,
        is_active=True,
        is_owner=True,
    )
    category = MenuCategory(name="Order Test Menu", is_active=True)
    db.add_all([actor, category])
    db.flush()
    item = MenuItem(
        category_id=category.id,
        name="Test Burger",
        price=Decimal("100.00"),
        is_active=True,
        is_available=True,
    )
    table = DiningTable(
        table_number="O-01",
        capacity=4,
        status="OCCUPIED",
        is_active=True,
    )
    db.add_all([item, table])
    db.flush()
    ingredient = Ingredient(
        name="Order Fixture Ingredient",
        base_unit="G",
        reorder_level=Decimal("0"),
        is_active=True,
    )
    db.add(ingredient)
    db.flush()
    stock = InventoryStock(
        ingredient_id=ingredient.id,
        on_hand_quantity=Decimal("10000"),
        reserved_quantity=Decimal("0"),
    )
    recipe = Recipe(menu_item_id=item.id, instructions="Test recipe", is_active=True)
    db.add_all([stock, recipe])
    db.flush()
    db.add(
        RecipeIngredient(
            recipe_id=recipe.id,
            ingredient_id=ingredient.id,
            quantity=Decimal("100"),
        )
    )
    table_session = TableSession(table_id=table.id, opened_by=actor.id, status="OPEN")
    db.add(table_session)
    db.commit()

    def override_db():
        with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: actor
    with TestClient(app) as client:
        yield client, factory, item.id, table_session.id
    app.dependency_overrides.clear()
    db.close()
    Base.metadata.drop_all(engine)
    engine.dispose()
