import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.dependencies import get_current_user
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models import (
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

    permission = Permission(
        key="roles.read",
        category="roles",
        description="Read role definitions",
    )
    db.add(permission)
    db.flush()

    db.add(
        RolePermission(
            role_id=role.id,
            permission_id=permission.id,
        )
    )

    user = User(
        role_id=role.id,
        username=f"admin_{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex}@example.test",
        password_hash="test-hash",
        full_name="Test Admin",
        is_active=True,
        is_owner=False,
    )
    db.add(user)
    db.commit()

    def override_db():
        yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: user

    try:
        yield TestClient(app), db, user, role
    finally:
        app.dependency_overrides.clear()
        db.close()
        engine.dispose()


def test_auth_me_returns_effective_permissions(api_context):
    client, db, user, role = api_context

    financial = Permission(
        key="reports.financial",
        category="reports",
        description="View financial reports",
    )
    protected_role = Permission(
        key="roles.manage_permissions",
        category="roles",
        description="Manage role permissions",
    )
    protected_settings = Permission(
        key="settings.manage",
        category="settings",
        description="Manage protected settings",
    )
    db.add_all([financial, protected_role, protected_settings])
    db.flush()

    # Explicitly deny a role grant and grant a permission individually.
    db.add_all(
        [
            UserPermissionOverride(
                user_id=user.id,
                permission_id=db.query(Permission).filter_by(key="roles.read").one().id,
                effect="DENY",
            ),
            UserPermissionOverride(
                user_id=user.id,
                permission_id=financial.id,
                effect="GRANT",
            ),
            # Protected permissions must not be delegated to non-owners.
            UserPermissionOverride(
                user_id=user.id,
                permission_id=protected_role.id,
                effect="GRANT",
            ),
            UserPermissionOverride(
                user_id=user.id,
                permission_id=protected_settings.id,
                effect="GRANT",
            ),
        ]
    )
    db.commit()

    response = client.get("/api/v1/auth/me")
    assert response.status_code == 200, response.text

    data = response.json()
    assert data["role"] == role.name
    assert data["permissions"] == ["reports.financial"]

    # Owner-only permissions are available to an active Owner.
    user.is_owner = True
    db.commit()

    owner_response = client.get("/api/v1/auth/me")
    assert owner_response.status_code == 200, owner_response.text
    owner_permissions = owner_response.json()["permissions"]

    assert "roles.manage_permissions" in owner_permissions
    assert "settings.manage" in owner_permissions
    assert "reports.financial" in owner_permissions
    assert "roles.read" not in owner_permissions


def test_roles_endpoint(api_context):
    client, db, user, role = api_context
    response = client.get("/api/v1/roles")
    assert response.status_code == 200
    assert any(item["id"] == str(role.id) for item in response.json())


def test_role_detail_endpoint(api_context):
    client, db, user, role = api_context
    response = client.get(f"/api/v1/roles/{role.id}")
    assert response.status_code == 200
    assert response.json()["name"] == role.name


def test_role_permissions_endpoint(api_context):
    client, db, user, role = api_context
    response = client.get(f"/api/v1/roles/{role.id}/permissions")
    assert response.status_code == 200
    assert response.json()["permissions"][0]["key"] == "roles.read"


def test_permission_catalogue_endpoint(api_context):
    client, db, user, role = api_context
    response = client.get("/api/v1/permissions")
    assert response.status_code == 200
    assert any(item["key"] == "roles.read" for item in response.json())


def test_missing_role_returns_404(api_context):
    client, db, user, role = api_context
    response = client.get(f"/api/v1/roles/{uuid.uuid4()}")
    assert response.status_code == 404


def test_missing_role_permissions_returns_404(api_context):
    client, db, user, role = api_context
    response = client.get(f"/api/v1/roles/{uuid.uuid4()}/permissions")
    assert response.status_code == 404


def test_user_without_permission_gets_403(api_context):
    client, db, user, role = api_context
    assignment = db.query(RolePermission).filter_by(role_id=role.id).first()
    db.delete(assignment)
    db.commit()

    response = client.get("/api/v1/roles")
    assert response.status_code == 403


def test_roles_list_pagination(api_context):
    client, db, user, role = api_context

    second_role = Role(
        name="ZZZ Pagination Role",
        description="Second pagination test role",
        is_system=True,
    )
    db.add(second_role)
    db.commit()

    first = client.get("/api/v1/roles?skip=0&limit=1")
    second = client.get("/api/v1/roles?skip=1&limit=1")

    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert len(first.json()) == len(second.json()) == 1
    assert first.json()[0]["id"] == str(role.id)
    assert second.json()[0]["id"] == str(second_role.id)
