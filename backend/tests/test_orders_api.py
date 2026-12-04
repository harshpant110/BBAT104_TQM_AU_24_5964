from decimal import Decimal

from sqlalchemy import select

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
