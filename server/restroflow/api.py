from django.http import Http404
from ninja import NinjaAPI
from ninja.errors import AuthenticationError, ValidationError

from money.api import router as money_router
from people.access import Problem, SignedIn
from people.api import router as people_router
from restaurant.api import router as restaurant_router
from service.api import router as service_router

from .pulse import router as pulse_router

# Every call needs a signed-in person unless it says auth=None. A test lists the calls that do.
api = NinjaAPI(title="RestroFlow", auth=SignedIn(), docs_url=None, openapi_url=None)
api.add_router("", people_router)
api.add_router("", restaurant_router)
api.add_router("", service_router)
api.add_router("", money_router)
api.add_router("", pulse_router)


def answer(request, status, code, message, fields=None):
    return api.create_response(request, {"code": code, "message": message, "fields": fields or {}}, status=status)


@api.exception_handler(Problem)
def on_problem(request, error):
    return answer(request, error.status_code, error.code, str(error), error.fields)


@api.exception_handler(AuthenticationError)
def on_signed_out(request, error):
    return answer(request, 401, "signed_out", "You are signed out. Sign in again.")


@api.exception_handler(Http404)
def on_missing(request, error):
    return answer(request, 404, "not_found", "That was not found.")


FIELD_MESSAGES = {
    "username": "Use 3 to 40 letters, numbers, dots or dashes.",
    "phone": "Enter a phone number, for example +91 98765 43210.",
    "email": "Enter an email address, for example name@example.com.",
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
}


@api.exception_handler(ValidationError)
def on_invalid(request, error):
    fields = {}
    for problem in error.errors:
        # loc is ("body", "data", "<field>", ...)
        field = next((str(part) for part in problem["loc"][2:3]), "form")
        plain = PROBLEM_MESSAGES.get(problem["type"], "").format(**problem.get("ctx", {}))
        message = FIELD_MESSAGES.get(field) or plain or problem["msg"].removeprefix("Value error, ")
        fields.setdefault(field, message)
    return answer(request, 422, "check_fields", "Check the marked fields.", fields)
