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
from app.models.domain import AuditLog, Permission, Role, RolePermission, User


@pytest.fixture
def context():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    db = Session(engine)

    owner_role = Role(
        name="Owner",
        description="Owner",
        is_system=True,
    )
    manager_role = Role(
        name=f"Manager_{uuid.uuid4().hex[:8]}",
        description="Manager",
        is_system=True,
    )
    db.add_all([owner_role, manager_role])
    db.flush()

    permissions = {}
    for key in (
        "roles.manage_permissions",
        "roles.read",
        "settings.manage",
        "tables.read",
        "menu.read",
        "reports.financial",
    ):
        item = Permission(
            key=key,
            category=key.split(".")[0],
            description=key,
        )
        db.add(item)
        db.flush()
        permissions[key] = item

    db.add(
        RolePermission(
            role_id=manager_role.id,
            permission_id=permissions["tables.read"].id,
        )
    )

    actor = User(
        role_id=owner_role.id,
        username=f"owner_{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex}@example.test",
        password_hash="test-hash",
        full_name="Test Owner",
        is_active=True,
        is_owner=True,
    )
    db.add(actor)
    db.commit()

    def override_db():
        yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: actor

    try:
        yield TestClient(app), db, actor, owner_role, manager_role, permissions
    finally:
        app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def test_owner_replaces_role_permissions_and_audits(context):
    client, db, actor, owner_role, manager, permissions = context

    response = client.put(
        f"/api/v1/roles/{manager.id}/permissions",
        json={"permission_keys": ["menu.read", "reports.financial"]},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["added"] == ["menu.read", "reports.financial"]
    assert data["removed"] == ["tables.read"]

    current = db.scalars(
        select(RolePermission).where(RolePermission.role_id == manager.id)
    ).all()
    current_ids = {item.permission_id for item in current}
    assert current_ids == {
        permissions["menu.read"].id,
        permissions["reports.financial"].id,
    }

    audit = db.scalars(select(AuditLog)).all()
    assert len(audit) == 3
    assert all(item.actor_user_id == actor.id for item in audit)


def test_non_owner_cannot_change_role_permissions(context):
    client, db, actor, owner_role, manager, permissions = context
    actor.is_owner = False
    db.commit()

    response = client.put(
        f"/api/v1/roles/{manager.id}/permissions",
        json={"permission_keys": ["menu.read"]},
    )

    assert response.status_code == 403


def test_owner_role_is_immutable(context):
    client, db, actor, owner_role, manager, permissions = context

    response = client.put(
        f"/api/v1/roles/{owner_role.id}/permissions",
        json={"permission_keys": ["menu.read"]},
    )

    assert response.status_code == 403


def test_protected_permission_cannot_be_delegated(context):
    client, db, actor, owner_role, manager, permissions = context

    response = client.put(
        f"/api/v1/roles/{manager.id}/permissions",
        json={"permission_keys": ["settings.manage"]},
    )

    assert response.status_code == 403


def test_unknown_permission_rejected_without_changes(context):
    client, db, actor, owner_role, manager, permissions = context

    response = client.put(
        f"/api/v1/roles/{manager.id}/permissions",
        json={"permission_keys": ["unknown.permission"]},
    )

    assert response.status_code == 404
    assignments = db.scalars(
        select(RolePermission).where(RolePermission.role_id == manager.id)
    ).all()
    assert len(assignments) == 1


def test_duplicate_permission_keys_rejected(context):
    client, db, actor, owner_role, manager, permissions = context

    response = client.put(
        f"/api/v1/roles/{manager.id}/permissions",
        json={"permission_keys": ["menu.read", "menu.read"]},
    )

    assert response.status_code == 422


def test_missing_role_returns_404(context):
    client, db, actor, owner_role, manager, permissions = context

    response = client.put(
        f"/api/v1/roles/{uuid.uuid4()}/permissions",
        json={"permission_keys": []},
    )

    assert response.status_code == 404


def test_noop_update_creates_no_audit_records(context):
    client, db, actor, owner_role, manager, permissions = context

    response = client.put(
        f"/api/v1/roles/{manager.id}/permissions",
        json={"permission_keys": ["tables.read"]},
    )

    assert response.status_code == 200
    assert response.json()["added"] == []
    assert response.json()["removed"] == []
    assert db.scalars(select(AuditLog)).all() == []
