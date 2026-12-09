from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.domain import (
    Permission,
    RolePermission,
    UserPermissionOverride,
)

# These capabilities cannot be delegated through ordinary role grants
# or user-specific overrides.
PROTECTED_PERMISSIONS = {
    "roles.manage_permissions",
    "settings.manage",
}


def _get_permission(db: Session, permission_key: str):
    return db.scalar(select(Permission).where(Permission.key == permission_key))


def _has_role_permission(db: Session, user, permission_id) -> bool:
    return (
        db.scalar(
            select(RolePermission).where(
                RolePermission.role_id == user.role_id,
                RolePermission.permission_id == permission_id,
            )
        )
        is not None
    )


def has_permission(db: Session, user, permission_key: str) -> bool:
    """Resolve protected rules, user overrides, role grants, then default deny."""
    if not user or not user.is_active:
        return False

    permission = _get_permission(db, permission_key)
    if permission is None:
        return False

    if permission_key in PROTECTED_PERMISSIONS:
        return bool(user.is_owner)

    override = db.scalar(
        select(UserPermissionOverride).where(
            UserPermissionOverride.user_id == user.id,
            UserPermissionOverride.permission_id == permission.id,
        )
    )

    if override is not None:
        return override.effect == "GRANT"

    return _has_role_permission(db, user, permission.id)


def get_effective_permissions(db: Session, user) -> list[str]:
    """Return sorted effective permission keys for an active user."""
    if not user or not user.is_active:
        return []

    catalogue = set(db.scalars(select(Permission.key)).all())

    role_grants = set(
        db.scalars(
            select(Permission.key)
            .join(
                RolePermission,
                RolePermission.permission_id == Permission.id,
            )
            .where(RolePermission.role_id == user.role_id)
        ).all()
    )

    overrides = dict(
        db.execute(
            select(Permission.key, UserPermissionOverride.effect)
            .join(
                UserPermissionOverride,
                UserPermissionOverride.permission_id == Permission.id,
            )
            .where(UserPermissionOverride.user_id == user.id)
        ).all()
    )

    effective = set()

    for key in catalogue:
        if key in PROTECTED_PERMISSIONS:
            if user.is_owner:
                effective.add(key)
        elif key in overrides:
            if overrides[key] == "GRANT":
                effective.add(key)
        elif key in role_grants:
            effective.add(key)

    return sorted(effective)


def can_manage_override(
    db: Session,
    actor,
    permission_key: str,
    target_user=None,
    effect: str = "GRANT",
) -> bool:
    """
    Determine whether actor may create/change a staff permission override.

    Owner: may manage non-protected permissions for non-owner accounts.
    Admin: may manage only permissions in their own role defaults,
           and cannot change their own or an Owner's overrides.
    """
    if not actor or not actor.is_active:
        return False

    if effect not in {"GRANT", "DENY"}:
        return False

    if target_user is None or not target_user.is_active:
        return False

    if target_user.id == actor.id or target_user.is_owner:
        return False

    if permission_key in PROTECTED_PERMISSIONS:
        return False

    permission = _get_permission(db, permission_key)
    if permission is None:
        return False

    if actor.is_owner:
        return True

    if not has_permission(db, actor, "users.manage_overrides"):
        return False

    # Admin delegation is limited to permissions in the Admin role itself.
    # An individual GRANT must not become a new delegation source.
    if not _has_role_permission(db, actor, permission.id):
        return False

    # Do not let an Admin delegate a permission they themselves have denied.
    if not has_permission(db, actor, permission_key):
        return False

    return True
