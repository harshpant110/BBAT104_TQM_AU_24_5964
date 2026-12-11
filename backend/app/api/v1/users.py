from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.core.rbac import PROTECTED_PERMISSIONS, can_manage_override
from app.core.security import hash_password
from app.db.session import get_db
from app.models.domain import (
    AuditLog,
    Permission,
    Role,
    RolePermission,
    User,
    UserPermissionOverride,
)
from app.services.event_broker import publish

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
    if changed:
        publish("access.changed")

    return {
        "user_id": str(target.id),
        "updated_count": len(changed),
        "changes": changed,
    }


# ---------------------------------------------------------------------------
# Account management
# ---------------------------------------------------------------------------

class CreateManagedUserRequest(BaseModel):
    username: str = Field(min_length=3, max_length=80, pattern=r"^[a-zA-Z0-9_.-]+$")
    email: str = Field(min_length=5, max_length=255)
    full_name: str = Field(min_length=2, max_length=150)
    password: str = Field(min_length=12, max_length=128)
    role_id: UUID


class AssignUserRoleRequest(BaseModel):
    role_id: UUID


class SetUserStatusRequest(BaseModel):
    is_active: bool


def _managed_user_response(user: User, role: Role) -> dict:
    return {
        "id": str(user.id),
        "username": user.username,
        "email": user.email,
        "full_name": user.full_name,
        "role_id": str(role.id),
        "role_name": role.name,
        "is_active": user.is_active,
        "is_owner": user.is_owner,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


def _validate_assignable_role(role: Role | None, actor: User) -> None:
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found.")

    if role.name == "Owner":
        raise HTTPException(
            status_code=403,
            detail="Owner role assignment is protected.",
        )

    if role.name == "Admin" and not actor.is_owner:
        raise HTTPException(
            status_code=403,
            detail="Only the Owner can assign the Admin role.",
        )


@router.get("/")
def list_managed_users(
    skip: int = 0,
    limit: int = 100,
    current_user=Depends(require_permission("users.read")),
    db: Session = Depends(get_db),
):
    if skip < 0 or limit < 1 or limit > 200:
        raise HTTPException(status_code=422, detail="Invalid pagination.")

    rows = db.execute(
        select(User, Role)
        .join(Role, Role.id == User.role_id)
        .order_by(User.created_at.desc(), User.username.asc())
        .offset(skip)
        .limit(limit)
    ).all()

    return [_managed_user_response(user, role) for user, role in rows]


@router.post("/", status_code=201)
def create_managed_user(
    payload: CreateManagedUserRequest,
    request: Request,
    current_user=Depends(require_permission("users.create")),
    role_actor=Depends(require_permission("users.assign_role")),
    db: Session = Depends(get_db),
):
    role = db.get(Role, payload.role_id)
    _validate_assignable_role(role, current_user)

    user = User(
        role_id=role.id,
        username=payload.username.strip(),
        email=payload.email.strip().lower(),
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        is_active=True,
        is_owner=False,
    )

    try:
        db.add(user)
        db.flush()
        db.add(
            AuditLog(
                actor_user_id=current_user.id,
                action="user.created",
                entity_type="user",
                entity_id=str(user.id),
                details={
                    "username": user.username,
                    "role": role.name,
                },
                ip_address=request.client.host if request.client else None,
            )
        )
        db.commit()
        publish("access.changed")
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Username or email is already registered.",
        ) from None

    return _managed_user_response(user, role)


@router.patch("/{user_id}/role")
def assign_managed_user_role(
    user_id: UUID,
    payload: AssignUserRoleRequest,
    request: Request,
    current_user=Depends(require_permission("users.assign_role")),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found.")

    if target.id == current_user.id:
        raise HTTPException(status_code=403, detail="You cannot change your own role.")

    if target.is_owner:
        raise HTTPException(status_code=403, detail="Owner accounts are protected.")

    role = db.get(Role, payload.role_id)
    _validate_assignable_role(role, current_user)

    previous_role = db.get(Role, target.role_id)
    target.role_id = role.id

    db.add(
        AuditLog(
            actor_user_id=current_user.id,
            action="user.role_changed",
            entity_type="user",
            entity_id=str(target.id),
            details={
                "username": target.username,
                "previous_role": previous_role.name if previous_role else None,
                "new_role": role.name,
            },
            ip_address=request.client.host if request.client else None,
        )
    )
    db.commit()
    publish("access.changed")
    db.refresh(target)

    return _managed_user_response(target, role)


@router.patch("/{user_id}/status")
def set_managed_user_status(
    user_id: UUID,
    payload: SetUserStatusRequest,
    request: Request,
    current_user=Depends(require_permission("users.manage_status")),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found.")

    if target.id == current_user.id:
        raise HTTPException(
            status_code=403,
            detail="You cannot change your own account status.",
        )

    if target.is_owner:
        raise HTTPException(status_code=403, detail="Owner accounts are protected.")

    if target.is_active == payload.is_active:
        role = db.get(Role, target.role_id)
        return _managed_user_response(target, role)

    target.is_active = payload.is_active
    db.add(
        AuditLog(
            actor_user_id=current_user.id,
            action="user.status_changed",
            entity_type="user",
            entity_id=str(target.id),
            details={
                "username": target.username,
                "is_active": payload.is_active,
            },
            ip_address=request.client.host if request.client else None,
        )
    )
    db.commit()
    publish("access.changed")
    db.refresh(target)

    role = db.get(Role, target.role_id)
    return _managed_user_response(target, role)
