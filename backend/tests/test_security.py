from datetime import timedelta
from uuid import uuid4

import jwt
import pytest

from app.core.security import (
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
)


def test_password_hash_is_not_plaintext():
    password = "Correct-Horse-Battery-42!"
    hashed = hash_password(password)

    assert hashed != password
    assert hashed.startswith("$argon2id$")


def test_password_verification():
    hashed = hash_password("Correct-Horse-Battery-42!")

    assert verify_password("Correct-Horse-Battery-42!", hashed)
    assert not verify_password("Wrong-Password!", hashed)


def test_empty_password_is_rejected():
    with pytest.raises(ValueError):
        hash_password("")


def test_access_token_contains_subject_and_type():
    user_id = uuid4()

    token = create_access_token(user_id)
    claims = decode_access_token(token)

    assert claims["sub"] == str(user_id)
    assert claims["type"] == "access"
    assert "exp" in claims
    assert "iat" in claims


def test_tampered_access_token_is_rejected():
    token = create_access_token("user-123")

    with pytest.raises(jwt.InvalidTokenError):
        decode_access_token(token + "tampered")


def test_expired_access_token_is_rejected():
    token = create_access_token(
        "user-123",
        expires_delta=timedelta(seconds=-1),
    )

    with pytest.raises(jwt.ExpiredSignatureError):
        decode_access_token(token)
