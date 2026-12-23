"""Who may do what.

The list of permissions is code, because each one guards code. Which role holds which permission
is data (RoleGrant), so the Owner can change it without a new release.
"""

from typing import NamedTuple

from django.db.models import TextChoices


class Role(TextChoices):
    OWNER = "owner", "Owner"
    MANAGER = "manager", "Manager"
    CASHIER = "cashier", "Cashier"
    WAITER = "waiter", "Waiter"
    CHEF = "chef", "Chef"
    KITCHEN = "kitchen", "Kitchen staff"


ROLE_SUMMARY = {
    Role.OWNER: "Finance, reports, permissions and restaurant details",
    Role.MANAGER: "Runs the day: staff, menu, floor and approvals",
    Role.CASHIER: "Bills, payments and their own till",
    Role.WAITER: "Their own tables and orders",
    Role.CHEF: "Kitchen orders, dishes and allergens",
    Role.KITCHEN: "Kitchen orders and dish status",
}

# Whose accounts each role looks after. Fixed on purpose: nobody can create an Owner,
# and a Manager can never create or change another Manager.
LOOKS_AFTER = {
    Role.OWNER: {Role.MANAGER},
    Role.MANAGER: {Role.CASHIER, Role.WAITER, Role.CHEF, Role.KITCHEN},
}


class Permission(NamedTuple):
    label: str
    help: str
    allowed: frozenset  # roles the Owner may give it to
    locked: frozenset = frozenset()  # roles that always keep it


OWNER, MANAGER, CASHIER, WAITER, CHEF, KITCHEN = Role
OWNER_ONLY = frozenset({OWNER})

PERMISSIONS = {
    # The floor and the kitchen
    "watch_service": Permission(
        "See all tables and orders", "Look only. Without it, people see just their own orders.", frozenset({OWNER, MANAGER, CASHIER})
    ),
    "take_orders": Permission(
        "Take orders", "Open a table or a takeaway and send dishes to the kitchen.", frozenset({MANAGER, CASHIER, WAITER})
    ),
    "manage_orders": Permission(
        "Change anyone's order", "Cancel, move to another table, or give to another waiter.", frozenset({MANAGER})
    ),
    "manage_tables": Permission("Manage tables", "Add, edit and block tables, and assign waiters.", frozenset({MANAGER})),
    "manage_menu": Permission("Edit the menu", "Categories, dishes, prices, options, photos and GST rates.", frozenset({MANAGER})),
    "mark_availability": Permission(
        "Mark dishes sold out", "Sold-out dishes cannot be ordered until someone marks them available.", frozenset({MANAGER, CHEF, KITCHEN})
    ),
    "work_kitchen": Permission("Use the kitchen screen", "Accept tickets and mark dishes ready.", frozenset({MANAGER, CHEF, KITCHEN})),
    "edit_service_settings": Permission(
        "Edit service settings", "Service charge, rounding and the kitchen time target.", frozenset({MANAGER})
    ),
    # Money
    "take_payments": Permission("Bill and take payments", "Make bills, take payments and run their own till.", frozenset({MANAGER, CASHIER})),
    "give_discounts": Permission(
        "Give discounts", "Up to their own limit. Above it, someone else must approve.", frozenset({MANAGER, CASHIER})
    ),
    "give_refunds": Permission("Give refunds", "Cashiers up to the refund limit. Above it, someone else must approve.", frozenset({MANAGER, CASHIER})),
    "cancel_bills": Permission(
        "Cancel unpaid bills", "Without it, cancelling a bill needs approval.", frozenset({MANAGER, CASHIER})
    ),
    "approve_requests": Permission(
        "Approve requests and till counts", "Never their own.", frozenset({OWNER, MANAGER}), OWNER_ONLY
    ),
    "close_day": Permission("Close the day", "After every till is counted and approved.", frozenset({MANAGER})),
    "see_sales": Permission("See sales and reports", "Revenue, GST, payments, discounts and refunds.", frozenset({OWNER, MANAGER}), OWNER_ONLY),
    "edit_money_rules": Permission(
        "Set limits and money rules", "Discount and refund limits, and when the Owner must approve.", OWNER_ONLY, OWNER_ONLY
    ),
    # People and the restaurant
    "manage_team": Permission(
        "Manage staff accounts",
        "The Owner looks after Managers. Managers look after everyone else.",
        frozenset({OWNER, MANAGER}),
        OWNER_ONLY,
    ),
    "edit_roles": Permission("Change what each role can do", "Always the Owner, and only the Owner.", OWNER_ONLY, OWNER_ONLY),
    "edit_restaurant": Permission(
        "Edit restaurant details", "Name, address, opening hours, GST registration and invoice text.", OWNER_ONLY, OWNER_ONLY
    ),
    "view_audit_log": Permission("Read the audit log", "See who did what, and when.", frozenset({OWNER, MANAGER}), OWNER_ONLY),
}

# What the Owner can switch on for themselves for a few hours. Never discounts, refunds, roles or security.
LENDABLE = ("take_orders", "manage_orders", "manage_tables", "manage_menu", "mark_availability", "work_kitchen", "take_payments")
