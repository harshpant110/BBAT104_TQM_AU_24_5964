from decimal import Decimal

import pytest
from sqlalchemy import select

from app.api.dependencies import get_current_user
from app.main import app

from app.models.domain import (
    AuditLog,
    MenuItem,
    MenuItemAddon,
    MenuItemAddonGroup,
    MenuItemVariant,
    OrderItem,
)


def test_create_takeaway_order_with_price_snapshot(order_client):
    client, factory, item_id, session_id = order_client
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(item_id), "quantity": 2}],
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["status"] == "PLACED"
    assert body["subtotal"] == "200.00"
    assert body["items"][0]["item_name"] == "Test Burger"
    assert body["items"][0]["configuration"]["base_price"] == "100.00"
    with factory() as db:
        stored = db.scalar(
            select(OrderItem).where(
                OrderItem.order_id == __import__("uuid").UUID(body["id"])
            )
        )
        assert stored.unit_price == Decimal("100.00")
        assert (
            db.scalar(select(AuditLog).where(AuditLog.entity_type == "order"))
            is not None
        )


def test_dine_in_order_requires_open_session(order_client):
    client, factory, item_id, session_id = order_client
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "DINE_IN",
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert response.status_code == 422


def test_dine_in_order_uses_open_session(order_client):
    client, factory, item_id, session_id = order_client
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "DINE_IN",
            "table_session_id": str(session_id),
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert response.status_code == 201, response.text
    assert response.json()["table_session_id"] == str(session_id)


def test_unavailable_menu_item_is_rejected(order_client):
    client, factory, item_id, session_id = order_client
    with factory() as db:
        item = db.get(MenuItem, item_id)
        item.is_available = False
        db.commit()
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert response.status_code == 409


def test_variant_and_addon_prices_are_snapshotted(order_client):
    client, factory, item_id, session_id = order_client
    with factory() as db:
        variant = MenuItemVariant(
            menu_item_id=item_id,
            name="Large",
            price=Decimal("30.00"),
            is_available=True,
        )
        group = MenuItemAddonGroup(
            menu_item_id=item_id,
            name="Extras",
            min_selections=1,
            max_selections=2,
            is_active=True,
        )
        db.add_all([variant, group])
        db.flush()
        addon = MenuItemAddon(
            group_id=group.id,
            name="Cheese",
            price=Decimal("20.00"),
            is_available=True,
        )
        db.add(addon)
        db.commit()
        variant_id = variant.id
        addon_id = addon.id
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [
                {
                    "menu_item_id": str(item_id),
                    "quantity": 1,
                    "variant_id": str(variant_id),
                    "addon_ids": [str(addon_id)],
                }
            ],
        },
    )
    assert response.status_code == 201, response.text
    assert response.json()["items"][0]["unit_price"] == "150.00"
    assert response.json()["subtotal"] == "150.00"
    assert response.json()["items"][0]["configuration"]["variant"]["name"] == "Large"
    assert len(response.json()["items"][0]["configuration"]["addons"]) == 1


def test_addon_group_minimum_selection_is_enforced(order_client):
    client, factory, item_id, session_id = order_client
    with factory() as db:
        group = MenuItemAddonGroup(
            menu_item_id=item_id,
            name="Required",
            min_selections=1,
            max_selections=1,
            is_active=True,
        )
        db.add(group)
        db.commit()
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert response.status_code == 422


def test_invalid_order_type_is_rejected(order_client):
    client, factory, item_id, session_id = order_client
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "DELIVERY",
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert response.status_code == 422


def test_order_reserves_recipe_stock_atomically(order_client):
    from uuid import UUID

    from app.models.domain import InventoryStock, StockReservation

    client, factory, item_id, _ = order_client
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(item_id), "quantity": 2}],
        },
    )
    assert response.status_code == 201, response.text
    order_item_id = UUID(response.json()["items"][0]["id"])
    with factory() as db:
        reservation = db.scalar(
            select(StockReservation).where(
                StockReservation.order_item_id == order_item_id
            )
        )
        stock = db.scalar(select(InventoryStock))
        assert reservation is not None and reservation.status == "RESERVED"
        assert reservation.quantity == Decimal("200.000")
        assert stock.on_hand_quantity == Decimal("10000.000")
        assert stock.reserved_quantity == Decimal("200.000")


def test_order_rejected_when_recipe_missing(order_client):
    from app.models.domain import Recipe

    client, factory, item_id, _ = order_client
    with factory() as db:
        recipe = db.scalar(select(Recipe).where(Recipe.menu_item_id == item_id))
        db.delete(recipe)
        db.commit()
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert response.status_code == 409
    assert "recipe" in response.text.lower()


def test_order_rejected_when_available_stock_is_insufficient(order_client):
    from app.models.domain import (
        InventoryStock,
        OrderItem,
        RestaurantOrder,
        StockReservation,
    )

    client, factory, item_id, _ = order_client
    with factory() as db:
        stock = db.scalar(select(InventoryStock))
        stock.on_hand_quantity = Decimal("50")
        db.commit()
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert response.status_code == 409
    with factory() as db:
        assert db.scalar(select(RestaurantOrder)) is None
        assert db.scalar(select(OrderItem)) is None
        assert db.scalar(select(StockReservation)) is None


def test_kitchen_cancellation_releases_reservation_once(order_client):
    from uuid import UUID

    from app.models.domain import InventoryStock, StockReservation

    client, factory, item_id, _ = order_client
    created = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert created.status_code == 201, created.text
    order_item_id = created.json()["items"][0]["id"]
    with factory() as db:
        stock = db.scalar(select(InventoryStock))
        assert stock.reserved_quantity == Decimal("100.000")

    cancelled = client.patch(
        f"/api/v1/kitchen/items/{order_item_id}/status",
        json={"status": "CANCELLED"},
    )
    assert cancelled.status_code == 200, cancelled.text
    with factory() as db:
        stock = db.scalar(select(InventoryStock))
        reservation = db.scalar(
            select(StockReservation).where(
                StockReservation.order_item_id == UUID(order_item_id)
            )
        )
        assert stock.reserved_quantity == Decimal("0.000")
        assert reservation.status == "RELEASED"

    # A repeated cancellation must not release the same reservation twice.
    repeated = client.patch(
        f"/api/v1/kitchen/items/{order_item_id}/status",
        json={"status": "CANCELLED"},
    )
    assert repeated.status_code == 409, repeated.text
    with factory() as db:
        stock = db.scalar(select(InventoryStock))
        reservation = db.scalar(
            select(StockReservation).where(
                StockReservation.order_item_id == UUID(order_item_id)
            )
        )
        assert stock.reserved_quantity == Decimal("0.000")
        assert reservation.status == "RELEASED"


def test_order_list_pagination(order_client):
    client, factory, item_id, _ = order_client

    created_ids = []
    for _ in range(2):
        response = client.post(
            "/api/v1/orders",
            json={
                "order_type": "TAKEAWAY",
                "items": [{"menu_item_id": str(item_id), "quantity": 1}],
            },
        )
        assert response.status_code == 201, response.text
        created_ids.append(response.json()["id"])

    first = client.get("/api/v1/orders?skip=0&limit=1")
    second = client.get("/api/v1/orders?skip=1&limit=1")

    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert len(first.json()) == len(second.json()) == 1
    assert first.json()[0]["id"] != second.json()[0]["id"]
    assert {first.json()[0]["id"], second.json()[0]["id"]} == set(created_ids)

def test_order_item_discount_reduces_subtotal_and_is_audited(order_client):
    client, factory, item_id, _ = order_client
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [
                {
                    "menu_item_id": str(item_id),
                    "quantity": 2,
                    "discount": "15.00",
                }
            ],
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["items"][0]["unit_price"] == "100.00"
    assert body["items"][0]["discount"] == "15.00"
    assert body["subtotal"] == "170.00"

    from uuid import UUID

    with factory() as db:
        stored = db.scalar(
            select(OrderItem).where(
                OrderItem.order_id == UUID(body["id"])
            )
        )
        assert stored.discount == Decimal("15.00")
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.entity_type == "order",
                AuditLog.entity_id == body["id"],
                AuditLog.action == "order.created",
            )
        )
        assert audit is not None
        assert audit.details["item_discounts"][0]["unit_discount"] == "15.00"
        assert audit.details["item_discounts"][0]["line_discount"] == "30.00"


def test_order_item_discount_cannot_exceed_final_price(order_client):
    client, _, item_id, _ = order_client
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [
                {
                    "menu_item_id": str(item_id),
                    "quantity": 1,
                    "discount": "100.01",
                }
            ],
        },
    )
    assert response.status_code == 422
    assert "cannot exceed" in response.text.lower()


def test_order_item_discount_requires_permission(order_client):
    from app.models.domain import Permission, RolePermission, User

    client, factory, item_id, _ = order_client
    with factory() as db:
        actor = db.scalar(
            select(User).where(User.username == "order_tester")
        )
        actor.is_owner = False
        permission = db.scalar(
            select(Permission).where(Permission.key == "orders.discount")
        )
        grant = db.scalar(
            select(RolePermission).where(
                RolePermission.role_id == actor.role_id,
                RolePermission.permission_id == permission.id,
            )
        )
        assert grant is not None
        db.delete(grant)
        db.commit()

    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [
                {
                    "menu_item_id": str(item_id),
                    "quantity": 1,
                    "discount": "10.00",
                }
            ],
        },
    )
    assert response.status_code == 403
    assert "permission" in response.text.lower()


def test_order_item_discount_rejects_negative_amount(order_client):
    client, _, item_id, _ = order_client
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [
                {
                    "menu_item_id": str(item_id),
                    "quantity": 1,
                    "discount": "-1.00",
                }
            ],
        },
    )
    assert response.status_code == 422


def test_order_item_discount_applies_after_variant_and_addon_prices(order_client):
    client, factory, item_id, _ = order_client
    with factory() as db:
        variant = MenuItemVariant(
            menu_item_id=item_id,
            name="Large",
            price=Decimal("30.00"),
            is_available=True,
        )
        group = MenuItemAddonGroup(
            menu_item_id=item_id,
            name="Extras",
            min_selections=1,
            max_selections=1,
            is_active=True,
        )
        db.add_all([variant, group])
        db.flush()
        addon = MenuItemAddon(
            group_id=group.id,
            name="Cheese",
            price=Decimal("20.00"),
            is_available=True,
        )
        db.add(addon)
        db.commit()
        variant_id = variant.id
        addon_id = addon.id

    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [
                {
                    "menu_item_id": str(item_id),
                    "quantity": 2,
                    "variant_id": str(variant_id),
                    "addon_ids": [str(addon_id)],
                    "discount": "25.00",
                }
            ],
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["items"][0]["unit_price"] == "150.00"
    assert body["items"][0]["discount"] == "25.00"
    assert body["subtotal"] == "250.00"


def test_customer_orders_are_scoped_to_the_authenticated_account(order_client):
    from app.models.domain import RestaurantOrder, Role, User

    client, factory, item_id, _ = order_client

    with factory() as db:
        actor = db.scalar(
            select(User).where(User.username == "order_tester")
        )
        role = db.get(Role, actor.role_id)
        role.name = "Customer"

        other_user = User(
            username="other_customer",
            email="other-customer@example.com",
            password_hash="unused",
            full_name="Other Customer",
            role_id=role.id,
            is_active=True,
            is_owner=False,
        )
        db.add(other_user)
        db.flush()

        foreign_order = RestaurantOrder(
            order_number="ORD-FOREIGN-CUSTOMER-001",
            created_by=other_user.id,
            order_type="TAKEAWAY",
            status="PLACED",
        )
        db.add(foreign_order)
        db.commit()
        foreign_order_id = str(foreign_order.id)

    # Exercise normal Customer authorization, not the owner bypass.
    authenticated_actor = app.dependency_overrides[get_current_user]()
    authenticated_actor.is_owner = False

    own_order = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert own_order.status_code == 201, own_order.text

    listing = client.get("/api/v1/orders")
    assert listing.status_code == 200, listing.text

    visible_ids = {item["id"] for item in listing.json()}
    assert own_order.json()["id"] in visible_ids
    assert foreign_order_id not in visible_ids

    foreign_detail = client.get(f"/api/v1/orders/{foreign_order_id}")
    assert foreign_detail.status_code == 404


@pytest.mark.parametrize(
    "role_name,order_type",
    [
        ("Customer", "DINE_IN"),
        ("Customer", "QR"),
        ("Dine In", "TAKEAWAY"),
        ("Dine In", "DINE_IN"),
        ("Dine In", "QR"),
    ],
)
def test_customer_roles_reject_disallowed_order_channels(
    order_client, role_name, order_type
):
    client, factory, item_id, session_id = order_client

    from app.models.domain import Role, User

    with factory() as db:
        actor = db.scalar(select(User).where(User.username == "order_tester"))
        role = db.get(Role, actor.role_id)
        role.name = role_name
        db.commit()

    actor = app.dependency_overrides[get_current_user]()
    actor.is_owner = False

    payload = {
        "order_type": order_type,
        "items": [{"menu_item_id": str(item_id), "quantity": 1}],
    }
    if order_type in {"DINE_IN", "QR"}:
        payload["table_session_id"] = str(session_id)

    response = client.post("/api/v1/orders", json=payload)

    assert response.status_code == 403, response.text


@pytest.mark.parametrize(
    "role_name,order_type",
    [
        ("Customer", "TAKEAWAY"),
        ("Waiter", "DINE_IN"),
        ("Waiter", "QR"),
    ],
)
def test_customer_roles_can_create_allowed_order_channels(
    order_client, role_name, order_type
):
    client, factory, item_id, session_id = order_client

    from app.models.domain import Role, User

    with factory() as db:
        actor = db.scalar(select(User).where(User.username == "order_tester"))
        role = db.get(Role, actor.role_id)
        role.name = role_name
        db.commit()

    actor = app.dependency_overrides[get_current_user]()
    actor.is_owner = False

    payload = {
        "order_type": order_type,
        "items": [{"menu_item_id": str(item_id), "quantity": 1}],
    }
    if order_type in {"DINE_IN", "QR"}:
        payload["table_session_id"] = str(session_id)

    response = client.post("/api/v1/orders", json=payload)

    assert response.status_code == 201, response.text
    assert response.json()["order_type"] == order_type
