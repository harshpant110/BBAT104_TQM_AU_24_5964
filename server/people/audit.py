from .models import AuditEntry

# What the audit log shows. Every action written anywhere must be listed here; a test checks it.
ACTIONS = {
    "setup": "Set up the restaurant",
    "signed_in": "Signed in",
    "sign_in_failed": "Failed sign-in",
    "signed_out": "Signed out",
    "password_changed": "Changed own password",
    "password_reset_asked": "Asked for a password reset email",
    "password_reset_used": "Reset password by email",
    "profile_changed": "Changed own details",
    "staff_added": "Added a staff account",
    "staff_changed": "Changed a staff account",
    "staff_password_reset": "Gave a new temporary password",
    "staff_switched_off": "Switched off a staff account",
    "staff_switched_on": "Switched on a staff account",
    "role_changed": "Changed what a role can do",
    "restaurant_changed": "Changed restaurant details",
    "service_settings_changed": "Changed service settings",
    "category_added": "Added a menu category",
    "category_changed": "Changed a menu category",
    "category_removed": "Removed a menu category",
    "dish_added": "Added a dish",
    "dish_changed": "Changed a dish",
    "dish_removed": "Removed a dish",
    "dish_photo_changed": "Changed a dish photo",
    "dish_available": "Marked a dish available",
    "dish_sold_out": "Marked a dish sold out",
    "menu_sorted": "Changed the menu order",
    "table_added": "Added a table",
    "table_changed": "Changed a table",
    "table_removed": "Removed a table",
    "table_blocked": "Blocked a table",
    "table_unblocked": "Unblocked a table",
    "tables_assigned": "Assigned tables",
    "order_opened_for": "Opened an order for someone",
    "order_cancelled": "Cancelled an order",
    "order_reassigned": "Gave an order to another waiter",
    "order_moved": "Moved an order to another table",
    "dishes_cancelled": "Cancelled dishes",
    "bill_taken_over": "Took over a bill",
    "bill_issued": "Issued a bill",
    "bill_cancelled": "Cancelled a bill",
    "discount_given": "Gave a discount",
    "discount_removed": "Removed a discount",
    "payment_taken": "Took a payment",
    "refund_given": "Gave money back",
    "approval_asked": "Asked for approval",
    "approval_given": "Approved a request",
    "approval_refused": "Rejected a request",
    "approval_withdrawn": "Withdrew a request",
    "wrong_pin": "Entered a wrong approval PIN",
    "pin_changed": "Changed own approval PIN",
    "till_opened": "Opened a till",
    "cash_in": "Put cash into a till",
    "till_counted": "Counted a till",
    "till_approved": "Approved a till count",
    "till_rejected": "Rejected a till count",
    "day_closed": "Closed the day",
    "money_rules_changed": "Changed the money rules",
    "discount_limit_changed": "Changed a discount limit",
    "emergency_started": "Started emergency access",
    "emergency_ended": "Ended emergency access",
}


def client_address(request):
    from django.conf import settings

    if settings.BEHIND_PROXY:
        # Our proxy appends the address it saw, so only the last entry can be trusted.
        forwarded = request.headers.get("X-Forwarded-For", "").split(",")[-1].strip()
        if forwarded:
            return forwarded
    return request.META.get("REMOTE_ADDR") or None


def record(request, action, *, actor=None, subject="", reason="", **details):
    if action not in ACTIONS:
        raise ValueError(f"Unknown audit action: {action}")
    actor = actor or (request.user if request.user.is_authenticated else None)
    AuditEntry.objects.create(
        actor=actor,
        actor_name=actor.full_name if actor else "",
        actor_role=actor.role if actor else "",
        action=action,
        subject=str(subject)[:160],
        reason=reason,
        details=details,
        address=client_address(request),
    )


def changes(before, after):
    """{field: [old, new]} for the fields that differ."""
    return {field: [before[field], after[field]] for field in after if before[field] != after[field]}
