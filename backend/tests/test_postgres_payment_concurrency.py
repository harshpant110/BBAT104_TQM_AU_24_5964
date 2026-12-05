"""PostgreSQL integration tests for concurrent payment recording."""

import os
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.api.dependencies import get_current_user
from app.db.session import get_db
from app.main import app
from app.models.domain import (
    Bill,
    Payment,
    Permission,
    RestaurantOrder,
    Role,
    RolePermission,
    User,
)

# Keep this fixture strictly isolated from the regular test and development DBs.
EXPECTED_DATABASE = "payment_concurrency_test"
EXPECTED_PORT = 5434
EXPECTED_USERNAME = "migration_test"


@pytest.fixture(scope="module")
def postgres_payment_database():
    database_url = os.getenv("POSTGRES_PAYMENT_TEST_DATABASE_URL")

    if not database_url:
        pytest.skip("POSTGRES_PAYMENT_TEST_DATABASE_URL is not configured")

    try:
        parsed_url = make_url(database_url)
    except Exception as exc:
        pytest.fail(f"Invalid POSTGRES_PAYMENT_TEST_DATABASE_URL: {exc}")

    safe_target = (
        parsed_url.drivername == "postgresql+psycopg"
        and parsed_url.host in {"127.0.0.1", "localhost"}
        and parsed_url.port == EXPECTED_PORT
        and parsed_url.database == EXPECTED_DATABASE
        and parsed_url.username == EXPECTED_USERNAME
        and bool(parsed_url.password)
        and not parsed_url.query
    )

    if not safe_target:
        pytest.fail(
            "Refusing payment concurrency tests: the URL must target "
            "payment_concurrency_test as migration_test on localhost:5434."
        )

    from sqlalchemy import create_engine, inspect

    engine = create_engine(
        database_url,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=0,
    )

    # Do not run migrations or create/drop tables here.
    # The dedicated database was migrated separately.
    payment_columns = {
        column["name"] for column in inspect(engine).get_columns("payments")
    }
    if "idempotency_key" not in payment_columns:
        engine.dispose()
        pytest.fail(
            "Payment idempotency migration is missing from the isolated database."
        )

    factory = sessionmaker(
        bind=engine,
        autoflush=False,
        expire_on_commit=False,
    )

    with factory() as db:
        role = Role(
            name=f"Payment Concurrency Role {uuid4().hex[:8]}",
            description="Isolated PostgreSQL payment test role",
            is_system=False,
        )
        permission = db.scalar(
            select(Permission).where(Permission.key == "payments.record")
        )
        if permission is None:
            permission = Permission(
                key="payments.record",
                description="Record payments in integration tests",
                category="billing",
            )
            db.add(permission)

        db.add(role)
        db.flush()

        db.add(
            RolePermission(
                role_id=role.id,
                permission_id=permission.id,
            )
        )

        actor = User(
            username=f"payment_test_{uuid4().hex[:12]}",
            email=f"payment-{uuid4().hex}@example.test",
            password_hash="unused-integration-test-hash",
            full_name="Payment Concurrency Tester",
            role_id=role.id,
            is_active=True,
            is_owner=False,
        )
        db.add(actor)
        db.commit()
        db.refresh(actor)

    previous_db_override = app.dependency_overrides.get(get_db)
    had_db_override = get_db in app.dependency_overrides
    previous_user_override = app.dependency_overrides.get(get_current_user)
    had_user_override = get_current_user in app.dependency_overrides

    def override_db():
        with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: actor

    try:
        yield factory
    finally:
        if had_db_override:
            app.dependency_overrides[get_db] = previous_db_override
        else:
            app.dependency_overrides.pop(get_db, None)

        if had_user_override:
            app.dependency_overrides[get_current_user] = previous_user_override
        else:
            app.dependency_overrides.pop(get_current_user, None)

        engine.dispose()


def create_test_bill(factory):
    order = RestaurantOrder(
        order_number=f"PG-PAY-{uuid4().hex[:12].upper()}",
        order_type="TAKEAWAY",
        status="READY",
    )

    with factory() as db:
        db.add(order)
        db.flush()

        bill = Bill(
            bill_number=f"BILL-PG-{uuid4().hex.upper()}",
            order_id=order.id,
            subtotal=Decimal("100.00"),
            tax_amount=Decimal("0.00"),
            discount_amount=Decimal("0.00"),
            total_amount=Decimal("100.00"),
            status="UNPAID",
        )
        db.add(bill)
        db.commit()
        db.refresh(bill)
        return bill.id


def submit_payments_concurrently(bill_id, payloads):
    barrier = Barrier(len(payloads))

    def submit(payload):
        with TestClient(app) as client:
            barrier.wait(timeout=15)
            return client.post(
                f"/api/v1/bills/{bill_id}/payments",
                json=payload,
            )

    with ThreadPoolExecutor(max_workers=len(payloads)) as executor:
        futures = [executor.submit(submit, payload) for payload in payloads]
        return [future.result(timeout=30) for future in futures]


def get_payment_state(factory, bill_id):
    with factory() as db:
        payments = db.scalars(select(Payment).where(Payment.bill_id == bill_id)).all()
        bill = db.get(Bill, bill_id)

        return (
            len(payments),
            sum((payment.amount for payment in payments), Decimal("0.00")),
            bill.status,
            [payment.id for payment in payments],
        )


def test_concurrent_payments_cannot_overpay_bill(postgres_payment_database):
    factory = postgres_payment_database
    bill_id = create_test_bill(factory)

    payloads = [
        {
            "amount": "60.00",
            "method": "CASH",
            "idempotency_key": f"concurrent-{uuid4().hex}",
        },
        {
            "amount": "60.00",
            "method": "UPI",
            "idempotency_key": f"concurrent-{uuid4().hex}",
        },
    ]

    responses = submit_payments_concurrently(bill_id, payloads)

    assert sorted(response.status_code for response in responses) == [201, 409], [
        (response.status_code, response.text) for response in responses
    ]

    count, total, bill_status, _ = get_payment_state(factory, bill_id)
    assert count == 1
    assert total == Decimal("60.00")
    assert bill_status == "PARTIALLY_PAID"


def test_concurrent_idempotent_retries_create_one_payment(
    postgres_payment_database,
):
    factory = postgres_payment_database
    bill_id = create_test_bill(factory)

    payload = {
        "amount": "35.00",
        "method": "CARD",
        "reference": "PG-IDEMPOTENCY-TEST",
        "idempotency_key": f"same-key-{uuid4().hex}",
    }

    responses = submit_payments_concurrently(
        bill_id,
        [payload, payload],
    )

    assert sorted(response.status_code for response in responses) == [200, 201], [
        (response.status_code, response.text) for response in responses
    ]

    response_ids = {response.json()["id"] for response in responses}
    assert len(response_ids) == 1

    count, total, bill_status, payment_ids = get_payment_state(factory, bill_id)
    assert count == 1
    assert total == Decimal("35.00")
    assert bill_status == "PARTIALLY_PAID"
    assert str(payment_ids[0]) in response_ids
