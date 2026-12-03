import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.authorization import require_permission
from app.core.rbac import (
    PROTECTED_PERMISSIONS,
    can_manage_override,
    has_permission,
)
from app.db.base import Base
from app.models import (
    Permission,
    Role,
    RolePermission,
    User,
    UserPermissionOverride,
)


def setup_database():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    return Session(engine)


def make_user(db, role_name="Waiter", is_owner=False, is_active=True):
    role = Role(name=role_name, description="Test role", is_system=True)
    db.add(role)
    db.flush()

    user = User(
        role_id=role.id,
        username=f"user_{uuid.uuid4().hex[:12]}",
        email=f"{uuid.uuid4().hex}@example.test",
        password_hash="test-hash",
        full_name="Test User",
        is_active=is_active,
        is_owner=is_owner,
    )
    db.add(user)
    db.flush()
    return user


def add_permission(db, key):
    permission = Permission(
        key=key,
        category="test",
        description="Test permission",
    )
    db.add(permission)
    db.flush()
    return permission


def grant_role_permission(db, user, key):
    permission = add_permission(db, key)
    db.add(
        RolePermission(
            role_id=user.role_id,
            permission_id=permission.id,
        )
    )
    db.flush()
    return permission


def set_override(db, user, permission, effect):
    db.add(
        UserPermissionOverride(
            user_id=user.id,
            permission_id=permission.id,
            effect=effect,
        )
    )
    db.flush()


def test_missing_permission_is_denied():
    with setup_database() as db:
        user = make_user(db)
        assert not has_permission(db, user, "unknown.permission")


def test_role_grant_allows_permission():
    with setup_database() as db:
        user = make_user(db)
        grant_role_permission(db, user, "orders.create")
        assert has_permission(db, user, "orders.create")


def test_deny_overrides_role_grant():
    with setup_database() as db:
        user = make_user(db)
        permission = grant_role_permission(db, user, "orders.create")
        set_override(db, user, permission, "DENY")
        assert not has_permission(db, user, "orders.create")


def test_grant_overrides_missing_role_grant():
    with setup_database() as db:
        user = make_user(db)
        permission = add_permission(db, "customers.read")
        set_override(db, user, permission, "GRANT")
        assert has_permission(db, user, "customers.read")


def test_inactive_user_is_denied():
    with setup_database() as db:
        user = make_user(db, is_active=False)
        assert not has_permission(db, user, "orders.create")


def test_business_permissions_are_not_hardcoded_owner_only():
    assert "payments.refund" not in PROTECTED_PERMISSIONS
    assert "expenses.approve" not in PROTECTED_PERMISSIONS
    assert "registers.reconcile" not in PROTECTED_PERMISSIONS
    assert "reports.financial" not in PROTECTED_PERMISSIONS


def test_protected_permission_is_owner_only():
    with setup_database() as db:
        permission = add_permission(db, "settings.manage")
        admin = make_user(db, role_name="Admin")
        owner = make_user(db, role_name="Owner", is_owner=True)

        set_override(db, admin, permission, "GRANT")

        assert not has_permission(db, admin, "settings.manage")
        assert has_permission(db, owner, "settings.manage")


def test_admin_cannot_manage_override_without_permission():
    with setup_database() as db:
        admin = make_user(db, role_name="Admin")
        target = make_user(db, role_name="Waiter")
        grant_role_permission(db, target, "orders.create")

        assert not can_manage_override(
            db, admin, "orders.create", target, "GRANT"
        )


def test_admin_can_delegate_role_permission_to_staff():
    with setup_database() as db:
        admin = make_user(db, role_name="Admin")
        target = make_user(db, role_name="Waiter")

        grant_role_permission(db, admin, "users.manage_overrides")
        grant_role_permission(db, admin, "orders.create")

        assert can_manage_override(
            db, admin, "orders.create", target, "GRANT"
        )


def test_admin_cannot_delegate_permission_they_do_not_hold():
    with setup_database() as db:
        admin = make_user(db, role_name="Admin")
        target = make_user(db, role_name="Waiter")

        grant_role_permission(db, admin, "users.manage_overrides")
        grant_role_permission(db, target, "reports.financial")

        assert not can_manage_override(
            db, admin, "reports.financial", target, "GRANT"
        )


def test_admin_cannot_change_owner_override():
    with setup_database() as db:
        admin = make_user(db, role_name="Admin")
        owner = make_user(db, role_name="Owner", is_owner=True)

        grant_role_permission(db, admin, "users.manage_overrides")
        grant_role_permission(db, admin, "orders.create")

        assert not can_manage_override(
            db, admin, "orders.create", owner, "DENY"
        )


def test_admin_cannot_change_own_override():
    with setup_database() as db:
        admin = make_user(db, role_name="Admin")
        grant_role_permission(db, admin, "users.manage_overrides")
        grant_role_permission(db, admin, "orders.create")

        assert not can_manage_override(
            db, admin, "orders.create", admin, "DENY"
        )


def test_owner_can_manage_staff_override():
    with setup_database() as db:
        owner = make_user(db, role_name="Owner", is_owner=True)
        target = make_user(db, role_name="Waiter")
        add_permission(db, "orders.create")

        assert can_manage_override(
            db, owner, "orders.create", target, "GRANT"
        )


def test_owner_cannot_delegate_protected_permission():
    with setup_database() as db:
        owner = make_user(db, role_name="Owner", is_owner=True)
        target = make_user(db, role_name="Admin")
        add_permission(db, "settings.manage")

        assert not can_manage_override(
            db, owner, "settings.manage", target, "GRANT"
        )


def test_invalid_override_effect_is_rejected():
    with setup_database() as db:
        owner = make_user(db, role_name="Owner", is_owner=True)
        target = make_user(db, role_name="Waiter")
        add_permission(db, "orders.create")

        assert not can_manage_override(
            db, owner, "orders.create", target, "INHERIT"
        )


def test_fastapi_dependency_allows_authorized_user():
    with setup_database() as db:
        user = make_user(db)
        grant_role_permission(db, user, "orders.create")

        dependency = require_permission("orders.create")
        assert dependency(current_user=user, db=db) is user


def test_fastapi_dependency_rejects_unauthorized_user():
    with setup_database() as db:
        user = make_user(db)
        dependency = require_permission("orders.create")

        with pytest.raises(HTTPException) as error:
            dependency(current_user=user, db=db)

        assert error.value.status_code == 403
