"""What a device kept while it had no connection comes later, once each, with the time it was made."""

import uuid
from datetime import datetime, timedelta

from django.db import transaction
from django.http import JsonResponse
from django.utils import timezone

from .models import PriceList, Sent


KEEP = timedelta(days=400)  # no device tries for longer


def time_of(text):
    """As the device says, but never in the future. Without a readable time it is now."""
    now = timezone.now()
    try:
        made = datetime.fromisoformat(text)
        return min(max(made, now - KEEP), now) if made.tzinfo else now
    except (ValueError, OverflowError):
        return now


class OnceMiddleware:
    """A call with the header X-Once counts once, however often it is sent. When it is refused, the same key may be tried again."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        key = request.headers.get("X-Once")
        if not key or request.method != "POST" or not request.path.startswith("/api/") or not request.user.is_authenticated:
            return self.get_response(request)
        try:
            key = uuid.UUID(key)
        except ValueError:
            return JsonResponse({"code": "check_fields", "message": "Check the marked fields.", "fields": {}}, status=422)
        request.once, request.made_at = key, time_of(request.headers.get("X-Made-At", ""))
        with transaction.atomic():  # the key and what it does are saved together, or neither
            row, is_new = Sent.objects.get_or_create(key=key, defaults={"person": request.user, "path": request.path[:200], "made_at": request.made_at})
            if not is_new:
                return JsonResponse({"already": True})
            response = self.get_response(request)
            if response.status_code >= 500:
                transaction.set_rollback(True)
            elif response.status_code >= 400:
                row.delete()  # what a refusal leaves behind, such as a wrong PIN, stays
        return response


def forget_sent():
    """By the clock: old keys, and prices that no device took along for a long time."""
    Sent.objects.filter(at__lt=timezone.now() - KEEP).delete()
    PriceList.objects.filter(used_at__lt=timezone.now() - timedelta(days=90)).delete()
    return 0
