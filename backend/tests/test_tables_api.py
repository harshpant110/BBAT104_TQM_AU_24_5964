from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.dependencies import get_current_user
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.domain import AuditLog, Permission, Role, RolePermission, User


def make_client():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    Base.metadata.create_all(engine)
    db = factory()
    role = Role(name="Table Test Role", description="Test", is_system=True)
    db.add(role)
    db.flush()
    for key in ("tables.read", "tables.manage", "tables.manage_sessions"):
        permission = Permission(
            key=key, description="Table test permission", category="tables"
        )
        db.add(permission)
        db.flush()
        db.add(RolePermission(role_id=role.id, permission_id=permission.id))
    user = User(
        username="table_tester",
        email="table@example.com",
        password_hash="not-used",
        full_name="Table Tester",
        role_id=role.id,
        is_active=True,
        is_owner=True,
    )
    db.add(user)
    db.commit()

    def override_db():
        with factory() as session:
            yield session

    def override_user():
        return user

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_user
    return engine, db, factory, TestClient(app)


def cleanup(engine, db, client):
    client.close()
    app.dependency_overrides.clear()
    db.close()
    Base.metadata.drop_all(engine)
    engine.dispose()


def test_create_and_list_tables():
    engine, db, factory, client = make_client()
    try:
        response = client.post(
            "/api/v1/tables",
            json={"table_number": "T01", "capacity": 4, "location": "Main Hall"},
        )
        assert response.status_code == 201
        assert response.json()["status"] == "AVAILABLE"
        listed = client.get("/api/v1/tables")
        assert listed.status_code == 200 and len(listed.json()) == 1
    finally:
        cleanup(engine, db, client)


def test_duplicate_table_number_case_insensitive():
    engine, db, factory, client = make_client()
    try:
        assert (
            client.post(
                "/api/v1/tables", json={"table_number": "T02", "capacity": 2}
            ).status_code
            == 201
        )
        assert (
            client.post(
                "/api/v1/tables", json={"table_number": "t02", "capacity": 4}
            ).status_code
            == 409
        )
    finally:
        cleanup(engine, db, client)


def test_open_and_close_table_session():
    engine, db, factory, client = make_client()
    try:
        table = client.post(
            "/api/v1/tables", json={"table_number": "T03", "capacity": 4}
        ).json()
        table_id = table["id"]
        opened = client.post(f"/api/v1/tables/{table_id}/sessions")
        assert opened.status_code == 201
        session_id = opened.json()["id"]
        assert client.get("/api/v1/tables").json()[0]["status"] == "OCCUPIED"
        assert client.post(f"/api/v1/tables/{table_id}/sessions").status_code == 409
        closed = client.post(f"/api/v1/tables/sessions/{session_id}/close")
        assert closed.status_code == 200 and closed.json()["status"] == "CLOSED"
        assert client.get("/api/v1/tables").json()[0]["status"] == "AVAILABLE"
    finally:
        cleanup(engine, db, client)


def test_cannot_deactivate_table_with_open_session():
    engine, db, factory, client = make_client()
    try:
        table = client.post(
            "/api/v1/tables", json={"table_number": "T04", "capacity": 2}
        ).json()
        table_id = table["id"]
        assert client.post(f"/api/v1/tables/{table_id}/sessions").status_code == 201
        assert (
            client.patch(
                f"/api/v1/tables/{table_id}", json={"is_active": False}
            ).status_code
            == 409
        )
    finally:
        cleanup(engine, db, client)


def test_inactive_table_hidden_and_cannot_open_session():
    engine, db, factory, client = make_client()
    try:
        table = client.post(
            "/api/v1/tables", json={"table_number": "T05", "capacity": 2}
        ).json()
        table_id = table["id"]
        assert (
            client.patch(
                f"/api/v1/tables/{table_id}", json={"is_active": False}
            ).status_code
            == 200
        )
        assert client.get("/api/v1/tables").json() == []
        assert len(client.get("/api/v1/tables?include_inactive=true").json()) == 1
        assert client.post(f"/api/v1/tables/{table_id}/sessions").status_code == 409
    finally:
        cleanup(engine, db, client)


def test_invalid_capacity_rejected():
    engine, db, factory, client = make_client()
    try:
        assert (
            client.post(
                "/api/v1/tables", json={"table_number": "T06", "capacity": 0}
            ).status_code
            == 422
        )
    finally:
        cleanup(engine, db, client)


def test_table_creation_audit_is_persisted():
    engine, db, factory, client = make_client()
    try:
        response = client.post(
            "/api/v1/tables", json={"table_number": "T07", "capacity": 3}
        )
        assert response.status_code == 201
        with factory() as audit_db:
            audit = audit_db.scalar(
                select(AuditLog).where(
                    AuditLog.entity_type == "dining_table",
                    AuditLog.entity_id == response.json()["id"],
                    AuditLog.action == "table.created",
                )
            )
            assert audit is not None and audit.details["table_number"] == "T07"
    finally:
        cleanup(engine, db, client)


def test_table_list_pagination():
    engine, db, factory, client = make_client()
    try:
        created = []
        for number in ("P01", "P02"):
            response = client.post(
                "/api/v1/tables",
                json={"table_number": number, "capacity": 4},
            )
            assert response.status_code == 201, response.text
            created.append(response.json())

        first = client.get("/api/v1/tables?skip=0&limit=1")
        second = client.get("/api/v1/tables?skip=1&limit=1")

        assert first.status_code == 200, first.text
        assert second.status_code == 200, second.text
        assert len(first.json()) == len(second.json()) == 1
        assert first.json()[0]["id"] != second.json()[0]["id"]
        assert {
            first.json()[0]["id"],
            second.json()[0]["id"],
        } == {item["id"] for item in created}
    finally:
        cleanup(engine, db, client)


def test_dine_in_cannot_list_table_sessions():
    engine, db, factory, client = make_client()
    try:
        table = client.post(
            "/api/v1/tables",
            json={"table_number": "DI01", "capacity": 4},
        )
        assert table.status_code == 201, table.text
        table_id = table.json()["id"]

        opened = client.post(f"/api/v1/tables/{table_id}/sessions")
        assert opened.status_code == 201, opened.text

        user = db.scalar(
            select(User).where(User.username == "table_tester")
        )
        role = db.get(Role, user.role_id)
        permission = db.scalar(
            select(Permission).where(
                Permission.key == "tables.manage_sessions"
            )
        )

        role.name = "Dine In"
        user.is_owner = False
        db.execute(
            delete(RolePermission).where(
                RolePermission.role_id == role.id,
                RolePermission.permission_id == permission.id,
            )
        )
        db.commit()

        response = client.get(f"/api/v1/tables/{table_id}/sessions")
        assert response.status_code == 403, response.text
    finally:
        cleanup(engine, db, client)



def test_staff_with_manage_sessions_can_list_table_sessions():
    engine, db, factory, client = make_client()
    try:
        table = client.post(
            "/api/v1/tables",
            json={"table_number": "ST01", "capacity": 4},
        )
        assert table.status_code == 201, table.text
        table_id = table.json()["id"]

        opened = client.post(f"/api/v1/tables/{table_id}/sessions")
        assert opened.status_code == 201, opened.text

        user = db.scalar(
            select(User).where(User.username == "table_tester")
        )
        user.is_owner = False
        db.commit()

        response = client.get(f"/api/v1/tables/{table_id}/sessions")

        assert response.status_code == 200, response.text
        assert len(response.json()) == 1
        assert response.json()[0]["id"] == opened.json()["id"]
    finally:
        cleanup(engine, db, client)

def test_table_session_list_pagination():
    engine, db, factory, client = make_client()
    try:
        table_response = client.post(
            "/api/v1/tables",
            json={"table_number": "PS01", "capacity": 4},
        )
        assert table_response.status_code == 201, table_response.text
        table_id = table_response.json()["id"]

        first_session = client.post(f"/api/v1/tables/{table_id}/sessions")
        assert first_session.status_code == 201, first_session.text
        first_session_id = first_session.json()["id"]

        closed = client.post(f"/api/v1/tables/sessions/{first_session_id}/close")
        assert closed.status_code == 200, closed.text

        second_session = client.post(f"/api/v1/tables/{table_id}/sessions")
        assert second_session.status_code == 201, second_session.text

        first = client.get(f"/api/v1/tables/{table_id}/sessions?skip=0&limit=1")
        second = client.get(f"/api/v1/tables/{table_id}/sessions?skip=1&limit=1")

        assert first.status_code == 200, first.text
        assert second.status_code == 200, second.text
        assert len(first.json()) == len(second.json()) == 1
        assert first.json()[0]["id"] != second.json()[0]["id"]
        assert {
            first.json()[0]["id"],
            second.json()[0]["id"],
        } == {first_session_id, second_session.json()["id"]}
    finally:
        cleanup(engine, db, client)
