from decimal import Decimal
from uuid import UUID

import pytest
from sqlalchemy import select

from app.api.dependencies import get_current_user
from app.main import app
from app.models.domain import (
    AuditLog,
    Bill,
    OrderItem,
    Payment,
    Permission,
    RestaurantOrder,
    Role,
    RolePermission,
    User,
)


def create_ready_order(order_client, quantity=1):
    client, factory, item_id, _ = order_client

    response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [
                {
                    "menu_item_id": str(item_id),
                    "quantity": quantity,
                }
            ],
        },
    )
    assert response.status_code == 201, response.text

    order_id = UUID(response.json()["id"])

    # Establish a completed kitchen state for billing endpoint tests.
    with factory() as db:
        order = db.get(RestaurantOrder, order_id)
        order.status = "READY"

        items = db.scalars(
            select(OrderItem).where(OrderItem.order_id == order_id)
        ).all()
        for item in items:
            item.kitchen_status = "READY"

        db.commit()

    return client, factory, order_id


@pytest.mark.parametrize(
    ("amount", "expected_total", "expected_adjustment"),
    [
        ("100.00", "100.00", "0.00"),
        ("100.01", "100.00", "-0.01"),
        ("100.30", "100.00", "-0.30"),
        ("100.31", "100.00", "-0.31"),
        ("100.39", "100.00", "-0.39"),
        ("100.40", "101.00", "0.60"),
        ("100.99", "101.00", "0.01"),
    ],
)
def test_final_bill_rounding_boundaries(amount, expected_total, expected_adjustment):
    from app.api.v1.billing import round_final_bill_total

    total, adjustment = round_final_bill_total(Decimal(amount))

    assert total == Decimal(expected_total)
    assert adjustment == Decimal(expected_adjustment)


def test_create_bill_uses_order_price_snapshot(order_client):
    client, factory, order_id = create_ready_order(order_client, quantity=2)

    response = client.post(
        "/api/v1/bills",
        json={"order_id": str(order_id)},
    )

    assert response.status_code == 201, response.text
    body = response.json()

    assert body["order_id"] == str(order_id)
    assert body["bill_number"].startswith("BILL-")
    assert body["subtotal"] == "200.00"
    assert body["tax_rate_percent"] == "5.00"
    assert body["tax_amount"] == "10.00"
    assert body["discount_amount"] == "0.00"
    assert body["rounding_adjustment"] == "0.00"
    assert body["total_amount"] == "210.00"
    assert body["status"] == "UNPAID"

    with factory() as db:
        bill = db.scalar(select(Bill).where(Bill.order_id == order_id))
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.action == "bill.created",
                AuditLog.entity_id == str(bill.id),
            )
        )

        assert bill is not None
        assert audit is not None
        assert audit.details["tax_rate_percent"] == "5.00"
        assert audit.details["taxable_subtotal"] == "200.00"
        assert audit.details["tax_amount"] == "10.00"
        assert audit.details["unrounded_total"] == "210.00"
        assert audit.details["rounding_adjustment"] == "0.00"
        assert audit.details["total_amount"] == "210.00"


def test_create_bill_applies_bill_discount(order_client):
    client, factory, order_id = create_ready_order(order_client, quantity=2)

    response = client.post(
        "/api/v1/bills",
        json={
            "order_id": str(order_id),
            "discount_amount": "25.50",
        },
    )

    assert response.status_code == 201, response.text
    assert response.json()["subtotal"] == "200.00"
    assert response.json()["tax_rate_percent"] == "5.00"
    assert response.json()["discount_amount"] == "25.50"
    assert response.json()["tax_amount"] == "8.73"
    assert response.json()["rounding_adjustment"] == "-0.23"
    assert response.json()["total_amount"] == "183.00"

    with factory() as db:
        bill = db.scalar(select(Bill).where(Bill.order_id == order_id))
        assert bill is not None
        assert bill.rounding_adjustment == Decimal("-0.23")


def test_bill_discount_cannot_exceed_subtotal(order_client):
    client, factory, order_id = create_ready_order(order_client)

    response = client.post(
        "/api/v1/bills",
        json={
            "order_id": str(order_id),
            "discount_amount": "150.00",
        },
    )

    assert response.status_code == 422

    with factory() as db:
        assert db.scalar(select(Bill).where(Bill.order_id == order_id)) is None


def test_zero_total_bill_is_rejected(order_client):
    client, factory, order_id = create_ready_order(order_client)

    response = client.post(
        "/api/v1/bills",
        json={
            "order_id": str(order_id),
            "discount_amount": "100.00",
        },
    )

    assert response.status_code == 422
    assert response.json()["detail"] == ("A bill must have a positive total amount")

    with factory() as db:
        assert db.scalar(select(Bill).where(Bill.order_id == order_id)) is None


def test_unready_order_cannot_be_billed(order_client):
    client, factory, item_id, _ = order_client

    order_response = client.post(
        "/api/v1/orders",
        json={
            "order_type": "TAKEAWAY",
            "items": [{"menu_item_id": str(item_id), "quantity": 1}],
        },
    )
    assert order_response.status_code == 201

    order_id = UUID(order_response.json()["id"])

    response = client.post(
        "/api/v1/bills",
        json={"order_id": str(order_id)},
    )

    assert response.status_code == 409

    with factory() as db:
        assert db.scalar(select(Bill).where(Bill.order_id == order_id)) is None


def test_duplicate_bill_creation_is_rejected(order_client):
    client, factory, order_id = create_ready_order(order_client)

    first = client.post(
        "/api/v1/bills",
        json={"order_id": str(order_id)},
    )
    assert first.status_code == 201, first.text

    second = client.post(
        "/api/v1/bills",
        json={"order_id": str(order_id)},
    )

    assert second.status_code == 409

    with factory() as db:
        bills = db.scalars(select(Bill).where(Bill.order_id == order_id)).all()
        assert len(bills) == 1


def create_bill_for_payment(order_client, quantity=1):
    client, factory, order_id = create_ready_order(order_client, quantity)
    response = client.post(
        "/api/v1/bills",
        json={"order_id": str(order_id)},
    )
    assert response.status_code == 201, response.text
    return client, factory, UUID(response.json()["id"])


def test_record_partial_payment_updates_bill_status(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    response = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "40.00",
            "method": "CASH",
            "idempotency_key": "partial-payment-001",
        },
    )

    assert response.status_code == 201, response.text
    assert response.json()["amount"] == "40.00"
    assert response.json()["status"] == "RECORDED"

    with factory() as db:
        bill = db.get(Bill, bill_id)
        assert bill.status == "PARTIALLY_PAID"

        payments = db.scalars(select(Payment).where(Payment.bill_id == bill_id)).all()
        assert len(payments) == 1
        assert payments[0].amount == 40


def test_full_payment_marks_bill_paid(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    response = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "105.00",
            "method": "UPI",
            "reference": "UPI-TEST-001",
            "idempotency_key": "full-payment-001",
        },
    )

    assert response.status_code == 201, response.text

    with factory() as db:
        bill = db.get(Bill, bill_id)
        assert bill.status == "PAID"


def test_payment_cannot_exceed_outstanding_balance(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    response = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "105.01",
            "method": "CARD",
            "idempotency_key": "overpayment-001",
        },
    )

    assert response.status_code == 409

    with factory() as db:
        bill = db.get(Bill, bill_id)
        payments = db.scalars(select(Payment).where(Payment.bill_id == bill_id)).all()
        assert bill.status == "UNPAID"
        assert payments == []


def test_idempotent_payment_replay_returns_existing_payment(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)
    payload = {
        "amount": "30.00",
        "method": "CARD",
        "reference": "CARD-TEST-001",
        "idempotency_key": "replay-payment-001",
    }

    first = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json=payload,
    )
    second = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json=payload,
    )

    assert first.status_code == 201, first.text
    assert second.status_code == 200, second.text
    assert first.json()["id"] == second.json()["id"]

    with factory() as db:
        payments = db.scalars(select(Payment).where(Payment.bill_id == bill_id)).all()
        assert len(payments) == 1
        assert db.get(Bill, bill_id).status == "PARTIALLY_PAID"


def test_idempotency_key_cannot_be_reused_with_different_details(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)
    first = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "30.00",
            "method": "CASH",
            "idempotency_key": "conflicting-payment-001",
        },
    )
    second = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "40.00",
            "method": "CASH",
            "idempotency_key": "conflicting-payment-001",
        },
    )

    assert first.status_code == 201, first.text
    assert second.status_code == 409

    with factory() as db:
        payments = db.scalars(select(Payment).where(Payment.bill_id == bill_id)).all()
        assert len(payments) == 1
        assert payments[0].amount == 30


def test_payment_creates_audit_log(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    response = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "25.00",
            "method": "BANK_TRANSFER",
            "reference": "BANK-TEST-001",
            "idempotency_key": "audited-payment-001",
        },
    )

    assert response.status_code == 201, response.text

    with factory() as db:
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.action == "payment.recorded",
                AuditLog.entity_id == response.json()["id"],
            )
        )
        assert audit is not None
        assert audit.details["amount"] == "25.00"
        assert audit.details["method"] == "BANK_TRANSFER"


def test_get_bill_and_payment_history(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    for amount, key in (
        ("30.00", "history-payment-001"),
        ("20.00", "history-payment-002"),
    ):
        response = client.post(
            f"/api/v1/bills/{bill_id}/payments",
            json={
                "amount": amount,
                "method": "CASH",
                "idempotency_key": key,
            },
        )
        assert response.status_code == 201, response.text

    bill_response = client.get(f"/api/v1/bills/{bill_id}")
    payments_response = client.get(f"/api/v1/bills/{bill_id}/payments")

    assert bill_response.status_code == 200, bill_response.text
    assert bill_response.json()["status"] == "PARTIALLY_PAID"

    assert payments_response.status_code == 200, payments_response.text
    assert len(payments_response.json()) == 2
    assert {row["amount"] for row in payments_response.json()} == {
        "30.00",
        "20.00",
    }


def test_multiple_partial_payments_can_settle_bill(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    first = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "40.00",
            "method": "CASH",
            "idempotency_key": "settlement-payment-001",
        },
    )
    second = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "65.00",
            "method": "UPI",
            "idempotency_key": "settlement-payment-002",
        },
    )

    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text

    with factory() as db:
        assert db.get(Bill, bill_id).status == "PAID"
        payments = db.scalars(select(Payment).where(Payment.bill_id == bill_id)).all()
        assert len(payments) == 2
        assert sum(payment.amount for payment in payments) == 105


def test_bill_read_permission_is_enforced(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    with factory() as db:
        actor = db.scalar(select(User).where(User.username == "order_tester"))
        permission = db.scalar(select(Permission).where(Permission.key == "bills.read"))
        grant = db.scalar(
            select(RolePermission).where(
                RolePermission.role_id == actor.role_id,
                RolePermission.permission_id == permission.id,
            )
        )
        db.delete(grant)
        db.commit()

    response = client.get(f"/api/v1/bills/{bill_id}")
    assert response.status_code == 403


def test_payment_read_permission_is_enforced(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    with factory() as db:
        actor = db.scalar(select(User).where(User.username == "order_tester"))
        permission = db.scalar(
            select(Permission).where(Permission.key == "payments.read")
        )
        grant = db.scalar(
            select(RolePermission).where(
                RolePermission.role_id == actor.role_id,
                RolePermission.permission_id == permission.id,
            )
        )
        db.delete(grant)
        db.commit()

    response = client.get(f"/api/v1/bills/{bill_id}/payments")
    assert response.status_code == 403


def test_bill_discount_permission_is_enforced(order_client):
    client, factory, order_id = create_ready_order(order_client)

    with factory() as db:
        actor = db.scalar(select(User).where(User.username == "order_tester"))
        permission = db.scalar(
            select(Permission).where(Permission.key == "bills.discount")
        )
        grant = db.scalar(
            select(RolePermission).where(
                RolePermission.role_id == actor.role_id,
                RolePermission.permission_id == permission.id,
            )
        )
        db.delete(grant)
        db.commit()

    response = client.post(
        "/api/v1/bills",
        json={"order_id": str(order_id), "discount_amount": "10.00"},
    )

    assert response.status_code == 403

    with factory() as db:
        assert db.scalar(select(Bill).where(Bill.order_id == order_id)) is None


def test_payment_record_permission_is_enforced(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    with factory() as db:
        actor = db.scalar(select(User).where(User.username == "order_tester"))
        permission = db.scalar(
            select(Permission).where(Permission.key == "payments.record")
        )
        grant = db.scalar(
            select(RolePermission).where(
                RolePermission.role_id == actor.role_id,
                RolePermission.permission_id == permission.id,
            )
        )
        db.delete(grant)
        db.commit()

    response = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "25.00",
            "method": "CASH",
            "idempotency_key": "permission-denied-payment-001",
        },
    )

    assert response.status_code == 403

    with factory() as db:
        assert db.get(Bill, bill_id).status == "UNPAID"
        assert db.scalars(select(Payment).where(Payment.bill_id == bill_id)).all() == []

def test_bill_uses_configured_tax_rate_snapshot(order_client, monkeypatch):
    from decimal import Decimal

    from app.api.v1 import billing

    client, factory, order_id = create_ready_order(order_client)
    monkeypatch.setattr(billing.settings, "tax_rate_percent", Decimal("18.00"))

    response = client.post(
        "/api/v1/bills",
        json={"order_id": str(order_id)},
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["tax_rate_percent"] == "18.00"
    assert body["tax_amount"] == "18.00"
    assert body["total_amount"] == "118.00"

    # Changing the application setting must not change the saved bill.
    monkeypatch.setattr(billing.settings, "tax_rate_percent", Decimal("5.00"))
    saved = client.get(f"/api/v1/bills/{body['id']}")
    assert saved.status_code == 200
    assert saved.json()["tax_rate_percent"] == "18.00"
    assert saved.json()["tax_amount"] == "18.00"


def test_bill_applies_and_persists_custom_tax(order_client):
    client, _, order_id = create_ready_order(order_client)

    response = client.post(
        "/api/v1/bills",
        json={
            "order_id": str(order_id),
            "custom_tax_name": "Packaging Levy",
            "custom_tax_rate_percent": "10.00",
        },
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["custom_tax_name"] == "Packaging Levy"
    assert body["custom_tax_rate_percent"] == "10.00"
    assert body["custom_tax_amount"] == "10.00"
    assert body["tax_amount"] == "5.00"
    assert body["total_amount"] == "115.00"

    saved = client.get(f"/api/v1/bills/{body['id']}")
    assert saved.status_code == 200, saved.text
    assert saved.json()["custom_tax_name"] == "Packaging Levy"
    assert saved.json()["custom_tax_amount"] == "10.00"


def test_partial_refund_updates_bill_and_preserves_payment(order_client):
    from app.models.domain import Refund

    client, factory, bill_id = create_bill_for_payment(order_client)

    payment_response = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "105.00",
            "method": "CASH",
            "idempotency_key": "refund-partial-payment",
        },
    )
    assert payment_response.status_code == 201, payment_response.text
    payment_id = payment_response.json()["id"]

    response = client.post(
        f"/api/v1/bills/{bill_id}/refunds",
        json={
            "payment_id": payment_id,
            "amount": "25.00",
            "reason": "Customer returned one item",
            "idempotency_key": "refund-partial-001",
        },
    )

    assert response.status_code == 201, response.text
    assert response.json()["amount"] == "25.00"

    with factory() as db:
        bill = db.get(Bill, bill_id)
        payment = db.get(Payment, UUID(payment_id))
        refunds = db.scalars(
            select(Refund).where(Refund.payment_id == UUID(payment_id))
        ).all()

        assert bill.status == "PARTIALLY_PAID"
        assert payment.status == "RECORDED"
        assert payment.amount == 105
        assert len(refunds) == 1
        assert refunds[0].amount == 25


def test_payment_after_refund_uses_net_paid_amount(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    initial_payment = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "105.00",
            "method": "CASH",
            "idempotency_key": "refund-repayment-initial",
        },
    )
    assert initial_payment.status_code == 201, initial_payment.text

    refund = client.post(
        f"/api/v1/bills/{bill_id}/refunds",
        json={
            "payment_id": initial_payment.json()["id"],
            "amount": "25.00",
            "reason": "Partial refund",
            "idempotency_key": "refund-repayment-refund",
        },
    )
    assert refund.status_code == 201, refund.text

    repayment = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "25.00",
            "method": "UPI",
            "idempotency_key": "refund-repayment-final",
        },
    )
    assert repayment.status_code == 201, repayment.text

    with factory() as db:
        bill = db.get(Bill, bill_id)
        assert bill.status == "PAID"

        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.action == "payment.recorded",
                AuditLog.entity_id == repayment.json()["id"],
            )
        )
        assert audit is not None
        assert audit.details["bill_status"] == "PAID"
        assert audit.details["outstanding_balance"] == "0.00"


def test_full_refund_returns_bill_to_unpaid(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    payment = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "105.00",
            "method": "UPI",
            "idempotency_key": "refund-full-payment",
        },
    )
    assert payment.status_code == 201, payment.text

    response = client.post(
        f"/api/v1/bills/{bill_id}/refunds",
        json={
            "payment_id": payment.json()["id"],
            "amount": "105.00",
            "reason": "Full order cancellation",
            "idempotency_key": "refund-full-001",
        },
    )

    assert response.status_code == 201, response.text
    with factory() as db:
        assert db.get(Bill, bill_id).status == "UNPAID"


def test_cumulative_refunds_cannot_exceed_payment(order_client):
    from app.models.domain import Refund

    client, factory, bill_id = create_bill_for_payment(order_client)

    payment = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "105.00",
            "method": "CASH",
            "idempotency_key": "refund-limit-payment",
        },
    )
    payment_id = payment.json()["id"]

    first = client.post(
        f"/api/v1/bills/{bill_id}/refunds",
        json={
            "payment_id": payment_id,
            "amount": "60.00",
            "reason": "First partial refund",
            "idempotency_key": "refund-limit-001",
        },
    )
    second = client.post(
        f"/api/v1/bills/{bill_id}/refunds",
        json={
            "payment_id": payment_id,
            "amount": "45.01",
            "reason": "Second partial refund",
            "idempotency_key": "refund-limit-002",
        },
    )

    assert first.status_code == 201, first.text
    assert second.status_code == 409
    assert "remaining refundable" in second.json()["detail"]

    with factory() as db:
        refunds = db.scalars(
            select(Refund).where(Refund.payment_id == UUID(payment_id))
        ).all()
        assert sum(row.amount for row in refunds) == 60
        assert db.get(Bill, bill_id).status == "PARTIALLY_PAID"


def test_refund_idempotency_replays_and_rejects_conflicts(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    payment = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "105.00",
            "method": "CARD",
            "idempotency_key": "refund-idem-payment",
        },
    )
    payment_id = payment.json()["id"]

    payload = {
        "payment_id": payment_id,
        "amount": "20.00",
        "reason": "Duplicate charge correction",
        "idempotency_key": "refund-idem-001",
    }

    first = client.post(f"/api/v1/bills/{bill_id}/refunds", json=payload)
    replay = client.post(f"/api/v1/bills/{bill_id}/refunds", json=payload)

    conflict_payload = {**payload, "amount": "21.00"}
    conflict = client.post(
        f"/api/v1/bills/{bill_id}/refunds",
        json=conflict_payload,
    )

    assert first.status_code == 201, first.text
    assert replay.status_code == 200, replay.text
    assert first.json()["id"] == replay.json()["id"]
    assert conflict.status_code == 409

    with factory() as db:
        from app.models.domain import Refund
        refunds = db.scalars(
            select(Refund).where(Refund.payment_id == UUID(payment_id))
        ).all()
        assert len(refunds) == 1


def test_refund_requires_refund_permission(order_client):
    client, factory, bill_id = create_bill_for_payment(order_client)

    payment = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "105.00",
            "method": "CASH",
            "idempotency_key": "refund-permission-payment",
        },
    )
    payment_id = payment.json()["id"]

    with factory() as db:
        actor = db.scalar(select(User).where(User.username == "order_tester"))
        actor.is_owner = False
        permission = db.scalar(
            select(Permission).where(Permission.key == "payments.refund")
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
        f"/api/v1/bills/{bill_id}/refunds",
        json={
            "payment_id": payment_id,
            "amount": "10.00",
            "reason": "Permission test",
            "idempotency_key": "refund-permission-001",
        },
    )

    assert response.status_code == 403

    with factory() as db:
        from app.models.domain import Refund
        assert db.scalars(select(Refund)).all() == []
        assert db.get(Bill, bill_id).status == "PAID"


def test_refund_history_and_audit_log(order_client):

    client, factory, bill_id = create_bill_for_payment(order_client)

    payment = client.post(
        f"/api/v1/bills/{bill_id}/payments",
        json={
            "amount": "105.00",
            "method": "UPI",
            "idempotency_key": "refund-history-payment",
        },
    )
    payment_id = payment.json()["id"]

    created = client.post(
        f"/api/v1/bills/{bill_id}/refunds",
        json={
            "payment_id": payment_id,
            "amount": "15.00",
            "reason": "Incorrect item",
            "idempotency_key": "refund-history-001",
        },
    )
    assert created.status_code == 201, created.text

    history = client.get(f"/api/v1/bills/{bill_id}/refunds")
    assert history.status_code == 200, history.text
    assert len(history.json()) == 1
    assert history.json()[0]["reason"] == "Incorrect item"

    with factory() as db:
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.action == "payment.refunded",
                AuditLog.entity_id == created.json()["id"],
            )
        )
        assert audit is not None
        assert audit.details["amount"] == "15.00"
        assert audit.details["payment_id"] == payment_id
        assert audit.details["bill_status"] == "PARTIALLY_PAID"


def test_refund_cannot_target_payment_from_another_bill(order_client):
    client, factory, first_bill_id = create_bill_for_payment(order_client)
    other_client, other_factory, second_bill_id = create_bill_for_payment(order_client)

    first_payment = client.post(
        f"/api/v1/bills/{first_bill_id}/payments",
        json={
            "amount": "105.00",
            "method": "CASH",
            "idempotency_key": "refund-cross-first-payment",
        },
    )
    assert first_payment.status_code == 201

    response = other_client.post(
        f"/api/v1/bills/{second_bill_id}/refunds",
        json={
            "payment_id": first_payment.json()["id"],
            "amount": "10.00",
            "reason": "Cross-bill validation",
            "idempotency_key": "refund-cross-bill-001",
        },
    )

    assert response.status_code == 404
    with factory() as db:
        assert db.get(Bill, first_bill_id).status == "PAID"
    with other_factory() as db:
        assert db.get(Bill, second_bill_id).status == "UNPAID"


@pytest.mark.parametrize("role_name", ["Customer", "Dine In"])
def test_customer_roles_cannot_read_another_accounts_billing_records(
    order_client, role_name
):
    client, factory, own_bill_id = create_bill_for_payment(order_client)
    _, _, foreign_bill_id = create_bill_for_payment(order_client)

    # Create payment and refund history for both bills before restricting access.
    payment_ids = {}

    for bill_id, key in (
        (own_bill_id, "ownership-own"),
        (foreign_bill_id, "ownership-foreign"),
    ):
        payment = client.post(
            f"/api/v1/bills/{bill_id}/payments",
            json={
                "amount": "105.00",
                "method": "CASH",
                "idempotency_key": f"{key}-payment",
            },
        )
        assert payment.status_code == 201, payment.text
        payment_ids[str(bill_id)] = payment.json()["id"]

        refund = client.post(
            f"/api/v1/bills/{bill_id}/refunds",
            json={
                "payment_id": payment.json()["id"],
                "amount": "10.00",
                "reason": "Ownership isolation test",
                "idempotency_key": f"{key}-refund",
            },
        )
        assert refund.status_code == 201, refund.text

    # Reassign the foreign order to a different account.
    with factory() as db:
        actor = db.scalar(select(User).where(User.username == "order_tester"))
        role = db.get(Role, actor.role_id)

        other_user = User(
            username=f"foreign_{role_name.lower().replace(' ', '_')}",
            email=f"foreign_{role_name.lower().replace(' ', '_')}@example.com",
            password_hash="unused",
            full_name="Foreign Account",
            role_id=role.id,
            is_active=True,
            is_owner=False,
        )
        db.add(other_user)
        db.flush()

        foreign_bill = db.get(Bill, foreign_bill_id)
        foreign_order = db.get(RestaurantOrder, foreign_bill.order_id)
        foreign_order.created_by = other_user.id

        role.name = role_name
        db.commit()

    # Exercise normal role permissions, not the owner bypass.
    actor = app.dependency_overrides[get_current_user]()
    actor.is_owner = False

    # The account must retain access to its own bill and histories.
    assert client.get(f"/api/v1/bills/{own_bill_id}").status_code == 200
    assert client.get(f"/api/v1/bills/{own_bill_id}/payments").status_code == 200
    assert client.get(f"/api/v1/bills/{own_bill_id}/refunds").status_code == 200

    # The same account must not access another account's billing data.
    assert client.get(f"/api/v1/bills/{foreign_bill_id}").status_code == 404
    assert client.get(f"/api/v1/bills/{foreign_bill_id}/payments").status_code == 404
    assert client.get(f"/api/v1/bills/{foreign_bill_id}/refunds").status_code == 404
