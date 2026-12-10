import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.dependencies import get_current_user
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.domain import (
    AuditLog,
    Permission,
    Role,
    RolePermission,
    User,
)


@pytest.fixture
def users_api_context():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    db = Session(engine, expire_on_commit=False)

    admin_role = Role(
        name="Admin",
        description="Account-management test role",
        is_system=True,
    )
    cashier_role = Role(
        name=f"Test Cashier {uuid.uuid4().hex[:8]}",
        description="Target staff role",
        is_system=True,
    )
    owner_role = Role(
        name="Owner",
        description="Owner test role",
        is_system=True,
    )
    db.add_all([admin_role, cashier_role, owner_role])
    db.flush()

    permission_keys = (
        "users.read",
        "users.create",
        "users.assign_role",
        "users.manage_status",
        "users.manage_overrides",
    )
    for key in permission_keys:
        permission = Permission(
            key=key,
            category="users",
            description=f"Test permission: {key}",
        )
        db.add(permission)
        db.flush()
        db.add(
            RolePermission(
                role_id=admin_role.id,
                permission_id=permission.id,
            )
        )

    actor = User(
        role_id=admin_role.id,
        username=f"test_admin_{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex}@example.test",
        password_hash="test-hash",
        full_name="Test Administrator",
        is_active=True,
        is_owner=False,
    )
    db.add(actor)
    db.commit()

    def override_db():
        yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: actor

    try:
        yield TestClient(app), db, actor, {
            "admin": admin_role,
            "cashier": cashier_role,
            "owner": owner_role,
        }
    finally:
        app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def create_target(db, role, *, is_owner=False, username=None):
    suffix = uuid.uuid4().hex[:8]
    user = User(
        role_id=role.id,
        username=username or f"target_{suffix}",
        email=f"{suffix}@example.test",
        password_hash="existing-hash",
        full_name="Target User",
        is_active=True,
        is_owner=is_owner,
    )
    db.add(user)
    db.commit()
    return user


def create_payload(role_id, **overrides):
    payload = {
        "username": f"new_user_{uuid.uuid4().hex[:8]}",
        "email": f"{uuid.uuid4().hex}@example.test",
        "full_name": "New Staff Member",
        "password": "StrongPassword123!",
        "role_id": str(role_id),
    }
    payload.update(overrides)
    return payload


def test_list_users_requires_permission(users_api_context):
    client, db, actor, roles = users_api_context

    response = client.get("/api/v1/users/")

    assert response.status_code == 200, response.text
    assert any(item["id"] == str(actor.id) for item in response.json())


def test_create_user_and_write_audit_log(users_api_context):
    client, db, actor, roles = users_api_context
    payload = create_payload(roles["cashier"].id)

    response = client.post("/api/v1/users/", json=payload)

    assert response.status_code == 201, response.text
    data = response.json()
    assert data["username"] == payload["username"]
    assert data["role_name"] == roles["cashier"].name
    assert data["is_active"] is True
    assert data["is_owner"] is False

    created = db.get(User, uuid.UUID(data["id"]))
    assert created is not None
    assert created.password_hash != payload["password"]

    audit = db.scalar(
        select(AuditLog).where(
            AuditLog.action == "user.created",
            AuditLog.entity_id == str(created.id),
        )
    )
    assert audit is not None
    assert audit.actor_user_id == actor.id


def test_create_user_rejects_duplicate_username(users_api_context):
    client, db, actor, roles = users_api_context
    payload = create_payload(roles["cashier"].id)
    first = client.post("/api/v1/users/", json=payload)
    assert first.status_code == 201, first.text

    duplicate = create_payload(
        roles["cashier"].id,
        username=payload["username"],
    )
    response = client.post("/api/v1/users/", json=duplicate)

    assert response.status_code == 409


def test_non_owner_cannot_create_admin(users_api_context):
    client, db, actor, roles = users_api_context
    response = client.post(
        "/api/v1/users/",
        json=create_payload(roles["admin"].id),
    )

    assert response.status_code == 403


def test_owner_role_cannot_be_assigned_even_by_owner(users_api_context):
    client, db, actor, roles = users_api_context
    actor.is_owner = True
    db.commit()

    response = client.post(
        "/api/v1/users/",
        json=create_payload(roles["owner"].id),
    )

    assert response.status_code == 403


def test_assign_role_and_write_audit_log(users_api_context):
    client, db, actor, roles = users_api_context
    target = create_target(db, roles["cashier"])

    new_role = Role(
        name=f"Test Waiter {uuid.uuid4().hex[:8]}",
        description="Another staff role",
        is_system=True,
    )
    db.add(new_role)
    db.commit()

    response = client.patch(
        f"/api/v1/users/{target.id}/role",
        json={"role_id": str(new_role.id)},
    )

    assert response.status_code == 200, response.text
    assert response.json()["role_id"] == str(new_role.id)

    db.refresh(target)
    assert target.role_id == new_role.id

    audit = db.scalar(
        select(AuditLog).where(
            AuditLog.action == "user.role_changed",
            AuditLog.entity_id == str(target.id),
        )
    )
    assert audit is not None
    assert audit.actor_user_id == actor.id


def test_cannot_change_own_role(users_api_context):
    client, db, actor, roles = users_api_context

    response = client.patch(
        f"/api/v1/users/{actor.id}/role",
        json={"role_id": str(roles["cashier"].id)},
    )

    assert response.status_code == 403


def test_cannot_change_owner_role(users_api_context):
    client, db, actor, roles = users_api_context
    owner = create_target(db, roles["owner"], is_owner=True)

    response = client.patch(
        f"/api/v1/users/{owner.id}/role",
        json={"role_id": str(roles["cashier"].id)},
    )

    assert response.status_code == 403


def test_status_change_persists_and_writes_audit_log(users_api_context):
    client, db, actor, roles = users_api_context
    target = create_target(db, roles["cashier"])

    response = client.patch(
        f"/api/v1/users/{target.id}/status",
        json={"is_active": False},
    )

    assert response.status_code == 200, response.text
    assert response.json()["is_active"] is False

    db.refresh(target)
    assert target.is_active is False

    audit = db.scalar(
        select(AuditLog).where(
            AuditLog.action == "user.status_changed",
            AuditLog.entity_id == str(target.id),
        )
    )
    assert audit is not None
    assert audit.actor_user_id == actor.id
    assert audit.details["is_active"] is False


def test_cannot_change_own_status(users_api_context):
    client, db, actor, roles = users_api_context

    response = client.patch(
        f"/api/v1/users/{actor.id}/status",
        json={"is_active": False},
    )

    assert response.status_code == 403


def test_cannot_deactivate_owner(users_api_context):
    client, db, actor, roles = users_api_context
    owner = create_target(db, roles["owner"], is_owner=True)

    response = client.patch(
        f"/api/v1/users/{owner.id}/status",
        json={"is_active": False},
    )

    assert response.status_code == 403


def test_create_user_requires_both_permissions(users_api_context):
    client, db, actor, roles = users_api_context

    assignment = db.scalar(
        select(RolePermission)
        .join(Permission)
        .where(
            RolePermission.role_id == actor.role_id,
            Permission.key == "users.assign_role",
        )
    )
    assert assignment is not None
    db.delete(assignment)
    db.commit()

    response = client.post(
        "/api/v1/users/",
        json=create_payload(roles["cashier"].id),
    )

    assert response.status_code == 403


def test_owner_can_assign_admin_role(users_api_context):
    client, db, actor, roles = users_api_context

    actor.is_owner = True
    db.commit()

    target = create_target(db, roles["cashier"])

    response = client.patch(
        f"/api/v1/users/{target.id}/role",
        json={"role_id": str(roles["admin"].id)},
    )

    assert response.status_code == 200, response.text
    assert response.json()["role_name"] == "Admin"

    db.refresh(target)
    assert target.role_id == roles["admin"].id


def test_owner_can_assign_admin_role(users_api_context):
    client, db, actor, roles = users_api_context

    actor.is_owner = True
    db.commit()

    target = create_target(db, roles["cashier"])

    response = client.patch(
        f"/api/v1/users/{target.id}/role",
        json={"role_id": str(roles["admin"].id)},
    )

    assert response.status_code == 200, response.text
    assert response.json()["role_name"] == "Admin"

    db.refresh(target)
    assert target.role_id == roles["admin"].id
