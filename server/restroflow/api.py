import logging

from django.db import IntegrityError, OperationalError
from django.http import Http404
from ninja import NinjaAPI
from ninja.errors import AuthenticationError, ValidationError

from books.api import router as books_router
from connections.api import router as connections_router
from connections.keys import router as keys_router
from connections.mcp import router as mcp_router
from connections.platforms import router as platforms_router
from devices.buzzers import router as buzzers_router
from devices.printers import router as printers_router
from devices.screens import router as screens_router
from guests.api import router as guests_router
from guests.kiosk import router as kiosk_router
from guests.staff import router as guest_work_router
from guests.tags import router as tags_router
from guests.visitors import remember_device
from money.alerts import router as alerts_router
from money.api import router as money_router
from money.bills_api import router as bills_router
from money.online_api import router as online_router
from money.till_api import router as till_router
from office.notes import router as notes_router
from office.papers import router as papers_router
from offline.api import router as offline_router
from people.access import Problem, SignedIn
from people.api import router as people_router
from people.doors import router as doors_router
from people.tabs import router as tabs_router
from phones.api import router as phones_router
from regulars.api import router as regulars_router
from reports.api import router as reports_router
from restaurant.api import router as restaurant_router
from restaurant.backups import router as backups_router
from service.api import router as service_router
from service.floor import router as floor_router
from service.menu import router as menu_router
from service.menu_file import router as menu_file_router
from staffing.api import router as staffing_router
from stock.allergens_api import router as allergens_router
from stock.api import router as stock_router
from stock.buying_api import router as buying_router

from .pulse import router as pulse_router

log = logging.getLogger(__name__)

# Every call needs a signed-in person unless it says auth=None. A test lists the calls that do.
api = NinjaAPI(title="RestroFlow", auth=SignedIn(), docs_url=None, openapi_url=None)
api.add_router("", people_router)
api.add_router("", doors_router)
api.add_router("", tabs_router)
api.add_router("", restaurant_router)
api.add_router("", backups_router)
api.add_router("", service_router)
api.add_router("", menu_router)
api.add_router("", menu_file_router)
api.add_router("", floor_router)
api.add_router("", money_router)
api.add_router("", bills_router)
api.add_router("", online_router)
api.add_router("", till_router)
api.add_router("", alerts_router)
api.add_router("", books_router)
api.add_router("", reports_router)
api.add_router("", staffing_router)
api.add_router("", regulars_router)
api.add_router("", allergens_router)
api.add_router("", stock_router)
api.add_router("", buying_router)
api.add_router("", guests_router)
api.add_router("", guest_work_router)
api.add_router("", kiosk_router)
api.add_router("", tags_router)
api.add_router("", screens_router)
api.add_router("", printers_router)
api.add_router("", buzzers_router)
api.add_router("", papers_router)
api.add_router("", notes_router)
api.add_router("", connections_router)
api.add_router("", keys_router)
api.add_router("", platforms_router)
api.add_router("", mcp_router)
api.add_router("", phones_router)
api.add_router("", offline_router)
api.add_router("", pulse_router)


def answer(request, status, code, message, fields=None):
    return api.create_response(request, {"code": code, "message": message, "fields": fields or {}}, status=status)


@api.exception_handler(Problem)
def on_problem(request, error):
    return remember_device(request, answer(request, error.status_code, error.code, str(error), error.fields))


@api.exception_handler(AuthenticationError)
def on_signed_out(request, error):
    return answer(request, 401, "signed_out", "You are signed out. Sign in again.")


@api.exception_handler(Http404)
def on_missing(request, error):
    return answer(request, 404, "not_found", "That was not found.")


@api.exception_handler(IntegrityError)
@api.exception_handler(OperationalError)
def on_clash(request, error):
    """Two people, or two taps, did the same at the same moment, or the database is starting. Nothing was saved, and a second try helps."""
    log.exception("%s %s failed in the database", request.method, request.path)
    return answer(request, 503, "server", "That did not work. Please try again.")


FIELD_MESSAGES = {
    "username": "Use 3 to 40 letters, numbers, dots or dashes.",
    "phone": "Enter a phone number, for example +91 98765 43210.",
    "email": "Enter an email address, for example name@example.com.",
    "pin": "Use 4 to 8 digits.",
    "hsn": "This code has 4, 6 or 8 digits.",
    "upi_address": "Write it like name@bank.",
}
# The library's own words are for programmers. These are for the person at the screen.
PROBLEM_MESSAGES = {
    "missing": "Fill this in.",
    "string_too_short": "Write at least {min_length} characters.",
    "string_too_long": "Use at most {max_length} characters.",
    "too_short": "Choose at least {min_length}.",
    "too_long": "Choose at most {max_length}.",
    "greater_than": "This must be more than {gt}.",
    "greater_than_equal": "This must be {ge} or more.",
    "less_than_equal": "This can be at most {le}.",
    "int_parsing": "Enter a whole number.",
    "int_type": "Enter a whole number.",
    "decimal_parsing": "Enter a number.",
    "decimal_type": "Enter a number.",
    "decimal_max_places": "Use at most {decimal_places} digits after the point.",
    "decimal_max_digits": "This number is too long.",
    "decimal_whole_digits": "This number is too long.",
    "date_from_datetime_parsing": "Choose a day.",
    "date_type": "Choose a day.",
    "datetime_from_date_parsing": "Choose a day and a time.",
    "datetime_type": "Choose a day and a time.",
    "time_parsing": "Enter a time.",
    "time_type": "Enter a time.",
}


@api.exception_handler(ValidationError)
def on_invalid(request, error):
    fields = {}
    for problem in error.errors:
        # loc is ("body", "data", "<field>", ...)
        field = next((str(part) for part in problem["loc"][2:3]), "form")
        kind = "missing" if problem["type"] == "string_too_short" and problem["ctx"]["min_length"] == 1 else problem["type"]
        plain = PROBLEM_MESSAGES.get(kind, "").format(**problem.get("ctx", {}))
        ours = problem["msg"].removeprefix("Value error, ") if problem["type"] == "value_error" else "Check how this is written."
        message = FIELD_MESSAGES.get(field) or plain or ours
        fields.setdefault(field, message)
    return answer(request, 422, "check_fields", "Check the marked fields.", fields)
