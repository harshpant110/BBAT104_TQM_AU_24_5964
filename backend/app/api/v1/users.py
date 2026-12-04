from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.core.rbac import PROTECTED_PERMISSIONS, can_manage_override
from app.db.session import get_db
from app.models.domain import (
    AuditLog,
    Permission,
    RolePermission,
    User,
    UserPermissionOverride,
)

router = APIRouter(prefix="/users", tags=["User Permissions"])


class PermissionChange(BaseModel):
    permission_key: str = Field(min_length=1, max_length=150)
    effect: Literal["GRANT", "DENY", "INHERIT"]


class PermissionOverrideRequest(BaseModel):
    changes: list[PermissionChange] = Field(min_length=1)


@router.get("/{user_id}/permissions")
def get_user_permissions(
    user_id: UUID,
    current_user=Depends(require_permission("users.read")),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found.")

    role_grants = set(
        db.scalars(
            select(Permission.key)
            .join(
                RolePermission,
                RolePermission.permission_id == Permission.id,
            )
            .where(RolePermission.role_id == target.role_id)
        ).all()
    )

    overrides = {
        item.permission_id: item.effect
        for item in db.scalars(
            select(UserPermissionOverride).where(
                UserPermissionOverride.user_id == target.id
            )
        ).all()
    }

    catalogue = db.scalars(
        select(Permission).order_by(Permission.category, Permission.key)
    ).all()

    result = []
    for permission in catalogue:
        role_granted = permission.key in role_grants
        override = overrides.get(permission.id)

        if permission.key in PROTECTED_PERMISSIONS:
            effective = bool(target.is_owner)
        elif override is not None:
            effective = override == "GRANT"
        else:
            effective = role_granted

        result.append(
            {
                "key": permission.key,
                "category": permission.category,
                "description": permission.description,
                "role_granted": role_granted,
                "override": override,
                "effective": effective,
            }
        )

    return {
        "user_id": str(target.id),
        "username": target.username,
        "role_id": str(target.role_id),
        "is_active": target.is_active,
        "is_owner": target.is_owner,
        "permissions": result,
    }


@router.put("/{user_id}/permission-overrides")
def update_user_permission_overrides(
    user_id: UUID,
    payload: PermissionOverrideRequest,
    request: Request,
    current_user=Depends(require_permission("users.manage_overrides")),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found.")

    if not target.is_active:
        raise HTTPException(
            status_code=409,
            detail="Cannot modify permissions for an inactive user.",
        )

    if target.id == current_user.id or target.is_owner:
        raise HTTPException(
            status_code=403,
            detail="You cannot modify your own permissions or an Owner account.",
        )

    keys = [item.permission_key for item in payload.changes]
    if len(keys) != len(set(keys)):
        raise HTTPException(
            status_code=422,
            detail="Each permission may appear only once per request.",
        )

    # Validate every requested change before modifying any records.
    validated = []
    for change in payload.changes:
        permission = db.scalar(
            select(Permission).where(Permission.key == change.permission_key)
        )
        if permission is None:
            raise HTTPException(
                status_code=404,
                detail=f"Unknown permission: {change.permission_key}",
            )

        existing = db.scalar(
            select(UserPermissionOverride).where(
                UserPermissionOverride.user_id == target.id,
                UserPermissionOverride.permission_id == permission.id,
            )
        )

        # INHERIT removes an existing override. Authorize that removal
        # using its existing effect, or GRANT when no override exists.
        authorization_effect = (
            existing.effect
            if change.effect == "INHERIT" and existing is not None
            else "GRANT"
            if change.effect == "INHERIT"
            else change.effect
        )

        if not can_manage_override(
            db,
            current_user,
            permission.key,
            target_user=target,
            effect=authorization_effect,
        ):
            raise HTTPException(
                status_code=403,
                detail=f"Not authorized to modify {permission.key}.",
            )

        validated.append((permission, existing, change.effect))

    changed = []
    for permission, existing, new_effect in validated:
        previous_effect = existing.effect if existing is not None else None

        if new_effect == "INHERIT":
            if existing is None:
                continue
            db.delete(existing)
        elif existing is None:
            db.add(
                UserPermissionOverride(
                    user_id=target.id,
                    permission_id=permission.id,
                    effect=new_effect,
                )
            )
        elif existing.effect == new_effect:
            continue
        else:
            existing.effect = new_effect

        changed.append(
            {
                "permission_key": permission.key,
                "previous_effect": previous_effect or "INHERIT",
                "new_effect": new_effect,
            }
        )

        db.add(
            AuditLog(
                actor_user_id=current_user.id,
                action="permission_override.changed",
                entity_type="user_permission_override",
                entity_id=str(target.id),
                details={
                    "permission_key": permission.key,
                    "previous_effect": previous_effect or "INHERIT",
                    "new_effect": new_effect,
                    "target_username": target.username,
                },
                ip_address=(request.client.host if request.client else None),
            )
        )

    db.commit()

    return {
        "user_id": str(target.id),
        "updated_count": len(changed),
        "changes": changed,
    }
