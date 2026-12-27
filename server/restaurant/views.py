import json
import re

from django.conf import settings
from django.db import connection
from django.http import HttpResponse, JsonResponse
from django.utils.html import escape
from django.views.decorators.cache import never_cache

from .models import Restaurant


@never_cache
def health(request):
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1")
    return JsonResponse({"status": "ok"})


def built_page(name):
    """A page of the built web app, or None while it is not built."""
    page = settings.BASE_DIR / "webapp" / "app" / name
    return page.read_text() if page.exists() else None


NOT_BUILT = "Build the web app first: cd web && npm run build"


@never_cache
def staff_app(request, path=None):
    """The staff app is one page; it reads the rest of the address itself."""
    page = built_page("index.html")
    return HttpResponse(page) if page else HttpResponse(NOT_BUILT, status=503, content_type="text/plain")


# ---------------------------------------------------------------- the website: one page as well, with its first words filled in for search engines

OPEN_PAGES = {"": "", "our-menu": "Menu", "order-online": "Order online", "book": "Book a table", "about": "About us", "contact": "Contact and opening hours"}
OTHER_PAGES = re.compile(
    r"^(menu|takeaway|table|privacy|terms|issue|orders(/\d+)?|account(/.*)?|(booking|takeaway/status|order|t|bill|pay|screen|kiosk|buzzer|tag|no-more)/[^/]+)$"
)
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


@never_cache
def site(request, path=""):
    page, path = built_page("site.html"), path.rstrip("/")
    if not page:
        return HttpResponse(NOT_BUILT, status=503, content_type="text/plain")
    restaurant, is_open_page = Restaurant.current(), path in OPEN_PAGES
    name = restaurant.name if restaurant else "RestroFlow"
    title = f"{OPEN_PAGES[path]} | {name}" if OPEN_PAGES.get(path) else name
    head = [f"<title>{escape(title)}</title>"]
    if restaurant and is_open_page:
        about = restaurant.tagline or f"{name}: menu, opening hours and contact."
        head += [
            f'<meta name="description" content="{escape(about)}">', f'<link rel="canonical" href="{settings.PUBLIC_URL}/{path}">',
            f'<meta property="og:title" content="{escape(title)}">', f'<meta property="og:description" content="{escape(about)}">',
            '<script type="application/ld+json">' + as_data(facts(restaurant)) + "</script>",
        ]  # fmt: skip
    else:
        head.append('<meta name="robots" content="noindex">')
    known = is_open_page or OTHER_PAGES.match(path)
    return HttpResponse(re.sub(r"<title>.*?</title>", lambda _: "\n    ".join(head), page, count=1), status=200 if known else 404)


def as_data(value):
    return json.dumps(value, ensure_ascii=False).replace("<", "\\u003c")


def facts(restaurant):
    """What search engines show next to the result. Only what the restaurant filled in."""
    found = {
        "@context": "https://schema.org", "@type": "Restaurant", "name": restaurant.name, "url": settings.PUBLIC_URL,
        "address": restaurant.address_for_guests, "telephone": restaurant.phone, "email": restaurant.email, "hasMenu": f"{settings.PUBLIC_URL}/our-menu",
        "sameAs": [link["url"] for link in restaurant.links],
        "openingHoursSpecification": [
            {"@type": "OpeningHoursSpecification", "dayOfWeek": day, "opens": opens, "closes": closes}
            for day, slots in zip(DAYS, restaurant.opening_hours, strict=True) for opens, closes in slots
        ],
    }  # fmt: skip
    return {key: value for key, value in found.items() if value}


def robots(request):
    return HttpResponse(f"User-agent: *\nDisallow: /staff\nDisallow: /api/\nSitemap: {settings.PUBLIC_URL}/sitemap.xml\n", content_type="text/plain")


def sitemap(request):
    rows = "".join(f"<url><loc>{settings.PUBLIC_URL}/{path}</loc></url>" for path in OPEN_PAGES)
    return HttpResponse(f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{rows}</urlset>', content_type="application/xml")
