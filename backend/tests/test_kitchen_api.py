from sqlalchemy import select

from app.models.domain import AuditLog, Permission, RolePermission


def create_order(client, menu_item_id):
    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(menu_item_id), "quantity": 1}],
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_kitchen_queue_shows_queued_items(order_client):
    client, factory, menu_item_id, _ = order_client
    order = create_order(client, menu_item_id)
    response = client.get("/api/v1/kitchen/queue")
    assert response.status_code == 200, response.text
    ticket = next(row for row in response.json() if row["order_id"] == order["id"])
    assert ticket["item_name"] == "Test Burger"
    assert ticket["kitchen_status"] == "QUEUED"


def test_kitchen_transitions_derive_order_status(order_client):
    client, factory, menu_item_id, _ = order_client
    order = create_order(client, menu_item_id)
    item_id = order["items"][0]["id"]

    for target, expected in [
        ("ACCEPTED", "PREPARING"),
        ("PREPARING", "PREPARING"),
        ("READY", "READY"),
    ]:
        response = client.patch(
            f"/api/v1/kitchen/items/{item_id}/status",
            json={"status": target},
        )
        assert response.status_code == 200, response.text
        assert response.json()["order_status"] == expected


def test_kitchen_rejects_skipped_transition(order_client):
    client, factory, menu_item_id, _ = order_client
    order = create_order(client, menu_item_id)
    item_id = order["items"][0]["id"]
    response = client.patch(
        f"/api/v1/kitchen/items/{item_id}/status",
        json={"status": "READY"},
    )
    assert response.status_code == 409


def test_waiter_style_permission_can_mark_ready_item_served(order_client):
    client, factory, menu_item_id, _ = order_client
    order = create_order(client, menu_item_id)
    item_id = order["items"][0]["id"]

    for target in ("ACCEPTED", "PREPARING", "READY"):
        response = client.patch(
            f"/api/v1/kitchen/items/{item_id}/status",
            json={"status": target},
        )
        assert response.status_code == 200, response.text

    with factory() as db:
        actor_role_id = db.scalar(select(RolePermission.role_id).limit(1))
        permission = Permission(
            key="kitchen.serve", category="kitchen", description="Serve ready items"
        )
        db.add(permission)
        db.flush()
        db.add(
            RolePermission(
                role_id=actor_role_id,
                permission_id=permission.id,
            )
        )
        db.commit()

    response = client.patch(
        f"/api/v1/kitchen/items/{item_id}/status",
        json={"status": "SERVED"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["order_status"] == "SERVED"


def test_kitchen_transition_is_audited(order_client):
    client, factory, menu_item_id, _ = order_client
    order = create_order(client, menu_item_id)
    item_id = order["items"][0]["id"]
    response = client.patch(
        f"/api/v1/kitchen/items/{item_id}/status",
        json={"status": "ACCEPTED"},
    )
    assert response.status_code == 200, response.text
    with factory() as db:
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.entity_type == "order_item",
                AuditLog.entity_id == item_id,
                AuditLog.action == "kitchen.item_status_changed",
            )
        )
        assert audit is not None
        assert audit.details["from"] == "QUEUED"
        assert audit.details["to"] == "ACCEPTED"


def grant_kitchen_serve_permission(factory):
    with factory() as db:
        actor_role_id = db.scalar(select(RolePermission.role_id).limit(1))
        permission = db.scalar(
            select(Permission).where(Permission.key == "kitchen.serve")
        )
        if permission is None:
            permission = Permission(
                key="kitchen.serve",
                category="kitchen",
                description="Serve ready items",
            )
            db.add(permission)
            db.flush()
        existing = db.scalar(
            select(RolePermission).where(
                RolePermission.role_id == actor_role_id,
                RolePermission.permission_id == permission.id,
            )
        )
        if existing is None:
            db.add(
                RolePermission(
                    role_id=actor_role_id,
                    permission_id=permission.id,
                )
            )
        db.commit()


def test_serving_consumes_reserved_stock_and_records_movement(order_client):
    from decimal import Decimal

    from app.models.domain import InventoryStock, StockMovement, StockReservation

    client, factory, menu_item_id, _ = order_client
    order = create_order(client, menu_item_id)
    item_id = order["items"][0]["id"]

    for target in ("ACCEPTED", "PREPARING", "READY"):
        response = client.patch(
            f"/api/v1/kitchen/items/{item_id}/status",
            json={"status": target},
        )
        assert response.status_code == 200, response.text

    grant_kitchen_serve_permission(factory)
    served = client.patch(
        f"/api/v1/kitchen/items/{item_id}/status",
        json={"status": "SERVED"},
    )
    assert served.status_code == 200, served.text

    with factory() as db:
        stock = db.scalar(select(InventoryStock))
        reservation = db.scalar(select(StockReservation))
        movement = db.scalar(
            select(StockMovement).where(
                StockMovement.reference_type == "ORDER_ITEM",
                StockMovement.reference_id == reservation.order_item_id,
            )
        )
        assert stock.on_hand_quantity == Decimal("9900.000")
        assert stock.reserved_quantity == Decimal("0.000")
        assert reservation.status == "CONSUMED"
        assert movement is not None
        assert movement.movement_type == "CONSUMPTION"
        assert movement.quantity == Decimal("-100.000")
        assert movement.created_by is not None

    repeated = client.patch(
        f"/api/v1/kitchen/items/{item_id}/status",
        json={"status": "SERVED"},
    )
    assert repeated.status_code == 409
    with factory() as db:
        movement = db.scalar(
            select(StockMovement).where(
                StockMovement.reference_type == "ORDER_ITEM",
                StockMovement.reference_id == reservation.order_item_id,
            )
        )
        assert movement.quantity == Decimal("-100.000")


def test_serving_rejects_inconsistent_stock_without_partial_consumption(order_client):
    from decimal import Decimal

    from app.models.domain import InventoryStock, StockMovement, StockReservation

    client, factory, menu_item_id, _ = order_client
    order = create_order(client, menu_item_id)
    item_id = order["items"][0]["id"]

    for target in ("ACCEPTED", "PREPARING", "READY"):
        response = client.patch(
            f"/api/v1/kitchen/items/{item_id}/status",
            json={"status": target},
        )
        assert response.status_code == 200, response.text

    with factory() as db:
        reservation = db.scalar(select(StockReservation))
        reservation.quantity = Decimal("200.000")
        db.commit()

    grant_kitchen_serve_permission(factory)
    failed = client.patch(
        f"/api/v1/kitchen/items/{item_id}/status",
        json={"status": "SERVED"},
    )
    assert failed.status_code == 409, failed.text

    with factory() as db:
        stock = db.scalar(select(InventoryStock))
        reservation = db.scalar(select(StockReservation))
        assert stock.on_hand_quantity == Decimal("10000.000")
        assert stock.reserved_quantity == Decimal("100.000")
        assert reservation.quantity == Decimal("200.000")
        assert reservation.status == "RESERVED"
        assert db.scalar(select(StockMovement)) is None


def test_kitchen_queue_pagination(order_client):
    client, factory, menu_item_id, _ = order_client

    first_order = create_order(client, menu_item_id)
    second_order = create_order(client, menu_item_id)

    first = client.get("/api/v1/kitchen/queue?skip=0&limit=1")
    second = client.get("/api/v1/kitchen/queue?skip=1&limit=1")

    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert len(first.json()) == len(second.json()) == 1
    assert first.json()[0]["item_id"] != second.json()[0]["item_id"]
    assert {
        first.json()[0]["order_id"],
        second.json()[0]["order_id"],
    } == {first_order["id"], second_order["id"]}
