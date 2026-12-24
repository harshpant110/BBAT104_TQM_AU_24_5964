from django.urls import path, re_path

from devices.screens import play_clip
from phones import views as phones
from restaurant.views import health, robots, site, sitemap, staff_app
from service.views import dish_photo

from .api import api

urlpatterns = [
    path("health", health),
    path("robots.txt", robots),
    path("sitemap.xml", sitemap),
    path("menu/photo/<str:code>.webp", dish_photo),
    path("menu/clip/<str:code>.<str:kind>", play_clip),
    path("api/", api.urls),
    path("staff/manifest.webmanifest", phones.description),
    path("staff/icon-<int:size>.png", phones.icon),
    path("staff/worker.js", phones.worker),
    re_path(r"^staff(/.*)?$", staff_app),
    re_path(r"^(?!static/)(?P<path>.*)$", site),  # everything else is the restaurant's website
]
