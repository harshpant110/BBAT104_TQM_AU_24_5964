from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.authorization import require_permission
from app.db.session import get_db
from app.models.domain import Permission

router = APIRouter(prefix="/permissions", tags=["Permissions"])


@router.get("/")
def list_permissions(
    current_user=Depends(require_permission("roles.read")),
    db: Session = Depends(get_db),
):
    permissions = db.scalars(
        select(Permission).order_by(
            Permission.category,
            Permission.key,
        )
    ).all()

    return [
        {
            "key": item.key,
            "category": item.category,
            "description": item.description,
        }
        for item in permissions
    ]
