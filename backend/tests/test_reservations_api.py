from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.dependencies import get_current_user
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.domain import Permission, Role, RolePermission, User


def setup_client():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    Base.metadata.create_all(engine)
    db = factory()
    role = Role(name="Reservation Test Role", description="Test", is_system=True)
    db.add(role)
    db.flush()
    for key in ("reservations.read", "reservations.manage"):
        permission = Permission(key=key, description="Test", category="test")
        db.add(permission)
        db.flush()
        db.add(RolePermission(role_id=role.id, permission_id=permission.id))
    user = User(
        username="reservation_tester",
        email="reservation@example.com",
        password_hash="unused",
        full_name="Reservation Tester",
        role_id=role.id,
        is_active=True,
        is_owner=True,
    )
    db.add(user)
    db.commit()

    def override_db():
        with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: user
    return engine, db, TestClient(app)


def cleanup(engine, db, client):
    client.close()
    app.dependency_overrides.clear()
    db.close()
    Base.metadata.drop_all(engine)
    engine.dispose()


def payload(**updates):
    data = {
        "customer_name": "Test Customer",
        "phone": "9876543210",
        "email": "test@example.com",
        "start_time": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
        "party_size": 3,
        "duration_minutes": 90,
    }
    data.update(updates)
    return data


def test_public_reservation_creates_customer_and_pending_record():
    engine, db, client = setup_client()
    try:
        response = client.post("/api/v1/reservations", json=payload())
        assert response.status_code == 201, response.text
        assert response.json()["status"] == "PENDING"
        assert response.json()["customer_id"]
        assert response.json()["duration_minutes"] == 90
    finally:
        cleanup(engine, db, client)


def test_public_reservation_rejects_past_time():
    engine, db, client = setup_client()
    try:
        data = payload(
            start_time=(datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        )
        assert client.post("/api/v1/reservations", json=data).status_code == 422
    finally:
        cleanup(engine, db, client)


def test_staff_can_list_and_update_reservation():
    engine, db, client = setup_client()
    try:
        created = client.post("/api/v1/reservations", json=payload())
        rid = created.json()["id"]
        assert len(client.get("/api/v1/reservations?status=PENDING").json()) == 1
        updated = client.patch(
            f"/api/v1/reservations/{rid}",
            json={"status": "CONFIRMED", "notes": "Window"},
        )
        assert updated.status_code == 200
        assert updated.json()["status"] == "CONFIRMED"
    finally:
        cleanup(engine, db, client)


def test_final_reservation_status_cannot_be_reopened():
    engine, db, client = setup_client()
    try:
        rid = client.post("/api/v1/reservations", json=payload()).json()["id"]
        assert (
            client.patch(
                f"/api/v1/reservations/{rid}", json={"status": "CANCELLED"}
            ).status_code
            == 200
        )
        assert (
            client.patch(
                f"/api/v1/reservations/{rid}", json={"status": "CONFIRMED"}
            ).status_code
            == 409
        )
    finally:
        cleanup(engine, db, client)


def test_unknown_status_filter_is_rejected():
    engine, db, client = setup_client()
    try:
        assert client.get("/api/v1/reservations?status=UNKNOWN").status_code == 422
    finally:
        cleanup(engine, db, client)


def test_reservation_list_pagination():
    engine, db, client = setup_client()
    try:
        base_time = datetime.now(timezone.utc) + timedelta(days=2)

        first_created = client.post(
            "/api/v1/reservations",
            json=payload(
                start_time=base_time.isoformat(),
                phone="9876543210",
                email="first-pagination@example.com",
            ),
        )
        second_created = client.post(
            "/api/v1/reservations",
            json=payload(
                start_time=(base_time + timedelta(hours=2)).isoformat(),
                phone="9876543211",
                email="second-pagination@example.com",
            ),
        )

        assert first_created.status_code == 201, first_created.text
        assert second_created.status_code == 201, second_created.text

        first = client.get("/api/v1/reservations?skip=0&limit=1")
        second = client.get("/api/v1/reservations?skip=1&limit=1")

        assert first.status_code == 200, first.text
        assert second.status_code == 200, second.text
        assert len(first.json()) == len(second.json()) == 1
        assert first.json()[0]["id"] != second.json()[0]["id"]
        assert {
            first.json()[0]["id"],
            second.json()[0]["id"],
        } == {first_created.json()["id"], second_created.json()["id"]}
    finally:
        cleanup(engine, db, client)
