from django.core.management.base import BaseCommand
from django.db import transaction

from service.menu import menu_photo_manifest
from service.models import Dish


class Command(BaseCommand):
    help = "Assigns curated local static menu photos from service/menu_photos.json to matching active dishes."

    def add_arguments(self, parser):
        parser.add_argument("--force", action="store_true", help="Replace even dishes that already have a custom uploaded photo.")

    @transaction.atomic
    def handle(self, force=False, **options):
        menu_photo_manifest.cache_clear()
        manifest = menu_photo_manifest()
        by_name = {entry["dish_name"].strip().lower(): entry for entry in manifest.values()}
        updated = skipped_uploaded = unchanged = missing = 0
        for dish in Dish.objects.filter(is_active=True).order_by("id"):
            entry = by_name.get(dish.name.strip().lower())
            if not entry:
                missing += 1
                continue
            if dish.photo_id and not force:
                skipped_uploaded += 1
                continue
            if dish.photo_asset == entry["slug"] and not (force and dish.photo_id):
                unchanged += 1
                continue
            dish.photo_asset = entry["slug"]
            fields = ["photo_asset"]
            if force and dish.photo_id:
                dish.photo = None
                fields.append("photo")
            dish.save(update_fields=fields)
            updated += 1
        self.stdout.write(
            f"Menu photos: updated={updated}, unchanged={unchanged}, skipped_custom={skipped_uploaded}, unmatched={missing}"
        )
