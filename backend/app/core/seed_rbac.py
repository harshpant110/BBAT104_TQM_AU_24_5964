from sqlalchemy import select

from app.db.session import SessionLocal
from app.models.domain import Permission, Role, RolePermission

# key: (category, description)
PERMISSIONS = {
    "users.read": ("users", "View staff accounts"),
    "users.create": ("users", "Create staff accounts"),
    "users.update": ("users", "Update staff accounts"),
    "users.manage_status": ("users", "Activate or deactivate staff"),
    "users.assign_role": ("users", "Assign staff roles"),
    "users.manage_overrides": ("users", "Manage individual permission overrides"),
    "roles.read": ("roles", "View system roles"),
    "roles.manage_permissions": ("roles", "Change role permission defaults"),
    "tables.read": ("tables", "View dining tables"),
    "tables.manage": ("tables", "Create and update dining tables"),
    "tables.manage_sessions": ("tables", "Open and close table sessions"),
    "reservations.read": ("reservations", "View reservations"),
    "reservations.manage": ("reservations", "Manage reservations"),
    "menu.read": ("menu", "View menu"),
    "menu.manage": ("menu", "Manage menu categories and items"),
    "customers.read": ("customers", "View customer records"),
    "customers.manage": ("customers", "Create and update customer records"),
    "orders.read": ("orders", "View orders"),
    "orders.create": ("orders", "Create orders"),
    "orders.update": ("orders", "Amend orders"),
    "orders.cancel": ("orders", "Cancel orders"),
    "orders.discount": ("orders", "Apply order discounts"),
    "kitchen.read": ("kitchen", "View kitchen tickets"),
    "kitchen.update": ("kitchen", "Update kitchen item status"),
    "kitchen.serve": ("kitchen", "Mark ready kitchen items as served"),
    "bills.read": ("billing", "View bills"),
    "bills.create": ("billing", "Generate bills"),
    "bills.finalize": ("billing", "Finalize bills"),
    "bills.discount": ("billing", "Apply bill discounts"),
    "payments.read": ("payments", "View payment records"),
    "payments.record": ("payments", "Record payments"),
    "payments.refund": ("payments", "Process refunds"),
    "inventory.read": ("inventory", "View inventory"),
    "inventory.manage": ("inventory", "Manage stock and adjustments"),
    "inventory.record_wastage": ("inventory", "Record stock wastage"),
    "recipes.read": ("recipes", "View recipes"),
    "recipes.manage": ("recipes", "Manage recipes"),
    "purchasing.read": ("purchasing", "View suppliers and purchase orders"),
    "purchasing.manage": ("purchasing", "Manage suppliers and purchase orders"),
    "purchasing.receive": ("purchasing", "Record goods receipts"),
    "expenses.read": ("expenses", "View expenses"),
    "expenses.create": ("expenses", "Record expenses"),
    "expenses.approve": ("expenses", "Approve expenses"),
    "registers.read": ("registers", "View register sessions"),
    "registers.operate": ("registers", "Open and close register sessions"),
    "registers.reconcile": ("registers", "Reconcile register sessions"),
    "reports.operational": ("reports", "View operational reports"),
    "reports.financial": ("reports", "View financial reports"),
    "audit.read": ("audit", "View audit records"),
    "feedback.read": ("feedback", "View customer feedback"),
    "feedback.manage": ("feedback", "Manage customer feedback"),
    "settings.read": ("settings", "View restaurant settings"),
    "settings.manage": ("settings", "Manage protected restaurant settings"),
}

ALL = set(PERMISSIONS)

ROLE_DESCRIPTIONS = {
    "Owner": "Ultimate business authority",
    "Admin": "System and staff administration within delegated authority",
    "Manager": "Day-to-day restaurant operations",
    "Waiter": "Dine-in and waiter-assisted operations",
    "Chef": "Kitchen preparation and inventory operations",
    "Cashier": "Billing, payments and register operations",
    "Customer": "Customer-facing ordering and feedback",
    "Dine In": "Table-based customer ordering and dine-in service",
}

# Explicit role defaults. These are baseline grants, not unrestricted
# access to customer-owned records or protected operations.
ROLE_DEFAULTS = {
    "Owner": ALL,
    "Admin": {
        "users.read",
        "users.create",
        "users.update",
        "users.manage_status",
        "users.assign_role",
        "users.manage_overrides",
        "roles.read",
        "tables.read",
        "tables.manage",
        "tables.manage_sessions",
        "reservations.read",
        "reservations.manage",
        "menu.read",
        "menu.manage",
        "customers.read",
        "customers.manage",
        "orders.read",
        "orders.create",
        "orders.update",
        "orders.cancel",
        "orders.discount",
        "kitchen.read",
        "kitchen.update",
        "kitchen.serve",
        "bills.read",
        "bills.create",
        "bills.finalize",
        "bills.discount",
        "payments.read",
        "payments.record",
        "inventory.read",
        "inventory.manage",
        "inventory.record_wastage",
        "recipes.read",
        "recipes.manage",
        "purchasing.read",
        "purchasing.manage",
        "purchasing.receive",
        "expenses.read",
        "expenses.create",
        "registers.read",
        "registers.operate",
        "reports.operational",
        "audit.read",
        "feedback.read",
        "feedback.manage",
        "settings.read",
    },
    "Manager": {
        "tables.read",
        "tables.manage",
        "tables.manage_sessions",
        "reservations.read",
        "reservations.manage",
        "menu.read",
        "menu.manage",
        "customers.read",
        "customers.manage",
        "orders.read",
        "orders.create",
        "orders.update",
        "orders.cancel",
        "orders.discount",
        "kitchen.read",
        "kitchen.update",
        "kitchen.serve",
        "bills.read",
        "bills.create",
        "bills.finalize",
        "bills.discount",
        "payments.read",
        "payments.record",
        "inventory.read",
        "inventory.manage",
        "inventory.record_wastage",
        "recipes.read",
        "recipes.manage",
        "purchasing.read",
        "purchasing.manage",
        "purchasing.receive",
        "expenses.read",
        "expenses.create",
        "registers.read",
        "registers.operate",
        "reports.operational",
        "feedback.read",
        "feedback.manage",
    },
    "Waiter": {
        "tables.read",
        "tables.manage_sessions",
        "reservations.read",
        "reservations.manage",
        "menu.read",
        "customers.read",
        "orders.read",
        "orders.create",
        "orders.update",
        "kitchen.read",
        "kitchen.serve",
        "bills.read",
        "bills.create",
        "feedback.read",
    },
    "Chef": {
        "menu.read",
        "orders.read",
        "kitchen.read",
        "kitchen.update",
        "inventory.read",
        "inventory.record_wastage",
        "recipes.read",
        "recipes.manage",
    },
    "Cashier": {
        "tables.read",
        "menu.read",
        "customers.read",
        "orders.read",
        "bills.read",
        "bills.create",
        "bills.finalize",
        "payments.read",
        "payments.record",
        "registers.read",
        "registers.operate",
    },
    "Customer": {
        "menu.read",
        "orders.create",
        "orders.read",
        "bills.read",
        "payments.read",
        "feedback.manage",
    },
    "Dine In": {
        "menu.read",
        "tables.read",
        "orders.create",
        "orders.read",
        "bills.read",
        "payments.read",
        "feedback.manage",
    },
}


def seed():
    with SessionLocal() as db:
        with db.begin():
            permissions = {}
            for key, (category, description) in PERMISSIONS.items():
                item = db.scalar(select(Permission).where(Permission.key == key))
                if item is None:
                    item = Permission(
                        key=key,
                        category=category,
                        description=description,
                    )
                    db.add(item)
                    db.flush()
                permissions[key] = item

            roles = {}
            for name, description in ROLE_DESCRIPTIONS.items():
                role = db.scalar(select(Role).where(Role.name == name))
                if role is None:
                    role = Role(
                        name=name,
                        description=description,
                        is_system=True,
                    )
                    db.add(role)
                    db.flush()
                roles[name] = role

            inserted = 0
            for role_name, permission_keys in ROLE_DEFAULTS.items():
                role = roles[role_name]
                for key in permission_keys:
                    permission = permissions[key]
                    existing = db.scalar(
                        select(RolePermission).where(
                            RolePermission.role_id == role.id,
                            RolePermission.permission_id == permission.id,
                        )
                    )
                    if existing is None:
                        db.add(
                            RolePermission(
                                role_id=role.id,
                                permission_id=permission.id,
                            )
                        )
                        inserted += 1

        print(
            f"RBAC seed complete: {len(permissions)} permissions, "
            f"{len(roles)} roles, {inserted} role grants added."
        )


if __name__ == "__main__":
    seed()
