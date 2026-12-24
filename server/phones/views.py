"""What makes a phone treat the staff screens as an app: its description, its icon, and the program that shows messages."""

import io

from django.http import Http404, HttpResponse, JsonResponse
from django.views.decorators.cache import cache_control, never_cache
from PIL import Image, ImageDraw

from guests.models import SitePhoto
from restaurant.models import Restaurant
from restaurant.views import NOT_BUILT, built_page

GOLD, INK = "#e9b949", "#101511"  # as in web/public/icon.svg
SIZES = (180, 192, 512)


@never_cache
def description(request):
    restaurant = Restaurant.current()
    name = restaurant.name if restaurant else "RestroFlow"
    return JsonResponse(
        {
            "id": "/staff/", "name": name, "short_name": name[:12].strip(), "start_url": "/staff/", "scope": "/staff/", "display": "standalone",
            "background_color": INK, "theme_color": INK,
            "icons": [{"src": f"/staff/icon-{size}.png", "sizes": f"{size}x{size}", "type": "image/png", "purpose": use} for size in SIZES[1:] for use in ("any", "maskable")],
        },
        content_type="application/manifest+json",
    )  # fmt: skip


def own_icon():
    """The receipt of icon.svg, drawn again because phones want a picture made of dots."""
    icon = Image.new("RGB", (512, 512), GOLD)
    draw, corners = ImageDraw.Draw(icon), [(9, 7), (23, 7), (23, 25), (20.7, 23.2), (18.3, 25), (16, 23.2), (13.7, 25), (11.3, 23.2), (9, 25)]
    draw.polygon([(x * 16, y * 16) for x, y in corners], fill=INK)
    for y in (12, 16):
        draw.line([(12 * 16, y * 16), (20 * 16, y * 16)], fill=GOLD, width=29)
    return icon


def with_logo(data):
    """On white and well inside, because phones cut icons round."""
    logo = Image.open(io.BytesIO(data)).convert("RGBA")
    logo = logo.resize([max(1, round(side * 340 / max(logo.size))) for side in logo.size], Image.Resampling.LANCZOS)
    icon = Image.new("RGB", (512, 512), "white")
    icon.paste(logo, ((512 - logo.width) // 2, (512 - logo.height) // 2), logo)
    return icon


@cache_control(max_age=24 * 60 * 60)
def icon(request, size):
    if size not in SIZES:
        raise Http404
    logo, out = SitePhoto.objects.filter(place="logo").select_related("photo").first(), io.BytesIO()
    (with_logo(bytes(logo.photo.data)) if logo else own_icon()).resize((size, size), Image.Resampling.LANCZOS).save(out, "PNG")
    return HttpResponse(out.getvalue(), content_type="image/png")


@never_cache
def worker(request):
    program = built_page("worker.js")
    return HttpResponse(program or NOT_BUILT, status=200 if program else 503, content_type="text/javascript" if program else "text/plain")
