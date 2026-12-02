from sqlalchemy import inspect

from app.db.base import Base
import app.models


EXPECTED_TABLES = {
    "roles",
    "permissions",
    "role_permissions",
    "users",
    "user_permission_overrides",
    "customers",
    "dining_tables",
    "table_sessions",
    "reservations",
    "menu_categories",
    "menu_items",
    "ingredients",
    "recipes",
    "recipe_ingredients",
    "orders",
    "order_items",
    "bills",
    "payments",
    "audit_logs",
}


def test_all_domain_tables_registered():
    assert EXPECTED_TABLES.issubset(set(Base.metadata.tables))


def test_all_tables_have_primary_keys():
    for table in Base.metadata.sorted_tables:
        assert len(table.primary_key.columns) > 0


def test_order_items_reference_orders():
    table = Base.metadata.tables["order_items"]

    assert any(
        fk.target_fullname == "orders.id"
        for fk in table.foreign_keys
    )


def test_payments_reference_bills():
    table = Base.metadata.tables["payments"]

    assert any(
        fk.target_fullname == "bills.id"
        for fk in table.foreign_keys
    )
