from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.api.pagination import Pagination, pagination_params
from app.db.session import get_db
from app.models.domain import AuditLog, Permission, Role, RolePermission
from app.services.event_broker import publish

router = APIRouter(prefix="/roles", tags=["Roles"])


class RolePermissionsRequest(BaseModel):
    permission_keys: list[str] = Field(max_length=100)


@router.get("/")
def list_roles(
    pagination: Pagination = Depends(pagination_params),
    current_user=Depends(require_permission("roles.read")),
    db: Session = Depends(get_db),
):
    roles = db.scalars(
        select(Role)
        .order_by(Role.name, Role.id)
        .offset(pagination.skip)
        .limit(pagination.limit)
    ).all()
    return [
        {
            "id": str(role.id),
            "name": role.name,
            "description": role.description,
            "is_system": role.is_system,
        }
        for role in roles
    ]


@router.get("/{role_id}/permissions")
def get_role_permissions(
    role_id: UUID,
    current_user=Depends(require_permission("roles.read")),
    db: Session = Depends(get_db),
):
    role = db.get(Role, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found.")

    permissions = db.scalars(
        select(Permission)
        .join(RolePermission, RolePermission.permission_id == Permission.id)
        .where(RolePermission.role_id == role.id)
        .order_by(Permission.key)
    ).all()

    return {
        "role_id": str(role.id),
        "role_name": role.name,
        "permissions": [
            {
                "key": item.key,
                "category": item.category,
                "description": item.description,
            }
            for item in permissions
        ],
    }


@router.put("/{role_id}/permissions")
def replace_role_permissions(
    role_id: UUID,
    payload: RolePermissionsRequest,
    request: Request,
    current_user=Depends(require_permission("roles.manage_permissions")),
    db: Session = Depends(get_db),
):
    role = db.get(Role, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found.")

    if role.name == "Owner":
        raise HTTPException(
            status_code=403,
            detail="The Owner role permission set is protected.",
        )

    keys = payload.permission_keys
    if len(keys) != len(set(keys)):
        raise HTTPException(
            status_code=422,
            detail="Duplicate permission keys are not allowed.",
        )

    permissions = {}
    for key in keys:
        permission = db.scalar(select(Permission).where(Permission.key == key))
        if permission is None:
            raise HTTPException(
                status_code=404,
                detail=f"Unknown permission: {key}",
            )
        if key in {"roles.manage_permissions", "settings.manage"}:
            raise HTTPException(
                status_code=403,
                detail=f"Protected permission cannot be delegated: {key}",
            )
        permissions[key] = permission

    existing = db.scalars(
        select(RolePermission).where(RolePermission.role_id == role.id)
    ).all()

    existing_by_key = {}
    for assignment in existing:
        permission = db.get(Permission, assignment.permission_id)
        if permission is not None:
            existing_by_key[permission.key] = assignment

    old_keys = set(existing_by_key)
    new_keys = set(permissions)
    added = sorted(new_keys - old_keys)
    removed = sorted(old_keys - new_keys)

    client_ip = request.client.host if request.client else None

    for key in removed:
        db.delete(existing_by_key[key])
        db.add(
            AuditLog(
                actor_user_id=current_user.id,
                action="role_permission.removed",
                entity_type="role",
                entity_id=str(role.id),
                details={"role_name": role.name, "permission_key": key},
                ip_address=client_ip,
            )
        )

    for key in added:
        db.add(
            RolePermission(
                role_id=role.id,
                permission_id=permissions[key].id,
            )
        )
        db.add(
            AuditLog(
                actor_user_id=current_user.id,
                action="role_permission.added",
                entity_type="role",
                entity_id=str(role.id),
                details={"role_name": role.name, "permission_key": key},
                ip_address=client_ip,
            )
        )

    db.commit()
    if added or removed:
        publish("access.changed")

    return {
        "role_id": str(role.id),
        "role_name": role.name,
        "added": added,
        "removed": removed,
        "permission_keys": sorted(new_keys),
    }


@router.get("/{role_id}")
def get_role(
    role_id: UUID,
    current_user=Depends(require_permission("roles.read")),
    db: Session = Depends(get_db),
):
    role = db.get(Role, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found.")

    return {
        "id": str(role.id),
        "name": role.name,
        "description": role.description,
        "is_system": role.is_system,
    }
