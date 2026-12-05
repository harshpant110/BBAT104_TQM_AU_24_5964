"""Tests for centralized API errors and request correlation."""

import logging

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.core.errors import REQUEST_ID_HEADER, install_error_handling


def build_test_app():
    app = FastAPI()
    install_error_handling(app)

    class Credentials(BaseModel):
        password: str

    @app.post("/credentials")
    def credentials(payload: Credentials):
        return {"accepted": True}

    @app.get("/explode")
    def explode():
        raise RuntimeError("database password must not reach the client")

    return app


def test_request_id_is_added_to_success_and_error_responses():
    client = TestClient(build_test_app())
    response = client.get("/missing-route")
    assert response.status_code == 404
    assert response.headers.get(REQUEST_ID_HEADER)

    response = client.get("/explode")
    assert response.status_code == 500
    assert response.headers.get(REQUEST_ID_HEADER)
    assert response.json()["request_id"] == response.headers[REQUEST_ID_HEADER]
    assert "database password" not in response.text


def test_validation_response_does_not_echo_submitted_secret():
    client = TestClient(build_test_app())
    response = client.post("/credentials", json={"password": 12345})
    assert response.status_code == 422
    assert response.headers.get(REQUEST_ID_HEADER)
    assert "12345" not in response.text


def test_unhandled_exception_is_logged_with_request_id(caplog):
    client = TestClient(build_test_app())
    with caplog.at_level(logging.ERROR, logger="restaurant_api"):
        response = client.get("/explode")
    request_id = response.headers[REQUEST_ID_HEADER]
    assert any(
        record.message == "Unhandled request exception"
        and getattr(record, "request_id", None) == request_id
        for record in caplog.records
    )
