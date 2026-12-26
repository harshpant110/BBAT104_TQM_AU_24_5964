import time

from django.conf import settings
from django.contrib.auth import logout
from django.middleware.csrf import CsrfViewMiddleware

from .models import SharedDevice


class StrictCsrfMiddleware(CsrfViewMiddleware):
    """Checks every form post and API write. Ignores the 'exempt' mark that Django Ninja puts on its views.

    These addresses are left out, because they never look at who is signed in. Payment providers sign their messages, which only make us
    ask them back. Delivery apps sign their orders. The program that prints on a Windows computer, the buzzers, other software and AI assistants show
    their own secret.
    """

    def process_view(self, request, callback, callback_args, callback_kwargs):
        if request.path.startswith(("/api/pay/message/", "/api/print-helper/", "/api/buzzer/", "/api/connect/", "/api/orders-from/", "/api/mcp")):
            return None
        return super().process_view(request, lambda r: None, callback_args, callback_kwargs)


class SessionLimitMiddleware:
    """Ends a staff session after a quiet period, and after 12 hours whatever happens.

    Screens that refresh themselves send 'X-Background: 1', so an unattended tablet still signs out.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.user.is_authenticated:
            now = int(time.time())
            seen = request.session.get("seen", 0)
            device = request.session.get("device")
            is_old = now - request.session.get("began", now) > settings.SESSION_COOKIE_AGE
            if is_old or now - seen > settings.SESSION_IDLE_SECONDS or (device and not SharedDevice.objects.filter(pk=device).exists()):
                logout(request)
            elif now - seen >= 30 and request.headers.get("X-Background") != "1":
                request.session["seen"] = now
        return self.get_response(request)


def start_session_clock(request):
    request.session["seen"] = int(time.time())
