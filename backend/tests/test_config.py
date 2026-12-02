import pytest
from pydantic import ValidationError

from app.core.config import Settings


TEST_DATABASE_URL = (
    "postgresql+psycopg://restaurant_app:test@localhost:5432/restaurant_db"
)


def test_default_settings():
    config = Settings(
        _env_file=None,
        database_url=TEST_DATABASE_URL,
    )

    assert config.environment == "development"
    assert config.debug is True
    assert config.port == 8000


def test_custom_settings():
    config = Settings(
        _env_file=None,
        database_url=TEST_DATABASE_URL,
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
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            database_url=TEST_DATABASE_URL,
            environment="production",
            debug=True,
        )


def test_invalid_port():
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            database_url=TEST_DATABASE_URL,
            port=70000,
        )
