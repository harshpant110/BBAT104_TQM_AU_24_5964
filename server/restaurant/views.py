from django.conf import settings
from django.db import connection
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render
from django.views.decorators.cache import never_cache

from .models import Restaurant


def home(request):
    """A plain front page. The full restaurant website is stage 3."""
    return render(request, "home.html", {"restaurant": Restaurant.current()})


@never_cache
def health(request):
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1")
    return JsonResponse({"status": "ok"})


@never_cache
def staff_app(request, path=None):
    """The staff app is one page; it reads the rest of the address itself."""
    page = settings.BASE_DIR / "webapp" / "app" / "index.html"
    if not page.exists():
        return HttpResponse("Build the staff app first: cd web && npm run build", status=503, content_type="text/plain")
    return HttpResponse(page.read_bytes())
