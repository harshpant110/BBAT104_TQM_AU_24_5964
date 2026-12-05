from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.api.pagination import Pagination, pagination_params

app = FastAPI()


@app.get("/items")
def list_items(
    pagination: Pagination = Depends(pagination_params),
):
    return {
        "skip": pagination.skip,
        "limit": pagination.limit,
    }


client = TestClient(app)


def test_pagination_defaults():
    response = client.get("/items")
    assert response.status_code == 200
    assert response.json() == {"skip": 0, "limit": 50}


def test_pagination_accepts_custom_values():
    response = client.get("/items?skip=20&limit=100")
    assert response.status_code == 200
    assert response.json() == {"skip": 20, "limit": 100}


def test_pagination_accepts_maximum_limit():
    response = client.get("/items?limit=200")
    assert response.status_code == 200
    assert response.json()["limit"] == 200


def test_pagination_rejects_limit_above_maximum():
    response = client.get("/items?limit=201")
    assert response.status_code == 422


def test_pagination_rejects_zero_limit():
    response = client.get("/items?limit=0")
    assert response.status_code == 422


def test_pagination_rejects_negative_skip():
    response = client.get("/items?skip=-1")
    assert response.status_code == 422


def test_pagination_rejects_non_integer_values():
    response = client.get("/items?limit=invalid")
    assert response.status_code == 422
