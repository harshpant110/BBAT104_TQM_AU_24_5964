"""Tests for curated static menu photos, thumbnails, order line photos, and replacement/removal."""

import io
import json
from pathlib import Path
from unittest.mock import patch

from django.core.management import call_command
from django.test import Client
from PIL import Image

from service.menu import MENU_PHOTOS_FILE, dish_photo_url, hero_photo_url, menu_photo_manifest
from service.models import Dish
from service.tests.base import ServiceTestCase

STATIC_MENU_DIR = Path(__file__).resolve().parent.parent / "static" / "menu"


class MenuPhotoTests(ServiceTestCase):
    def test_static_photo_manifest_assets_are_valid_square_webps(self):
        menu_photo_manifest.cache_clear()
        manifest = menu_photo_manifest()
        if not MENU_PHOTOS_FILE.exists():
            self.skipTest("No menu_photos.json manifest present")
        raw = json.loads(MENU_PHOTOS_FILE.read_text(encoding="utf-8"))
        self.assertGreater(len(raw["photos"]), 0)
        seen_slugs = set()
        seen_hashes = set()
        for entry in raw["photos"]:
            slug = entry["slug"]
            self.assertNotIn(slug, seen_slugs, f"Duplicate slug: {slug}")
            seen_slugs.add(slug)
            self.assertNotIn(entry["sha256"], seen_hashes, f"Duplicate image hash for {slug}")
            seen_hashes.add(entry["sha256"])
            self.assertTrue(entry["license"], f"Missing license for {slug}")
            self.assertTrue(entry["source_url"], f"Missing source_url for {slug}")
            self.assertNotRegex(entry["license"], r"(?i)\b(nc|nd|non-commercial|no-deriv)\b")
            full_path = STATIC_MENU_DIR / entry["file"]
            thumb_path = STATIC_MENU_DIR / entry["thumb_file"]
            self.assertTrue(full_path.exists(), f"Missing full image: {full_path}")
            self.assertTrue(thumb_path.exists(), f"Missing thumbnail: {thumb_path}")
            with Image.open(full_path) as im:
                self.assertEqual(im.format, "WEBP")
                self.assertEqual(im.size, (800, 800))
            with Image.open(thumb_path) as im:
                self.assertEqual(im.format, "WEBP")
                self.assertEqual(im.size, (320, 320))
        self.assertEqual(len(manifest), len(raw["photos"]))
        if "hero" in raw:
            hero = raw["hero"]
            self.assertTrue(hero["license"])
            self.assertTrue(hero["source_url"])
            self.assertNotRegex(hero["license"], r"(?i)\b(nc|nd|non-commercial|no-deriv)\b")
            hero_path = STATIC_MENU_DIR / hero["file"]
            self.assertTrue(hero_path.exists(), f"Missing hero image: {hero_path}")
            with Image.open(hero_path) as im:
                self.assertEqual(im.format, "WEBP")
                self.assertEqual(im.size, (1080, 1350))
            self.assertEqual(hero_photo_url(), f"/static/menu/{hero['file']}")

    def test_assign_command_sets_photo_asset_and_preserves_custom_uploads(self):
        fake_manifest = {
            "dal-sample": {
                "slug": "dal-sample",
                "dish_name": self.dal.name,
                "file": "dal-sample-12345678.webp",
                "thumb_file": "dal-sample-320-12345678.webp",
            }
        }
        with (
            patch("service.menu.menu_photo_manifest", return_value=fake_manifest),
            patch("service.management.commands.assign_menu_photos.menu_photo_manifest", return_value=fake_manifest),
        ):
            call_command("assign_menu_photos", stdout=io.StringIO())
            self.dal.refresh_from_db()
            self.assertEqual(self.dal.photo_asset, "dal-sample")
            self.assertIsNone(self.dal.photo_id)
            self.assertEqual(dish_photo_url(self.dal), "/static/menu/dal-sample-12345678.webp")
            self.assertEqual(dish_photo_url(self.dal, thumb=True), "/static/menu/dal-sample-320-12345678.webp")

            # Order details return thumbnail URL for the ordered line.
            order = self.send(self.open(), (self.dal, 1))
            detail = self.ok(self.waiter, "get", f"orders/{order['id']}")
            line = detail["tickets"][0]["lines"][0]
            self.assertEqual(line["photo"], "/static/menu/dal-sample-320-12345678.webp")

            # Guest menu returns both full and thumbnail URLs.
            guest_menu = Client().get("/api/site/menu").json()
            guest_dal = next(d for c in guest_menu["categories"] for d in c["dishes"] if d["id"] == self.dal.id)
            self.assertEqual(guest_dal["photo"], "/static/menu/dal-sample-12345678.webp")
            self.assertEqual(guest_dal["photo_thumb"], "/static/menu/dal-sample-320-12345678.webp")

            # Idempotency: running again leaves it unchanged.
            out = io.StringIO()
            call_command("assign_menu_photos", stdout=out)
            self.assertIn("unchanged=1", out.getvalue())

            # Replacing with a custom upload switches to /menu/photo/... and clears photo_asset.
            buf = io.BytesIO()
            Image.new("RGB", (600, 600), "green").save(buf, "PNG")
            replaced = self.manager.put(f"/api/menu/dishes/{self.dal.id}/photo", buf.getvalue(), content_type="image/png").json()
            self.dal.refresh_from_db()
            self.assertEqual(self.dal.photo_asset, "")
            self.assertIsNotNone(self.dal.photo_id)
            self.assertTrue(replaced["photo"].startswith("/menu/photo/"))
            self.assertEqual(replaced["photo_thumb"], replaced["photo"])

            # Re-running assign_menu_photos does NOT overwrite the Manager's custom upload.
            out2 = io.StringIO()
            call_command("assign_menu_photos", stdout=out2)
            self.assertIn("skipped_custom=1", out2.getvalue())
            self.dal.refresh_from_db()
            self.assertEqual(self.dal.photo_asset, "")
            self.assertIsNotNone(self.dal.photo_id)

            # Removing clears both uploaded photo and static asset.
            removed = self.ok(self.manager, "post", f"menu/dishes/{self.dal.id}/photo/remove")
            self.dal.refresh_from_db()
            self.assertIsNone(self.dal.photo_id)
            self.assertEqual(self.dal.photo_asset, "")
            self.assertIsNone(removed["photo"])
            self.assertIsNone(removed["photo_thumb"])

    def test_unknown_photo_asset_returns_none(self):
        self.dal.photo_asset = "nonexistent-slug"
        self.dal.save(update_fields=["photo_asset"])
        self.assertIsNone(dish_photo_url(self.dal))
        self.assertIsNone(dish_photo_url(self.dal, thumb=True))
        self.assertEqual(Dish.objects.get(pk=self.dal.pk).photo_asset, "nonexistent-slug")
