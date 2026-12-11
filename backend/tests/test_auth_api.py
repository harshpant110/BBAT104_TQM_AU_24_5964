"""Authentication API integration tests using isolated SQLite."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.base import Base
from app.db.session import get_db
from app.main import app


@pytest.fixture
def client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSession = sessionmaker(
        bind=engine,
        autoflush=False,
        expire_on_commit=False,
    )
    Base.metadata.create_all(engine)

    def override_get_db():
        with TestingSession() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db

    with TestClient(app) as test_client:
        yield test_client

    app.dependency_overrides.clear()
    Base.metadata.drop_all(engine)
    engine.dispose()


def test_register_customer_and_access_me(client):
    response = client.post(
        "/api/v1/auth/register",
        json={
            "username": "customer01",
            "email": "customer@example.com",
            "password": "Strong-Password-2026!",
            "full_name": "Test Customer",
        },
    )

    assert response.status_code == 201
    assert response.json()["token_type"] == "bearer"
    assert "restaurant_refresh_token" in response.cookies

    access_token = response.json()["access_token"]
    me = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {access_token}"},
    )

    assert me.status_code == 200
    assert me.json()["username"] == "customer01"
    assert me.json()["email"] == "customer@example.com"
    assert me.json()["role"] == "Customer"


def test_duplicate_registration_is_rejected(client):
    payload = {
        "username": "customer02",
        "email": "duplicate@example.com",
        "password": "Strong-Password-2026!",
        "full_name": "Test Customer",
    }

    assert client.post("/api/v1/auth/register", json=payload).status_code == 201
    assert client.post("/api/v1/auth/register", json=payload).status_code == 409


def test_login_and_invalid_password(client):
    client.post(
        "/api/v1/auth/register",
        json={
            "username": "customer03",
            "email": "login@example.com",
            "password": "Strong-Password-2026!",
            "full_name": "Login Customer",
        },
    )

    response = client.post(
        "/api/v1/auth/login",
        json={
            "identifier": "login@example.com",
            "password": "Strong-Password-2026!",
        },
    )
    assert response.status_code == 200
    assert "restaurant_refresh_token" in response.cookies

    invalid = client.post(
        "/api/v1/auth/login",
        json={
            "identifier": "login@example.com",
            "password": "Incorrect-Password!",
        },
    )
    assert invalid.status_code == 401


def test_refresh_rotates_cookie_and_old_token_is_rejected(client):
    client.post(
        "/api/v1/auth/register",
        json={
            "username": "customer04",
            "email": "refresh@example.com",
            "password": "Strong-Password-2026!",
            "full_name": "Refresh Customer",
        },
    )

    old_cookie = client.cookies.get("restaurant_refresh_token")
    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 200
    new_cookie = client.cookies.get("restaurant_refresh_token")
    assert new_cookie
    assert new_cookie != old_cookie

    # Replaying the old token must fail and revoke the token family.
    replay = client.post(
        "/api/v1/auth/refresh",
        cookies={"restaurant_refresh_token": old_cookie},
    )
    assert replay.status_code == 401

    # The replacement token has now been revoked due to reuse detection.
    after_replay = client.post("/api/v1/auth/refresh")
    assert after_replay.status_code == 401


def test_logout_revokes_refresh_session(client):
    client.post(
        "/api/v1/auth/register",
        json={
            "username": "customer05",
            "email": "logout@example.com",
            "password": "Strong-Password-2026!",
            "full_name": "Logout Customer",
        },
    )

    response = client.post("/api/v1/auth/logout")
    assert response.status_code == 200

    refresh = client.post("/api/v1/auth/refresh")
    assert refresh.status_code == 401


def test_me_requires_valid_access_token(client):
    response = client.get("/api/v1/auth/me")
    assert response.status_code == 401

    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": "Bearer invalid-token"},
    )
    assert response.status_code == 401




def test_customer_reservations_are_private_and_linked(client):
    def register(username, email):
        response = client.post(
            "/api/v1/auth/register",
            json={
                "username": username,
                "email": email,
                "password": "Strong-Password-2026!",
                "full_name": username,
            },
        )
        assert response.status_code == 201, response.text
        return {
            "Authorization": f"Bearer {response.json()['access_token']}"
        }

    customer_a = register("reservation_customer_a", "customer_a@example.com")
    customer_b = register("reservation_customer_b", "customer_b@example.com")

    # Registration must create a linked customer profile.
    first_history = client.get(
        "/api/v1/reservations/mine",
        headers=customer_a,
    )
    assert first_history.status_code == 200, first_history.text
    assert first_history.json() == []

    reservation_payload = {
        "start_time": (
            datetime.now(timezone.utc) + timedelta(days=2)
        ).isoformat(),
        "party_size": 3,
        "duration_minutes": 90,
        "notes": "Customer A reservation",
    }

    created = client.post(
        "/api/v1/reservations/mine",
        json=reservation_payload,
        headers=customer_a,
    )
    assert created.status_code == 201, created.text
    assert created.json()["status"] == "PENDING"

    # The owner can see the reservation.
    own_history = client.get(
        "/api/v1/reservations/mine",
        headers=customer_a,
    )
    assert own_history.status_code == 200
    assert len(own_history.json()) == 1
    assert own_history.json()[0]["id"] == created.json()["id"]

    # A different customer must not see it.
    other_history = client.get(
        "/api/v1/reservations/mine",
        headers=customer_b,
    )
    assert other_history.status_code == 200
    assert other_history.json() == []


def test_customer_reservation_endpoints_require_authentication(client):
    assert client.get("/api/v1/reservations/mine").status_code == 401

    payload = {
        "start_time": (
            datetime.now(timezone.utc) + timedelta(days=2)
        ).isoformat(),
        "party_size": 2,
        "duration_minutes": 90,
    }
    assert (
        client.post("/api/v1/reservations/mine", json=payload).status_code
        == 401
    )
