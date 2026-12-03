"""Refresh-token issuance, rotation, and revocation."""

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models.domain import RefreshToken

REFRESH_TOKEN_LIFETIME = timedelta(days=30)


def _hash_token(token: str) -> str:
    """Return a deterministic SHA-256 digest of a raw token."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _new_raw_token() -> str:
    """Generate a cryptographically secure opaque token."""
    return secrets.token_urlsafe(64)


def issue_refresh_token(
    db: Session,
    user_id: uuid.UUID,
    *,
    user_agent: str | None = None,
    ip_address: str | None = None,
    expires_in: timedelta = REFRESH_TOKEN_LIFETIME,
) -> str:
    """Issue a refresh token. The caller owns the transaction."""
    raw_token = _new_raw_token()

    record = RefreshToken(
        user_id=user_id,
        token_hash=_hash_token(raw_token),
        family_id=uuid.uuid4(),
        expires_at=datetime.now(timezone.utc) + expires_in,
        user_agent=user_agent[:512] if user_agent else None,
        ip_address=ip_address,
    )

    db.add(record)
    db.flush()
    return raw_token


def rotate_refresh_token(
    db: Session,
    raw_token: str,
    *,
    user_agent: str | None = None,
    ip_address: str | None = None,
) -> str | None:
    """Rotate a token. Return None for invalid, expired, or reused tokens.

    If a revoked token is reused, all still-active tokens in its family
    are revoked. The caller must commit the transaction, including when
    this function returns None, to persist reuse detection.
    """
    if not raw_token:
        return None

    record = db.scalar(
        select(RefreshToken)
        .where(RefreshToken.token_hash == _hash_token(raw_token))
        .with_for_update()
    )

    if record is None:
        return None

    now = datetime.now(timezone.utc)

    if record.revoked_at is not None:
        db.execute(
            update(RefreshToken)
            .where(
                RefreshToken.family_id == record.family_id,
                RefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
        db.flush()
        return None

    expires_at = record.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)

    if expires_at <= now:
        record.revoked_at = now
        db.flush()
        return None

    replacement = _new_raw_token()
    replacement_hash = _hash_token(replacement)

    record.revoked_at = now
    record.replaced_by_hash = replacement_hash

    db.add(
        RefreshToken(
            user_id=record.user_id,
            token_hash=replacement_hash,
            family_id=record.family_id,
            expires_at=now + REFRESH_TOKEN_LIFETIME,
            user_agent=user_agent[:512] if user_agent else None,
            ip_address=ip_address,
        )
    )

    db.flush()
    return replacement


def revoke_refresh_token(db: Session, raw_token: str) -> bool:
    """Revoke every active token in the matching session family."""
    if not raw_token:
        return False

    record = db.scalar(
        select(RefreshToken)
        .where(RefreshToken.token_hash == _hash_token(raw_token))
        .with_for_update()
    )

    if record is None:
        return False

    now = datetime.now(timezone.utc)

    db.execute(
        update(RefreshToken)
        .where(
            RefreshToken.family_id == record.family_id,
            RefreshToken.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )

    db.flush()
    return True


def get_refresh_token_user_id(
    db: Session,
    raw_token: str,
) -> uuid.UUID | None:
    """Find the owner of a stored refresh token, including revoked tokens."""
    if not raw_token:
        return None

    return db.scalar(
        select(RefreshToken.user_id).where(
            RefreshToken.token_hash == _hash_token(raw_token)
        )
    )
