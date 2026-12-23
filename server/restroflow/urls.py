from django.urls import path, re_path

from restaurant.views import health, home, staff_app
from service.views import dish_photo, public_menu

from .api import api

urlpatterns = [
    path("", home),
    path("health", health),
    path("menu", public_menu),
    path("menu/photo/<str:code>.webp", dish_photo),
    path("api/", api.urls),
    re_path(r"^staff(/.*)?$", staff_app),
]
