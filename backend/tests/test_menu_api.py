import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.dependencies import get_current_user
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.domain import AuditLog, Permission, Role, RolePermission, User


@pytest.fixture
def client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSession = sessionmaker(bind=engine, expire_on_commit=False)
    Base.metadata.create_all(engine)
    db = TestingSession()
    role = Role(name="Menu Test Role", description="Test", is_system=True)
    db.add(role)
    db.flush()

    permission = Permission(
        key="menu.manage",
        description="Manage menu categories and items",
        category="menu",
    )
    db.add(permission)
    db.flush()

    db.add(
        RolePermission(
            role_id=role.id,
            permission_id=permission.id,
        )
    )
    db.flush()

    read_permission = Permission(
        key="menu.read",
        description="Read menu categories and items",
        category="menu",
    )
    db.add(read_permission)
    db.flush()
    db.add(
        RolePermission(
            role_id=role.id,
            permission_id=read_permission.id,
        )
    )
    db.flush()

    user = User(
        username="menu_tester",
        email="menu@example.com",
        password_hash="not-used",
        full_name="Menu Tester",
        role_id=role.id,
        is_active=True,
        is_owner=True,
    )
    db.add(user)
    db.commit()

    def override_db():
        with TestingSession() as session:
            yield session

    def override_user():
        return user

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_user
    app.state.menu_test_db = db
    app.state.menu_test_role_id = role.id
    app.state.menu_test_permission_id = permission.id

    with TestClient(app) as test_client:
        yield test_client

    app.dependency_overrides.clear()
    db.close()
    Base.metadata.drop_all(engine)
    engine.dispose()


def test_create_and_list_category(client):
    response = client.post(
        "/api/v1/menu/categories",
        json={"name": "Starters", "description": "Small plates"},
    )
    assert response.status_code == 201
    category_id = response.json()["id"]
    listed = client.get("/api/v1/menu/categories")
    assert listed.status_code == 200
    assert listed.json()[0]["id"] == category_id


def test_duplicate_category_rejected(client):
    payload = {"name": "Desserts"}
    assert client.post("/api/v1/menu/categories", json=payload).status_code == 201
    duplicate = client.post("/api/v1/menu/categories", json={"name": "desserts"})
    assert duplicate.status_code == 409


def test_item_create_list_and_availability(client):
    category = client.post(
        "/api/v1/menu/categories", json={"name": "Main Course"}
    ).json()
    response = client.post(
        "/api/v1/menu/items",
        json={
            "category_id": category["id"],
            "name": "Paneer Curry",
            "price": "220.00",
        },
    )
    assert response.status_code == 201
    item_id = response.json()["id"]
    assert client.get("/api/v1/menu/items").json()[0]["id"] == item_id

    unavailable = client.patch(
        f"/api/v1/menu/items/{item_id}/availability",
        json={"is_available": False},
    )
    assert unavailable.status_code == 200
    assert client.get("/api/v1/menu/items").json() == []
    # Public menu must never expose unavailable items.
    assert client.get("/api/v1/menu/items?include_unavailable=true").json() == []


def test_inactive_category_hides_items(client):
    category = client.post("/api/v1/menu/categories", json={"name": "Drinks"}).json()
    client.post(
        "/api/v1/menu/items",
        json={
            "category_id": category["id"],
            "name": "Lime Soda",
            "price": "60.00",
        },
    )
    category_id = category["id"]
    client.patch(
        f"/api/v1/menu/categories/{category_id}",
        json={"is_active": False},
    )
    assert client.get("/api/v1/menu/items").json() == []


def test_category_with_items_cannot_be_deleted(client):
    category = client.post("/api/v1/menu/categories", json={"name": "Snacks"}).json()
    client.post(
        "/api/v1/menu/items",
        json={
            "category_id": category["id"],
            "name": "Fries",
            "price": "90.00",
        },
    )
    category_id = category["id"]
    response = client.delete(f"/api/v1/menu/categories/{category_id}")
    assert response.status_code == 409


def test_negative_price_rejected(client):
    category = client.post("/api/v1/menu/categories", json={"name": "Beverages"}).json()
    response = client.post(
        "/api/v1/menu/items",
        json={
            "category_id": category["id"],
            "name": "Tea",
            "price": "-10.00",
        },
    )
    assert response.status_code == 422


def test_menu_write_without_permission_is_forbidden(client):
    db = client.app.state.menu_test_db
    db.query(RolePermission).filter_by(
        role_id=client.app.state.menu_test_role_id,
        permission_id=client.app.state.menu_test_permission_id,
    ).delete(synchronize_session=False)
    db.commit()

    response = client.post(
        "/api/v1/menu/categories",
        json={"name": "Restricted Category"},
    )
    assert response.status_code == 403


def test_category_creation_is_audited(client):
    response = client.post(
        "/api/v1/menu/categories",
        json={"name": "Audit Test"},
    )
    assert response.status_code == 201

    db = client.app.state.menu_test_db
    records = (
        db.query(AuditLog)
        .filter_by(
            action="menu.category.created",
            entity_type="menu_category",
            entity_id=response.json()["id"],
        )
        .all()
    )

    assert len(records) == 1
    assert records[0].details["name"] == "Audit Test"


def create_test_menu_item(client):
    category = client.post(
        "/api/v1/menu/categories",
        json={"name": "Options Test Category"},
    )
    assert category.status_code == 201

    item = client.post(
        "/api/v1/menu/items",
        json={
            "category_id": category.json()["id"],
            "name": "Options Test Item",
            "price": "100.00",
        },
    )
    assert item.status_code == 201
    return item.json()["id"]


def test_variant_and_nested_addon_configuration(client):
    item_id = create_test_menu_item(client)

    variant = client.post(
        f"/api/v1/menu/items/{item_id}/variants",
        json={"name": "Large", "price": "140.00"},
    )
    assert variant.status_code == 201

    group = client.post(
        f"/api/v1/menu/items/{item_id}/addon-groups",
        json={
            "name": "Extra toppings",
            "min_selections": 1,
            "max_selections": 2,
        },
    )
    assert group.status_code == 201
    assert group.json()["is_active"] is False

    addon = client.post(
        f"/api/v1/menu/addon-groups/{group.json()['id']}/addons",
        json={"name": "Cheese", "price": "25.00"},
    )
    assert addon.status_code == 201

    activated = client.patch(
        f"/api/v1/menu/addon-groups/{group.json()['id']}",
        json={"is_active": True},
    )
    assert activated.status_code == 200
    assert activated.json()["is_active"] is True

    configuration = client.get(f"/api/v1/menu/items/{item_id}/configuration")
    assert configuration.status_code == 200

    data = configuration.json()
    assert len(data["variants"]) == 1
    assert data["variants"][0]["name"] == "Large"
    assert len(data["addon_groups"]) == 1
    assert data["addon_groups"][0]["name"] == "Extra toppings"
    assert len(data["addon_groups"][0]["addons"]) == 1
    assert data["addon_groups"][0]["addons"][0]["name"] == "Cheese"


def test_addon_group_cannot_activate_without_minimum_options(client):
    item_id = create_test_menu_item(client)

    group = client.post(
        f"/api/v1/menu/items/{item_id}/addon-groups",
        json={
            "name": "Required extras",
            "min_selections": 1,
            "max_selections": 2,
        },
    )
    assert group.status_code == 201

    group_id = group.json()["id"]
    rejected = client.patch(
        f"/api/v1/menu/addon-groups/{group_id}",
        json={"is_active": True},
    )
    assert rejected.status_code == 409

    addon = client.post(
        f"/api/v1/menu/addon-groups/{group_id}/addons",
        json={"name": "Sauce", "price": "10.00"},
    )
    assert addon.status_code == 201

    activated = client.patch(
        f"/api/v1/menu/addon-groups/{group_id}",
        json={"is_active": True},
    )
    assert activated.status_code == 200
    assert activated.json()["is_active"] is True


def test_unavailable_addon_cannot_break_active_group_minimum(client):
    item_id = create_test_menu_item(client)

    group = client.post(
        f"/api/v1/menu/items/{item_id}/addon-groups",
        json={
            "name": "Mandatory extra",
            "min_selections": 1,
            "max_selections": 1,
        },
    ).json()

    addon = client.post(
        f"/api/v1/menu/addon-groups/{group['id']}/addons",
        json={"name": "Dip", "price": "15.00"},
    )
    assert addon.status_code == 201

    activated = client.patch(
        f"/api/v1/menu/addon-groups/{group['id']}",
        json={"is_active": True},
    )
    assert activated.status_code == 200

    rejected = client.patch(
        f"/api/v1/menu/addons/{addon.json()['id']}",
        json={"is_available": False},
    )
    assert rejected.status_code == 409


def test_duplicate_variant_name_is_case_insensitive(client):
    item_id = create_test_menu_item(client)

    first = client.post(
        f"/api/v1/menu/items/{item_id}/variants",
        json={"name": "Regular", "price": "100.00"},
    )
    assert first.status_code == 201

    duplicate = client.post(
        f"/api/v1/menu/items/{item_id}/variants",
        json={"name": "regular", "price": "120.00"},
    )
    assert duplicate.status_code == 409


def test_variant_and_addon_creation_are_audited(client):
    item_id = create_test_menu_item(client)

    variant = client.post(
        f"/api/v1/menu/items/{item_id}/variants",
        json={"name": "Small", "price": "80.00"},
    )
    group = client.post(
        f"/api/v1/menu/items/{item_id}/addon-groups",
        json={"name": "Extras"},
    )
    assert variant.status_code == 201
    assert group.status_code == 201

    addon = client.post(
        f"/api/v1/menu/addon-groups/{group.json()['id']}/addons",
        json={"name": "Chilli", "price": "5.00"},
    )
    assert addon.status_code == 201

    db = client.app.state.menu_test_db
    actions = {record.action for record in db.query(AuditLog).all()}
    assert "menu.variant.created" in actions
    assert "menu.addon_group.created" in actions
    assert "menu.addon.created" in actions


def test_menu_pagination_for_public_and_management_lists(client):
    categories = []
    for name in ("Pagination Alpha", "Pagination Beta"):
        response = client.post(
            "/api/v1/menu/categories",
            json={"name": name},
        )
        assert response.status_code == 201, response.text
        categories.append(response.json())

    for index, category in enumerate(categories):
        response = client.post(
            "/api/v1/menu/items",
            json={
                "category_id": category["id"],
                "name": f"Pagination Item {index}",
                "price": "50.00",
            },
        )
        assert response.status_code == 201, response.text

    endpoints = (
        "/api/v1/menu/categories",
        "/api/v1/menu/management/categories",
        "/api/v1/menu/items",
        "/api/v1/menu/management/items",
    )

    for endpoint in endpoints:
        first = client.get(f"{endpoint}?skip=0&limit=1")
        second = client.get(f"{endpoint}?skip=1&limit=1")

        assert first.status_code == 200, first.text
        assert second.status_code == 200, second.text
        assert len(first.json()) == 1
        assert len(second.json()) == 1
        assert first.json()[0]["id"] != second.json()[0]["id"]
