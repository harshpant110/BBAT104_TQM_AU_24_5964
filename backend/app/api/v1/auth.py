"""Registration, login, refresh, logout, and identity endpoints."""

import re
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.config import settings
from app.core.rbac import get_effective_permissions
from app.core.refresh_tokens import (
    get_refresh_token_user_id,
    issue_refresh_token,
    revoke_refresh_token,
    rotate_refresh_token,
)
from app.core.security import create_access_token, hash_password, verify_password
from app.db.session import get_db
from app.models.domain import Customer, Role, User
from app.schemas.auth import (
    AccessTokenResponse,
    LoginRequest,
    RegisterRequest,
    UserResponse,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])

REFRESH_COOKIE = "restaurant_refresh_token"
REFRESH_COOKIE_PATH = "/api/v1/auth"
REFRESH_COOKIE_MAX_AGE = 30 * 24 * 60 * 60
TAB_SESSION_HEADER = "X-Tab-Session-ID"


def _refresh_cookie_name(request: Request) -> str:
    tab_id = request.headers.get(TAB_SESSION_HEADER, "")
    if re.fullmatch(r"[a-fA-F0-9-]{36}", tab_id):
        return f"{REFRESH_COOKIE}_{tab_id}"
    # Backward compatibility for existing clients and API tests.
    return REFRESH_COOKIE


def _set_refresh_cookie(
    response: Response, token: str, cookie_name: str
) -> None:
    response.set_cookie(
        key=cookie_name,
        value=token,
        max_age=REFRESH_COOKIE_MAX_AGE,
        httponly=True,
        secure=settings.environment == "production",
        samesite="lax",
        path=REFRESH_COOKIE_PATH,
    )


def _clear_refresh_cookie(response: Response, cookie_name: str) -> None:
    response.delete_cookie(
        key=cookie_name,
        path=REFRESH_COOKIE_PATH,
        httponly=True,
        secure=settings.environment == "production",
        samesite="lax",
    )


def _client_metadata(request: Request) -> tuple[str | None, str | None]:
    user_agent = request.headers.get("user-agent")
    ip_address = request.client.host if request.client else None
    return user_agent, ip_address


@router.post(
    "/register",
    response_model=AccessTokenResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """Create a public Customer account. Staff roles cannot be selected."""
    role = db.scalar(select(Role).where(Role.name == "Customer"))

    if role is None:
        role = Role(
            id=uuid4(),
            name="Customer",
            description="Public customer account",
            is_system=True,
        )
        db.add(role)
        db.flush()

    user = User(
        role_id=role.id,
        username=payload.username,
        email=payload.email.lower(),
        password_hash=hash_password(payload.password),
        full_name=payload.full_name,
        is_active=True,
        is_owner=False,
    )

    try:
        db.add(user)
        db.flush()

        db.add(
            Customer(
                user_id=user.id,
                name=user.full_name,
                email=user.email,
            )
        )
        db.flush()

        user_agent, ip_address = _client_metadata(request)
        refresh_token = issue_refresh_token(
            db,
            user.id,
            user_agent=user_agent,
            ip_address=ip_address,
        )

        access_token = create_access_token(user.id)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username or email is already registered.",
        ) from None

    _set_refresh_cookie(response, refresh_token, _refresh_cookie_name(request))
    return AccessTokenResponse(access_token=access_token)


@router.post("/login", response_model=AccessTokenResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    user = db.scalar(
        select(User).where(
            or_(
                User.username == payload.identifier,
                User.email == payload.identifier.lower(),
            )
        )
    )

    if user is None or not verify_password(
        payload.password,
        user.password_hash,
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username/email or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is inactive.",
        )

    user_agent, ip_address = _client_metadata(request)
    refresh_token = issue_refresh_token(
        db,
        user.id,
        user_agent=user_agent,
        ip_address=ip_address,
    )
    access_token = create_access_token(user.id)

    db.commit()
    _set_refresh_cookie(response, refresh_token, _refresh_cookie_name(request))

    return AccessTokenResponse(access_token=access_token)


@router.post("/refresh", response_model=AccessTokenResponse)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    cookie_name = _refresh_cookie_name(request)
    raw_token = request.cookies.get(cookie_name)

    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token is missing.",
        )

    user_id = get_refresh_token_user_id(db, raw_token)

    if user_id is None:
        # Run the service for a uniform invalid-token path.
        rotate_refresh_token(db, raw_token)
        db.commit()
        _clear_refresh_cookie(response, cookie_name)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token is invalid or expired.",
        )

    user = db.scalar(select(User).where(User.id == user_id))

    if user is None or not user.is_active:
        revoke_refresh_token(db, raw_token)
        db.commit()
        _clear_refresh_cookie(response, cookie_name)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This account is inactive or unavailable.",
        )

    user_agent, ip_address = _client_metadata(request)
    replacement = rotate_refresh_token(
        db,
        raw_token,
        user_agent=user_agent,
        ip_address=ip_address,
    )

    # Commit even on failure: reuse detection may have revoked the family.
    if replacement is None:
        db.commit()
        _clear_refresh_cookie(response, cookie_name)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token is invalid, expired, or already used.",
        )

    access_token = create_access_token(user.id)
    db.commit()
    _set_refresh_cookie(response, replacement, cookie_name)

    return AccessTokenResponse(access_token=access_token)


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    cookie_name = _refresh_cookie_name(request)
    raw_token = request.cookies.get(cookie_name)

    if raw_token:
        revoke_refresh_token(db, raw_token)
        db.commit()

    _clear_refresh_cookie(response, cookie_name)
    return {"message": "Logged out."}


@router.get("/me", response_model=UserResponse)
def read_current_user(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    role = db.get(Role, current_user.role_id)

    if role is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="User role could not be resolved.",
        )

    return UserResponse(
        id=str(current_user.id),
        username=current_user.username,
        email=current_user.email,
        full_name=current_user.full_name,
        is_active=current_user.is_active,
        role=role.name,
        permissions=get_effective_permissions(db, current_user),
    )
