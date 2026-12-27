"""Copies of all data: the Owner's screen, the storage outside, and the orders to the backup service."""

import hashlib
import re
import tempfile
import threading
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

from django.conf import settings
from django.db import connection
from django.test import SimpleTestCase, override_settings
from django.utils import timezone

from people.models import AuditEntry
from people.permissions import Role
from people.tests.helpers import PASSWORD, ApiTestCase
from reports.watch import news
from restaurant import backups, outside
from restaurant.models import Backup, BackupJob, Restaurant, Storage

SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
FILE = "restroflow-20261220-030000.dump"


class SignatureTests(SimpleTestCase):
    def test_the_signature_is_the_one_amazon_prints(self):
        """The example "GET Bucket Lifecycle" in Amazon's description of Signature Version 4."""
        got = outside.headers_for(
            "GET", "https://examplebucket.s3.amazonaws.com/?lifecycle=", outside.EMPTY, region="us-east-1", key_id="AKIAIOSFODNN7EXAMPLE", secret=SECRET,
            now=datetime(2013, 5, 24, tzinfo=UTC),
        )  # fmt: skip
        self.assertTrue(got["Authorization"].endswith("Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543"), got)


class FakeStorage(BaseHTTPRequestHandler):
    """Keeps files, and lets in only who signs with the right key."""

    def answer(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        server, sent = self.server, self.headers["Authorization"]
        good = outside.headers_for(
            self.command, f"http://{self.headers['Host']}{self.path}", hashlib.sha256(body).hexdigest(), region="auto", key_id="key-1", secret=SECRET,
            now=datetime.strptime(self.headers["x-amz-date"], "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC),
        )  # fmt: skip
        code, out = 200, b""
        if sent != good["Authorization"]:
            code = 403
        elif not self.path.startswith("/copies/"):
            code = 404
        elif self.command == "PUT":
            server.files[self.path] = body
        elif self.command == "GET":
            out = server.files.get(self.path, b"")
        elif server.keeps_all:
            code = 403
        else:
            server.files.pop(self.path, None)
            code = 204
        self.send_response(code)
        if code != 204:
            self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    do_GET = do_PUT = do_DELETE = answer

    def log_message(self, *args):
        pass


class BackupCase(ApiTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        settings = override_settings(BACKUP_FOLDER=folder.name)
        settings.enable()
        self.addCleanup(settings.disable)
        self.owner = self.client_for(Role.OWNER)

    def ok(self, method, path, body=None):
        response = self.call(self.owner, method, path, body)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def no(self, code, method, path, body=None):
        response = self.call(self.owner, method, path, body)
        self.assertEqual(response.json().get("code"), code, response.content)
        return response.json()

    def made(self, name=FILE, days_ago=0, content=b"all the data"):
        (self.folder / name).write_bytes(content)
        made = Backup.objects.create(is_good=True, file=name, size=len(content))
        Backup.objects.filter(pk=made.pk).update(at=timezone.now() - timedelta(days=days_ago))
        return made


class ScreenTests(BackupCase):
    def test_what_is_in_the_folder(self):
        self.made(days_ago=3)
        self.made("restroflow-20261221-030000.dump", days_ago=2)
        (self.folder / "brought-from-home.dump").write_bytes(b"?")
        (self.folder / "restroflow-1.dump.unfinished").write_bytes(b"?")
        (self.folder / "notes.txt").write_bytes(b"?")
        got = self.ok("get", "backups")["copies"]
        self.assertEqual([one["file"] for one in got], ["brought-from-home.dump", "restroflow-20261221-030000.dump", FILE])
        self.assertEqual([one["is_checked"] for one in got], [False, True, True])
        (self.folder / FILE).write_bytes(b"changed since")
        self.assertFalse(self.ok("get", "backups")["copies"][2]["is_checked"])

    def test_the_data_from_before_a_restore_can_be_deleted(self):
        name = "restroflow_before_20261220_101500"
        real = {"file": name, "size": 9, "at": timezone.now()}
        with patch("restaurant.backups.from_before", return_value=[real]):
            self.no("wrong_password", "post", "backups/forget", {"file": name, "password": "nope"})
            self.no("no_such_copy", "post", "backups/forget", {"file": "restroflow", "password": PASSWORD})
            self.assertEqual(self.ok("post", "backups/forget", {"file": name, "password": PASSWORD})["job"]["what"], "forget")
        self.assertEqual(BackupJob.objects.get().file, name)
        self.assertTrue(AuditEntry.objects.filter(action="backup_forget_asked", subject=name).exists())

    def test_no_folder_is_no_copies(self):
        with override_settings(BACKUP_FOLDER="/nowhere"):
            self.assertEqual(self.ok("get", "backups")["copies"], [])

    def test_the_rules(self):
        rules = {"backup_every": 7, "backup_hour": 2, "backup_keep": 10}
        self.assertEqual(self.ok("put", "backups", rules)["rules"], {**rules, "backup_weekday": None, "backup_monthday": None})
        for more in ({"backup_weekday": 7}, {"backup_monthday": 31}):
            self.assertEqual({**self.ok("put", "backups", rules | more)["rules"], **more}, {**rules, "backup_weekday": None, "backup_monthday": None, **more})
        self.no("check_fields", "put", "backups", rules | {"backup_weekday": 1, "backup_monthday": 1})
        for wrong in ({"backup_every": 0}, {"backup_hour": 24}, {"backup_keep": 0}, {"backup_keep": 61}):
            self.no("check_fields", "put", "backups", rules | wrong)

    def test_when_the_service_makes_a_copy(self):
        """Runs the question of deploy/backup.sh itself."""
        script = (settings.BASE_DIR.parent / "deploy" / "backup.sh").read_text()
        question = re.search(r'elif \[ -n "\$\(ask --command "(.*?)"\)" \]', script, re.S)[1]
        hour_ago = timezone.localtime() - timedelta(hours=1)
        if hour_ago.date() != timezone.localdate():
            self.skipTest("Too close to midnight")

        def is_due(good, **rule):
            Restaurant.objects.update(**{"backup_every": 1, "backup_weekday": None, "backup_monthday": None, "backup_hour": hour_ago.hour, **rule})
            Backup.objects.all().delete()
            Backup.objects.create(at=good, is_good=True, file="x", size=1)
            with connection.cursor() as cursor:
                cursor.execute("SET LOCAL TIME ZONE 'Asia/Kolkata'")
                cursor.execute(question)
                return bool(cursor.fetchone())

        now, day = timezone.localtime(), hour_ago.isoweekday()
        tomorrow, yesterday = day % 7 + 1, (day - 2) % 7 + 1
        for good, rule, answer in (
            (now - timedelta(days=1), {}, True), (now - timedelta(days=1), {"backup_every": 2}, False), (now, {}, False),
            (now - timedelta(days=6), {"backup_weekday": day}, True), (now, {"backup_weekday": day}, False),
            (now - timedelta(days=5), {"backup_weekday": tomorrow}, False), (now - timedelta(days=7), {"backup_weekday": tomorrow}, True),
            (now, {"backup_weekday": yesterday}, False), (now - timedelta(days=2), {"backup_weekday": yesterday}, True),
            (now - timedelta(days=1), {"backup_monthday": hour_ago.day}, True), (now, {"backup_monthday": hour_ago.day}, False),
            (now - timedelta(days=32), {"backup_monthday": 31}, True), (now, {"backup_monthday": 31}, False), (now - timedelta(days=32), {"backup_monthday": 1}, True),
        ):  # fmt: skip
            self.assertEqual(is_due(good, **rule), answer, (good, rule))

    def test_the_next_copy(self):
        self.made(days_ago=0)
        for rule, now, wanted in (
            ({}, (2026, 1, 30, 2), (2026, 1, 30)), ({}, (2026, 1, 30, 4), (2026, 1, 31)), ({"backup_weekday": 1}, (2026, 1, 30, 4), (2026, 2, 2)),
            ({"backup_monthday": 31}, (2026, 2, 1, 0), (2026, 2, 28)), ({"backup_every": 5}, (2026, 1, 30, 4), (2026, 2, 3)),
        ):  # fmt: skip
            Restaurant.objects.update(**{"backup_every": 1, "backup_weekday": None, "backup_monthday": None, "backup_hour": 3, **rule})
            Backup.objects.update(at=timezone.make_aware(datetime(2026, 1, 29, 3)))
            with patch("django.utils.timezone.now", return_value=timezone.make_aware(datetime(*now))):
                self.assertEqual(backups.next_run(), timezone.make_aware(datetime(*wanted, 3)))

    def test_asking_twice_makes_one_copy(self):
        self.ok("post", "backups/now")
        self.assertEqual(self.ok("post", "backups/now")["job"], {"what": "make", "file": "", "is_running": False, "is_stuck": False})
        self.assertEqual(BackupJob.objects.count(), 1)
        BackupJob.objects.update(asked_at=timezone.now() - timedelta(minutes=5))
        self.assertTrue(self.ok("get", "backups")["job"]["is_stuck"])  # the backup service does not answer
        BackupJob.objects.update(done_at=timezone.now(), problem="The copy could not be made.")
        self.assertEqual(self.ok("get", "backups")["problem"], "The copy could not be made.")

    def test_the_owner_hears_when_copies_stop(self):
        self.made(days_ago=2)
        self.assertEqual(news(), [])
        Backup.objects.update(at=timezone.now() - timedelta(days=4))
        self.assertEqual([one["kind"] for one in news()], ["Backup"])

    def test_nobody_else(self):
        for role in Role:
            if role != Role.OWNER:
                self.assertEqual(self.call(self.client_for(role), "get", "backups").status_code, 403)


class OneCopyTests(BackupCase):
    def test_a_download_needs_the_password_and_the_link_ends(self):
        self.made()
        self.no("wrong_password", "post", "backups/link", {"file": FILE, "password": "wrong"})
        self.no("no_such_copy", "post", "backups/link", {"file": "../../etc/passwd", "password": PASSWORD})
        link = self.ok("post", "backups/link", {"file": FILE, "password": PASSWORD})["link"]
        response = self.owner.get(link)
        self.assertEqual(b"".join(response.streaming_content), b"all the data")
        self.assertIn(FILE, response["Content-Disposition"])
        self.assertEqual(self.client_for(Role.MANAGER).get(link).status_code, 403)
        with patch("django.core.signing.time.time", return_value=timezone.now().timestamp() + 400):
            self.assertEqual(self.owner.get(link).status_code, 404)
        self.assertEqual(self.owner.get(link + "x").status_code, 404)
        self.assertEqual(AuditEntry.objects.filter(action="backup_taken", subject=FILE).count(), 1)

    def test_putting_one_back_needs_the_word_and_the_password(self):
        self.made()
        ask = {"file": FILE, "password": PASSWORD, "word": "restore"}
        self.no("not_sure", "post", "backups/restore", ask | {"word": "yes"})
        self.no("wrong_password", "post", "backups/restore", ask | {"password": "wrong"})
        self.no("no_such_copy", "post", "backups/restore", ask | {"file": "other.dump"})
        self.assertFalse(BackupJob.objects.exists())
        self.assertEqual(self.ok("post", "backups/restore", ask)["job"]["file"], FILE)
        self.ok("post", "backups/restore", ask)
        self.made("restroflow-20261221-030000.dump")
        self.no("busy", "post", "backups/restore", ask | {"file": "restroflow-20261221-030000.dump"})
        self.assertEqual(BackupJob.objects.get().asked_by.role, Role.OWNER)

    def test_nothing_to_catch_up_with(self):
        self.assertEqual(backups.catch_up(), 0)


class OutsideTests(BackupCase):
    def setUp(self):
        super().setUp()
        self.server = HTTPServer(("localhost", 0), FakeStorage)
        self.server.files, self.server.keeps_all = {}, False
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.place = {
            "address": f"http://localhost:{self.server.server_port}",
            "region": "auto",
            "bucket": "copies",
            "folder": "neem",
            "key_id": "key-1",
            "secret_key": SECRET,
        }

    def test_it_is_tried_before_it_is_kept(self):
        self.assertIn("refused these keys", self.no("storage_refused", "put", "backups/outside", self.place | {"secret_key": "wrong"})["message"])
        self.assertIn("no such bucket", self.no("storage_refused", "put", "backups/outside", self.place | {"bucket": "other"})["message"])
        self.assertIn("reached", self.no("storage_refused", "put", "backups/outside", self.place | {"address": "http://localhost:1"})["message"])
        self.no("check_fields", "put", "backups/outside", self.place | {"address": "http://storage.example"})
        self.assertFalse(Storage.objects.exists())
        got = self.ok("put", "backups/outside", self.place)["outside"]
        self.assertNotIn(SECRET, str(got))
        self.assertNotIn(SECRET, Storage.objects.get().locked_key)
        self.assertEqual(self.server.files, {})  # the trial file is gone again
        # Later changes work without typing the key again, but it never goes to another address.
        self.ok("put", "backups/outside", self.place | {"secret_key": "", "folder": ""})
        self.no("no_key", "put", "backups/outside", self.place | {"secret_key": "", "address": "https://storage.example"})

    def test_it_can_be_forgotten(self):
        self.ok("put", "backups/outside", self.place)
        self.assertIsNone(self.ok("delete", "backups/outside")["outside"])
        self.assertEqual(backups.send_outside(), 0)

    def test_the_newest_copy_goes_out_once_and_old_ones_go(self):
        self.ok("put", "backups/outside", self.place)
        self.ok("put", "backups", {"backup_every": 1, "backup_hour": 3, "backup_keep": 2})
        for i in range(4):
            self.made(f"restroflow-2026122{i}-030000.dump", days_ago=4 - i, content=f"day {i}".encode())
            self.assertEqual(backups.send_outside(), 1)
            self.assertEqual(backups.send_outside(), 0)
        self.assertEqual(self.server.files, {f"/copies/neem/restroflow-2026122{i}-030000.dump": f"day {i}".encode() for i in (2, 3)})
        self.assertTrue(self.ok("get", "backups")["copies"][0]["outside_at"])

    def test_a_key_that_may_not_delete_is_fine(self):
        self.server.keeps_all = True
        self.ok("put", "backups/outside", self.place)
        self.ok("put", "backups", {"backup_every": 1, "backup_hour": 3, "backup_keep": 1})
        for i in range(2):
            self.made(f"restroflow-2026122{i}-030000.dump", days_ago=2 - i)
            backups.send_outside()
        self.assertEqual(Storage.objects.get().problem, "")
        self.assertEqual(len([name for name in self.server.files if "dump" in name]), 2)

    def test_a_problem_is_shown_and_tried_again_after_an_hour(self):
        self.ok("put", "backups/outside", self.place)
        self.made()
        Storage.objects.update(bucket="gone")
        self.assertEqual(backups.send_outside(), 1)
        self.assertIn("no such bucket", self.ok("get", "backups")["outside"]["problem"])
        Storage.objects.update(bucket="copies")
        self.assertEqual(backups.send_outside(), 0)
        Storage.objects.update(tried_at=timezone.now() - timedelta(minutes=61))
        self.assertEqual(backups.send_outside(), 1)
        self.assertEqual(self.ok("get", "backups")["outside"]["problem"], "")
