from datetime import timedelta
import uuid

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.db.base import Base
from app.models.domain import RefreshToken, Role, User
from app.core.refresh_tokens import (
    issue_refresh_token,
    revoke_refresh_token,
    rotate_refresh_token,
)


@pytest.fixture
def db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        engine,
        tables=[
            Role.__table__,
            User.__table__,
            RefreshToken.__table__,
        ],
    )

    with Session(engine) as session:
        role = Role(name="TestRole")
        session.add(role)
        session.flush()

        user = User(
            role_id=role.id,
            username="testuser",
            email="test@example.com",
            password_hash="not-a-real-password-hash",
            full_name="Test User",
        )
        session.add(user)
        session.flush()

        yield session, user.id

    engine.dispose()


def test_issue_stores_hash_not_raw_token(db):
    session, user_id = db

    raw = issue_refresh_token(session, user_id)
    record = session.scalar(select(RefreshToken))

    assert raw
    assert record.token_hash != raw
    assert len(record.token_hash) == 64
    assert record.user_id == user_id
    assert record.revoked_at is None


def test_rotation_invalidates_old_token(db):
    session, user_id = db

    original = issue_refresh_token(session, user_id)
    replacement = rotate_refresh_token(session, original)

    assert replacement is not None
    assert replacement != original

    assert rotate_refresh_token(session, original) is None

    records = list(session.scalars(select(RefreshToken)))
    assert len(records) == 2
    assert all(record.revoked_at is not None for record in records)


def test_rotation_rejects_expired_token(db):
    session, user_id = db

    expired = issue_refresh_token(
        session,
        user_id,
        expires_in=timedelta(seconds=-1),
    )

    assert rotate_refresh_token(session, expired) is None

    record = session.scalar(select(RefreshToken))
    assert record.revoked_at is not None


def test_revoke_invalidates_entire_family(db):
    session, user_id = db

    original = issue_refresh_token(session, user_id)
    replacement = rotate_refresh_token(session, original)

    assert replacement is not None
    assert revoke_refresh_token(session, replacement)

    records = list(session.scalars(select(RefreshToken)))
    assert len(records) == 2
    assert all(record.revoked_at is not None for record in records)


def test_unknown_token_cannot_be_rotated_or_revoked(db):
    session, _ = db

    assert rotate_refresh_token(session, "unknown-token") is None
    assert not revoke_refresh_token(session, "unknown-token")
