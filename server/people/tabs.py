"""Every browser tab signs in by itself, so an Owner, a Manager and a Cashier can work side by side in one browser.

A browser shares its cookies between all tabs of an address. Therefore the staff app of each tab has a path of its own, /api/t/<tab>/...,
and the cookies set there are valid only below it: the browser itself never sends them along with a call of another tab. That also holds
for what no program can add a header to, such as a PDF in a new window.

The number of the tab is no secret and opens nothing. Who is there is known only by the session cookie, which no script can read.
"""

import re
import secrets
import time
from importlib import import_module

from django.conf import settings
from django.http import HttpResponse
from ninja import Router

from .access import SignedIn

router = Router()
TAB = re.compile(r"/api/t/([0-9a-f]{32})(/.*)", re.DOTALL)
SHARED = (settings.SESSION_COOKIE_NAME, settings.CSRF_COOKIE_NAME)
KEPT = ("_auth_user_id", "_auth_user_backend", "_auth_user_hash", "seen", "began", "phone", "device")


class TabMiddleware:
    """The rest of the server does not know about tabs: it finds the usual path and the usual cookies."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        found = TAB.fullmatch(request.path_info)
        if not found:
            return self.get_response(request)
        tab, path = found.groups()
        request.path = request.path_info = f"/api{path}"
        for name in SHARED:
            request.COOKIES.pop(name, None)  # never what another page of this address has
            if value := request.COOKIES.pop(f"{name}_{tab}", None):
                request.COOKIES[name] = value
        response = self.get_response(request)
        for name in SHARED:
            if cookie := response.cookies.pop(name, None):
                own = f"{name}_{tab}"
                response.cookies[own] = cookie.value
                response.cookies[own].update({**cookie, "path": path_of(tab)})
                if name == settings.CSRF_COOKIE_NAME:
                    response.cookies[own].update({"max-age": "", "expires": ""})  # a new tab gets a new one, so they need not outlive the browser
        return response


def path_of(tab):
    return f"/api/t/{tab}/"


@router.post("/session/tab", auth=SignedIn(with_temporary_password=True))
def open_tab(request, response: HttpResponse):
    """A tab that was opened out of this one, or is a copy of it: the same person, in a session of its own that ends when this one would have."""
    tab, session = secrets.token_hex(16), import_module(settings.SESSION_ENGINE).SessionStore()
    session.create()
    session.update({key: request.session[key] for key in KEPT if key in request.session})
    session.setdefault("began", int(time.time()))
    session.save()
    response.set_cookie(
        f"{settings.SESSION_COOKIE_NAME}_{tab}", session.session_key, max_age=settings.SESSION_COOKIE_AGE, httponly=True,
        secure=settings.SESSION_COOKIE_SECURE, samesite=settings.SESSION_COOKIE_SAMESITE, path=path_of(tab),
    )  # fmt: skip
    return {"tab": tab}
