import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings
from app.main import install_security_middleware

DATABASE_URL = "postgresql+psycopg://restaurant_app:test@localhost:5432/restaurant_db"
JWT_SECRET = "test-secret-key-that-is-long-enough"


def make_settings(**overrides):
    values = {
        "_env_file": None,
        "database_url": DATABASE_URL,
        "jwt_secret_key": JWT_SECRET,
    }
    values.update(overrides)
    return Settings(**values)


def make_test_app(config):
    app = FastAPI()
    install_security_middleware(app, config)

    @app.get("/health")
    def health():
        return {"status": "ok"}

    return app


def test_development_settings_have_local_frontend_origins():
    config = make_settings()
    assert "http://localhost:5173" in config.cors_allowed_origins


def test_production_rejects_missing_explicit_cors_configuration():
    with pytest.raises(ValidationError, match="CORS origin"):
        make_settings(
            environment="production",
            debug=False,
            trusted_hosts=["restaurant.example"],
        )


def test_production_rejects_missing_trusted_hosts():
    with pytest.raises(ValidationError, match="Trusted hosts"):
        make_settings(
            environment="production",
            debug=False,
            cors_allowed_origins=["https://restaurant.example"],
        )


def test_production_rejects_wildcard_cors():
    with pytest.raises(ValidationError, match="Wildcard CORS"):
        make_settings(
            environment="production",
            debug=False,
            cors_allowed_origins=["*"],
            trusted_hosts=["restaurant.example"],
        )


def test_production_rejects_wildcard_trusted_hosts():
    with pytest.raises(ValidationError, match="Wildcard trusted hosts"):
        make_settings(
            environment="production",
            debug=False,
            cors_allowed_origins=["https://restaurant.example"],
            trusted_hosts=["*"],
        )


def test_production_accepts_explicit_security_configuration():
    config = make_settings(
        environment="production",
        debug=False,
        cors_allowed_origins=["https://restaurant.example"],
        trusted_hosts=["restaurant.example"],
    )
    assert config.trusted_hosts == ["restaurant.example"]


def test_cors_allows_configured_origin_and_credentials():
    config = make_settings(
        cors_allowed_origins=["https://frontend.example"],
    )
    client = TestClient(make_test_app(config))

    response = client.get(
        "/health",
        headers={"Origin": "https://frontend.example"},
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == (
        "https://frontend.example"
    )
    assert response.headers["access-control-allow-credentials"] == "true"
    assert "X-Request-ID" in response.headers["access-control-expose-headers"]


def test_cors_does_not_allow_unconfigured_origin():
    config = make_settings(
        cors_allowed_origins=["https://frontend.example"],
    )
    client = TestClient(make_test_app(config))

    response = client.get(
        "/health",
        headers={"Origin": "https://untrusted.example"},
    )

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


def test_cors_preflight_allows_configured_origin_and_method():
    config = make_settings(
        cors_allowed_origins=["https://frontend.example"],
    )
    client = TestClient(make_test_app(config))

    response = client.options(
        "/health",
        headers={
            "Origin": "https://frontend.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == (
        "https://frontend.example"
    )
    assert response.headers["access-control-allow-credentials"] == "true"
    assert "POST" in response.headers["access-control-allow-methods"]


def test_production_trusted_host_accepts_configured_host():
    config = make_settings(
        environment="production",
        debug=False,
        cors_allowed_origins=["https://restaurant.example"],
        trusted_hosts=["restaurant.example"],
    )
    client = TestClient(
        make_test_app(config),
        base_url="https://restaurant.example",
    )

    response = client.get("/health")
    assert response.status_code == 200


def test_production_trusted_host_rejects_unknown_host():
    config = make_settings(
        environment="production",
        debug=False,
        cors_allowed_origins=["https://restaurant.example"],
        trusted_hosts=["restaurant.example"],
    )
    client = TestClient(make_test_app(config))

    response = client.get(
        "/health",
        headers={"Host": "untrusted.example"},
    )
    assert response.status_code == 400
