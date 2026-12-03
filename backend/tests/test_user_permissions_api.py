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
    UserPermissionOverride,
)


@pytest.fixture
def api_context():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    db = Session(engine)

    role = Role(
        name=f"Admin_{uuid.uuid4().hex[:8]}",
        description="Test administrator",
        is_system=True,
    )
    db.add(role)
    db.flush()

    target_role = Role(
        name=f"Staff_{uuid.uuid4().hex[:8]}",
        description="Test staff role",
        is_system=True,
    )
    db.add(target_role)
    db.flush()

    permissions = {}
    for key in (
        "users.read",
        "users.manage_overrides",
        "tables.read",
        "settings.manage",
        "reports.financial",
        "expenses.approve",
    ): 
        item = Permission(
            key=key,
            category=key.split(".")[0],
            description=f"Test permission {key}",
        )
        db.add(item)
        db.flush()
        permissions[key] = item

    for key in (
        "users.read",
        "users.manage_overrides",
        "tables.read",
        "reports.financial",
    ):
        db.add(
            RolePermission(
                role_id=role.id,
                permission_id=permissions[key].id,
            )
        )

    actor = User(
        role_id=role.id,
        username=f"admin_{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex}@example.test",
        password_hash="test-hash",
        full_name="Test Admin",
        is_active=True,
        is_owner=False,
    )
    target = User(
        role_id=target_role.id,
        username=f"staff_{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex}@example.test",
        password_hash="test-hash",
        full_name="Test Staff",
        is_active=True,
        is_owner=False,
    )
    db.add_all([actor, target])
    db.commit()

    def override_db():
        yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: actor

    try:
        yield TestClient(app), db, actor, target, permissions
    finally:
        app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def test_read_user_permissions(api_context):
    client, db, actor, target, permissions = api_context
    response = client.get(f"/api/v1/users/{target.id}/permissions")

    assert response.status_code == 200
    data = response.json()
    assert data["user_id"] == str(target.id)

    table_permission = next(
        item for item in data["permissions"]
        if item["key"] == "tables.read"
    )
    assert table_permission["role_granted"] is False
    assert table_permission["override"] is None
    assert table_permission["effective"] is False


def test_grant_permission_creates_override_and_audit(api_context):
    client, db, actor, target, permissions = api_context
    response = client.put(
        f"/api/v1/users/{target.id}/permission-overrides",
        json={"changes": [
            {"permission_key": "reports.financial", "effect": "GRANT"}
        ]},
    )

    assert response.status_code == 200
    assert response.json()["updated_count"] == 1

    override = db.scalar(
        select(UserPermissionOverride).where(
            UserPermissionOverride.user_id == target.id,
            UserPermissionOverride.permission_id
            == permissions["reports.financial"].id,
        )
    )
    assert override.effect == "GRANT"

    audit = db.scalars(select(AuditLog)).all()
    assert len(audit) == 1
    assert audit[0].actor_user_id == actor.id
    assert audit[0].action == "permission_override.changed"


def test_deny_overrides_role_grant(api_context):
    client, db, actor, target, permissions = api_context
    response = client.put(
        f"/api/v1/users/{target.id}/permission-overrides",
        json={"changes": [
            {"permission_key": "tables.read", "effect": "DENY"}
        ]},
    )

    assert response.status_code == 200
    override = db.scalar(
        select(UserPermissionOverride).where(
            UserPermissionOverride.user_id == target.id,
            UserPermissionOverride.permission_id == permissions["tables.read"].id,
        )
    )
    assert override.effect == "DENY"


def test_inherit_removes_existing_override(api_context):
    client, db, actor, target, permissions = api_context
    db.add(
        UserPermissionOverride(
            user_id=target.id,
            permission_id=permissions["tables.read"].id,
            effect="DENY",
        )
    )
    db.commit()

    response = client.put(
        f"/api/v1/users/{target.id}/permission-overrides",
        json={"changes": [
            {"permission_key": "tables.read", "effect": "INHERIT"}
        ]},
    )

    assert response.status_code == 200
    assert response.json()["updated_count"] == 1

    override = db.scalar(
        select(UserPermissionOverride).where(
            UserPermissionOverride.user_id == target.id,
            UserPermissionOverride.permission_id == permissions["tables.read"].id,
        )
    )
    assert override is None


def test_admin_cannot_delegate_permission_outside_role(api_context):
    client, db, actor, target, permissions = api_context
    response = client.put(
        f"/api/v1/users/{target.id}/permission-overrides",
        json={"changes": [
            {"permission_key": "expenses.approve", "effect": "GRANT"}
        ]},
    )

    assert response.status_code == 403
    assert db.scalars(select(UserPermissionOverride)).all() == []


def test_protected_permission_cannot_be_overridden(api_context):
    client, db, actor, target, permissions = api_context
    response = client.put(
        f"/api/v1/users/{target.id}/permission-overrides",
        json={"changes": [
            {"permission_key": "settings.manage", "effect": "GRANT"}
        ]},
    )

    assert response.status_code == 403
    assert db.scalars(select(UserPermissionOverride)).all() == []


def test_admin_cannot_change_own_overrides(api_context):
    client, db, actor, target, permissions = api_context
    response = client.put(
        f"/api/v1/users/{actor.id}/permission-overrides",
        json={"changes": [
            {"permission_key": "tables.read", "effect": "DENY"}
        ]},
    )

    assert response.status_code == 403


def test_duplicate_permission_keys_rejected(api_context):
    client, db, actor, target, permissions = api_context
    response = client.put(
        f"/api/v1/users/{target.id}/permission-overrides",
        json={"changes": [
            {"permission_key": "tables.read", "effect": "DENY"},
            {"permission_key": "tables.read", "effect": "GRANT"},
        ]},
    )

    assert response.status_code == 422
    assert db.scalars(select(UserPermissionOverride)).all() == []


def test_missing_user_returns_404(api_context):
    client, db, actor, target, permissions = api_context
    response = client.get(
        f"/api/v1/users/{uuid.uuid4()}/permissions"
    )
    assert response.status_code == 404
