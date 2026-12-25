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
    Role.OWNER: "Business, finance, staff, roles and settings",
    Role.MANAGER: "Daily operations, approvals, inventory and the team",
    Role.CASHIER: "POS, billing, payments, refunds and till shifts",
    Role.WAITER: "Tables, guest service, orders and bill handoff",
    Role.CHEF: "Runs the kitchen: kitchen display, item availability and allergen declarations",
    Role.KITCHEN: "Kitchen display, food preparation and order status",
}

# Whose accounts each role looks after. Fixed on purpose: nobody can create an Owner,
# and a Manager can never create or change another Manager.
LOOKS_AFTER = {
    Role.OWNER: {Role.MANAGER, Role.CASHIER, Role.WAITER, Role.CHEF, Role.KITCHEN},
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
    "handle_guest_orders": Permission(
        "Handle guest orders", "Accept or decline what comes from the website and the kiosk, hand it over, and pause such orders.", frozenset({MANAGER, CASHIER, WAITER})
    ),
    "see_customers": Permission(
        "Look after customers", "Names, phone numbers, visits, points and credit of regular guests. The Owner never sees them.", frozenset({MANAGER, CASHIER})
    ),
    "manage_offers": Permission(
        "Manage offers", "Coupons, happy hours, gift cards as presents, points by hand, messages to customers, joining and deleting records.", frozenset({MANAGER})
    ),
    "manage_bookings": Permission(
        "Take and change bookings", "With the guests' names and phone numbers. Without it, waiters see the bookings of their own tables.",
        frozenset({MANAGER, CASHIER, WAITER}),
    ),
    "manage_tables": Permission("Manage tables", "Add, edit and block tables, and assign waiters.", frozenset({MANAGER})),
    "manage_menu": Permission("Edit the menu", "Categories, dishes, prices, options, photos and GST rates.", frozenset({MANAGER})),
    "mark_availability": Permission(
        "Mark dishes sold out", "Sold-out dishes cannot be ordered until someone marks them available.", frozenset({MANAGER, CHEF, KITCHEN})
    ),
    "declare_allergens": Permission(
        "Declare allergens", "What each ingredient, dish and option contains. Guests read it on the menu.", frozenset({MANAGER, CHEF})
    ),
    "confirm_allergens": Permission(
        "Confirm allergens", "Look at where each statement comes from, and choose which allergens the restaurant looks at.", frozenset({MANAGER})
    ),
    "work_kitchen": Permission("Use the kitchen screen", "Accept tickets and mark dishes ready.", frozenset({MANAGER, CHEF, KITCHEN})),
    "edit_service_settings": Permission(
        "Edit service settings", "Service charge, rounding and the kitchen time target.", frozenset({OWNER, MANAGER})
    ),
    # Stock
    "see_stock": Permission("See the stock", "What is there, what runs low, and recipes. Costs only with buying or reports.", frozenset({OWNER, MANAGER, CHEF, KITCHEN})),
    "record_stock": Permission("Write down waste and production", "Also moves between places, and asking for goods.", frozenset({MANAGER, CHEF, KITCHEN})),
    "manage_stock": Permission(
        "Manage stock and buying", "Items, recipes, counts, corrections, suppliers, orders and supplier invoices.", frozenset({MANAGER, CHEF})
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
    "record_expenses": Permission(
        "Write down expenses", "Also the petty cash box. What a cashier writes down waits for a Manager or the Owner.",
        frozenset({OWNER, MANAGER, CASHIER}),
    ),
    "see_profit": Permission(
        "See profit and loss", "Also budgets, the balance sheet, the bank statement check and the accountant's journal.", OWNER_ONLY, OWNER_ONLY
    ),
    "export_reports": Permission(
        "Download reports", "Every report they can see, as a spreadsheet or PDF, and by email.", frozenset({OWNER, MANAGER}), OWNER_ONLY
    ),
    "close_day": Permission("Count the cash of a day", "What the tills should hold at the end of a day, and what is really there.", frozenset({OWNER, MANAGER})),
    "see_sales": Permission("See sales and reports", "Revenue, GST, payments, discounts and refunds.", frozenset({OWNER, MANAGER}), OWNER_ONLY),
    "edit_money_rules": Permission(
        "Set limits and money rules", "Discount and refund limits, and when the Owner must approve.", OWNER_ONLY, OWNER_ONLY
    ),
    # People and the restaurant
    "manage_team": Permission(
        "Manage staff accounts",
        "The Owner looks after everyone. Managers look after everyone but Managers.",
        frozenset({OWNER, MANAGER}),
        OWNER_ONLY,
    ),
    "keep_time": Permission(
        "Clock in and see their own work", "Also their shifts, their figures, and asking for leave.", frozenset({MANAGER, CASHIER, WAITER, CHEF, KITCHEN})
    ),
    "plan_staff": Permission(
        "Plan shifts and look after working times", "Who is in, corrections of times, and leave.", frozenset({OWNER, MANAGER})
    ),
    "pay_wages": Permission("Work out and pay wages", "Everyone's pay. Always the Owner, and only the Owner.", OWNER_ONLY, OWNER_ONLY),
    "edit_roles": Permission("Change what each role can do", "Always the Owner, and only the Owner.", OWNER_ONLY, OWNER_ONLY),
    "edit_restaurant": Permission(
        "Edit restaurant details", "Name, address, logo, GST registration, invoice text, and what guests can do online.", OWNER_ONLY, OWNER_ONLY
    ),
    "keep_papers": Permission("Look after equipment and documents", "Machines and their services, contracts, instructions and other papers.", frozenset({MANAGER})),
    "manage_devices": Permission("Set up printers and screens", "Receipt printers, customer screens and table buzzers.", frozenset({OWNER, MANAGER})),
    "edit_website": Permission(
        "Edit the website", "Words, photos, opening hours, special days and closures.", frozenset({OWNER, MANAGER}), OWNER_ONLY
    ),
    "read_feedback": Permission(
        "Read ratings and solve complaints", "The Owner sees them without names or phone numbers.", frozenset({OWNER, MANAGER}), OWNER_ONLY
    ),
    "view_audit_log": Permission("Read the audit log", "See who did what, and when.", frozenset({OWNER, MANAGER}), OWNER_ONLY),
}

# Under which heading each one is shown when the Owner gives and takes them.
GROUPS = {
    "Orders": "take_orders manage_orders handle_guest_orders take_payments give_discounts give_refunds cancel_bills approve_requests",
    "Sales": "see_sales",
    "Tables": "watch_service manage_tables",
    "Menu": "manage_menu mark_availability declare_allergens confirm_allergens",
    "Inventory": "see_stock record_stock manage_stock",
    "Kitchen": "work_kitchen",
    "Reservations": "manage_bookings",
    "Customers": "see_customers read_feedback",
    "Reports": "export_reports",
    "Accounting": "record_expenses close_day see_profit edit_money_rules",
    "Marketing": "manage_offers",
    "Operations": "keep_papers manage_devices edit_service_settings",
    "Staff": "keep_time plan_staff pay_wages",
    "Admin": "manage_team edit_roles edit_restaurant edit_website view_audit_log",
}
GROUP_OF = {code: group for group, codes in GROUPS.items() for code in codes.split()}

# What the Owner can switch on for themselves for a few hours. Never discounts, refunds, roles or security.
LENDABLE = ("take_orders", "manage_orders", "manage_tables", "manage_menu", "mark_availability", "work_kitchen", "take_payments")
