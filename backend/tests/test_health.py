from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def test_health_check():
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "healthy",
        "service": "restaurant-management-api",
    }


def test_api_version():
    response = client.get("/api/v1")

    assert response.status_code == 200
    assert response.json() == {
        "message": "Restaurant Management & Smart POS API",
        "version": "v1",
        "status": "active",
    }


def test_database_readiness():
    response = client.get("/health/ready")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ready",
        "database": "connected",
    }
