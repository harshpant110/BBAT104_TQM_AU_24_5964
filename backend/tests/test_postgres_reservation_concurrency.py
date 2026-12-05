"""PostgreSQL integration tests for concurrent table reservations."""

import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.db.session import get_db
from app.main import app
from app.models.domain import DiningTable, Reservation


@pytest.fixture(scope="module")
def postgres_database():
    database_url = os.getenv("POSTGRES_TEST_DATABASE_URL")

    if not database_url:
        pytest.skip("POSTGRES_TEST_DATABASE_URL is not configured")

    try:
        parsed_url = make_url(database_url)
    except Exception as exc:
        pytest.fail(f"Invalid POSTGRES_TEST_DATABASE_URL: {exc}")

    safe_target = (
        parsed_url.drivername == "postgresql+psycopg"
        and parsed_url.host in {"127.0.0.1", "localhost"}
        and parsed_url.port == 5433
        and parsed_url.database == "restaurant_test"
        and parsed_url.username == "restaurant_test"
        and bool(parsed_url.password)
        and not parsed_url.query
    )

    if not safe_target:
        pytest.fail(
            "Refusing PostgreSQL integration tests: the URL must target "
            "restaurant_test as restaurant_test on localhost:5433 "
            "using postgresql+psycopg."
        )

    backend_dir = Path(__file__).resolve().parents[1]

    migration_env = os.environ.copy()
    migration_env.update(
        {
            "DATABASE_URL": database_url,
            "JWT_SECRET_KEY": "batch5-only-test-secret-key-1234567890",
            "ENVIRONMENT": "testing",
        }
    )

    migration = subprocess.run(
        [
            sys.executable,
            "-m",
            "alembic",
            "-c",
            "../alembic.ini",
            "upgrade",
            "head",
        ],
        cwd=backend_dir,
        env=migration_env,
        capture_output=True,
        text=True,
        check=False,
    )

    if migration.returncode != 0:
        pytest.fail(
            "Alembic migration failed for the dedicated PostgreSQL test DB.\n"
            f"STDOUT:\n{migration.stdout}\nSTDERR:\n{migration.stderr}"
        )

    engine = create_engine(
        database_url,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=0,
    )
    factory = sessionmaker(
        bind=engine,
        autoflush=False,
        expire_on_commit=False,
    )

    previous_db_override = app.dependency_overrides.get(get_db)
    had_previous_override = get_db in app.dependency_overrides

    def override_db():
        with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_db

    try:
        yield factory
    finally:
        if had_previous_override:
            app.dependency_overrides[get_db] = previous_db_override
        else:
            app.dependency_overrides.pop(get_db, None)

        engine.dispose()


def create_test_table(factory):
    table = DiningTable(
        table_number=f"PG-{uuid4().hex[:12]}",
        capacity=4,
        status="AVAILABLE",
        is_active=True,
    )

    with factory() as session:
        session.add(table)
        session.commit()
        session.refresh(table)
        return table.id


def reservation_payload(table_id, start_time):
    unique_id = uuid4().hex

    return {
        "customer_name": "PostgreSQL Concurrency Test",
        "phone": f"9{uuid4().int % 10**9:09d}",
        "email": f"{unique_id}@example.test",
        "start_time": start_time.isoformat(),
        "party_size": 2,
        "duration_minutes": 90,
        "table_id": str(table_id),
    }


def submit_concurrently(payloads):
    barrier = Barrier(len(payloads))

    def submit(payload):
        with TestClient(app) as client:
            barrier.wait(timeout=15)
            return client.post("/api/v1/reservations", json=payload)

    with ThreadPoolExecutor(max_workers=len(payloads)) as executor:
        futures = [executor.submit(submit, payload) for payload in payloads]
        return [future.result(timeout=30) for future in futures]


def count_reservations(factory, table_id):
    with factory() as session:
        return session.scalar(
            select(func.count())
            .select_from(Reservation)
            .where(Reservation.table_id == table_id)
        )


def test_concurrent_overlapping_reservations_allow_exactly_one(
    postgres_database,
):
    factory = postgres_database
    table_id = create_test_table(factory)
    start_time = datetime.now(timezone.utc) + timedelta(days=2)

    payloads = [
        reservation_payload(table_id, start_time),
        reservation_payload(table_id, start_time),
    ]

    responses = submit_concurrently(payloads)
    statuses = sorted(response.status_code for response in responses)

    assert statuses == [201, 409], [
        (response.status_code, response.text) for response in responses
    ]
    assert count_reservations(factory, table_id) == 1


def test_concurrent_non_overlapping_reservations_both_succeed(
    postgres_database,
):
    factory = postgres_database
    table_id = create_test_table(factory)
    first_start = datetime.now(timezone.utc) + timedelta(days=2)
    second_start = first_start + timedelta(hours=3)

    payloads = [
        reservation_payload(table_id, first_start),
        reservation_payload(table_id, second_start),
    ]

    responses = submit_concurrently(payloads)
    statuses = [response.status_code for response in responses]

    assert statuses == [201, 201], [
        (response.status_code, response.text) for response in responses
    ]
    assert count_reservations(factory, table_id) == 2
