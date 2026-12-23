import io

import segno
from django.conf import settings
from django.http import Http404, HttpResponse
from django.shortcuts import render
from django.views.decorators.cache import cache_control, never_cache

from restaurant.models import GstStatus, Restaurant

from .models import Category, Photo

DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


@never_cache
def public_menu(request):
    """The menu guests open from the QR code. No sign-in, nothing about staff or orders."""
    restaurant = Restaurant.current()
    if not restaurant:
        raise Http404
    categories = []
    for category in Category.objects.filter(is_active=True).prefetch_related("dishes__option_groups__options"):
        dishes = [dish for dish in category.dishes.all() if dish.is_active]
        for dish in dishes:
            dish.rate = dish.gst_rate if dish.gst_rate is not None else category.gst_rate
        if dishes:
            categories.append({"id": category.id, "name": category.name, "dishes": dishes})
    return render(
        request,
        "menu.html",
        {
            "restaurant": restaurant,
            "categories": categories,
            "hours": [(day, slots) for day, slots in zip(DAYS, restaurant.opening_hours, strict=True)],
            "has_hours": any(restaurant.opening_hours),
            "composition": restaurant.gst_status == GstStatus.COMPOSITION,
        },
    )


@cache_control(public=True, max_age=31536000, immutable=True)
def dish_photo(request, code):
    photo = Photo.objects.filter(pk=code).first()
    if not photo:
        raise Http404
    return HttpResponse(photo.data, content_type="image/webp")


def menu_qr():
    out = io.BytesIO()
    segno.make(f"{settings.PUBLIC_URL}/menu", error="m").save(out, kind="svg", scale=10, border=4, xmldecl=False, light="#fff")
    return HttpResponse(out.getvalue(), content_type="image/svg+xml")
