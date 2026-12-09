from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.core.config import Settings

TEST_DATABASE_URL = (
    "postgresql+psycopg://restaurant_app:test@localhost:5432/restaurant_db"
)
TEST_JWT_SECRET_KEY = "test-only-jwt-secret-key-for-unit-tests"


def test_default_settings():
    config = Settings(
        _env_file=None,
        database_url=TEST_DATABASE_URL,
        jwt_secret_key=TEST_JWT_SECRET_KEY,
    )

    assert config.environment == "development"
    assert config.debug is True
    assert config.port == 8000


def test_custom_settings():
    config = Settings(
        _env_file=None,
        database_url=TEST_DATABASE_URL,
        jwt_secret_key=TEST_JWT_SECRET_KEY,
        app_name="Test Restaurant API",
        environment="testing",
        debug=False,
        port=9000,
    )

    assert config.app_name == "Test Restaurant API"
    assert config.environment == "testing"
    assert config.debug is False
    assert config.port == 9000


def test_production_rejects_debug_mode():
    with pytest.raises(ValidationError, match="Debug mode must be disabled"):
        Settings(
            _env_file=None,
            database_url=TEST_DATABASE_URL,
            jwt_secret_key=TEST_JWT_SECRET_KEY,
            environment="production",
            debug=True,
            cors_allowed_origins=["https://restaurant.example"],
            trusted_hosts=["restaurant.example"],
        )


def test_invalid_port():
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            database_url=TEST_DATABASE_URL,
            jwt_secret_key=TEST_JWT_SECRET_KEY,
            port=70000,
        )


def test_default_tax_rate_is_five_percent():
    config = Settings(
        _env_file=None,
        database_url=TEST_DATABASE_URL,
        jwt_secret_key=TEST_JWT_SECRET_KEY,
    )

    assert config.tax_rate_percent == Decimal("5.00")


def test_custom_tax_rate():
    config = Settings(
        _env_file=None,
        database_url=TEST_DATABASE_URL,
        jwt_secret_key=TEST_JWT_SECRET_KEY,
        tax_rate_percent=Decimal("5.00"),
    )

    assert config.tax_rate_percent == Decimal("5.00")


@pytest.mark.parametrize("rate", ["-0.01", "100.01", "1000", "1.234"])
def test_invalid_tax_rate(rate):
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            database_url=TEST_DATABASE_URL,
            jwt_secret_key=TEST_JWT_SECRET_KEY,
            tax_rate_percent=Decimal(rate),
        )
