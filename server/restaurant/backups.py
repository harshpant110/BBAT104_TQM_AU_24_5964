"""Copies of all data: when they are made, where they go, and putting one back.

The backup service (deploy/backup.sh) makes, checks and restores them. The app only tells it what to do, and reads its folder.
"""

import hashlib
import re
from calendar import monthrange
from datetime import datetime, time, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Annotated

from django.conf import settings
from django.core import signing
from django.core.management import call_command
from django.db import connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.http import FileResponse
from django.utils import timezone
from ninja import Router, Schema
from pydantic import AfterValidator, Field, StringConstraints

from people import limits
from people.access import Problem, needs
from people.audit import record
from people.fields import Limited, Password
from people.models import AuditEntry, Staff
from restroflow.secret import locked, opened

from . import outside
from .api import read, save
from .models import Backup, BackupJob, Restaurant, Storage

router = Router()
OWNER = needs("edit_restaurant")
LOCK = "backup-storage"
FILE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,110}\.dump")
SHORT_OF_COPIES = timedelta(days=2)  # so long after a copy was due, the Owner hears about it
LINK_LASTS = 300

# ---------------------------------------------------------------- what there is


def copies():
    """What is in the folder, newest first. A file that somebody put there by hand counts too: it is checked before it takes over."""
    try:
        files = [one for one in Path(settings.BACKUP_FOLDER).iterdir() if FILE.fullmatch(one.name)]
        found = [(one.name, one.stat()) for one in files]
    except OSError:
        return []
    known = {b.file: b for b in Backup.objects.filter(file__in=[name for name, _ in found], is_good=True)}
    rows = []
    for name, stat in found:
        made = known.get(name)
        at = made.at if made else timezone.datetime.fromtimestamp(stat.st_mtime, timezone.get_current_timezone())
        rows.append({
            "file": name, "at": at, "size": stat.st_size, "is_checked": bool(made and made.size == stat.st_size), "by_hand": bool(made and made.by_hand),
            "outside_at": made and made.outside_at,
        })  # fmt: skip
    return sorted(rows, key=lambda row: row["at"], reverse=True)


def from_before():
    """What each copy that was put back had replaced, newest first. It stays on the server until the Owner deletes it."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT datname, pg_database_size(oid) FROM pg_database WHERE starts_with(datname, current_database() || '_before_') ORDER BY datname DESC"
        )
        found = [(name, size, re.search(r"_before_(\d{8}_\d{6})$", name)) for name, size in cursor.fetchall()]
    return [{"file": name, "size": size, "at": timezone.make_aware(datetime.strptime(at[1], "%Y%m%d_%H%M%S"))} for name, size, at in found if at]


def last_good():
    return Backup.objects.filter(is_good=True).order_by("-at").values_list("at", flat=True).first()


def is_late():
    """No good copy although one was due two days ago. The Owner has to know, because nothing else would show it."""
    restaurant = Restaurant.current()
    good = last_good() or Staff.objects.order_by("id").values_list("created_at", flat=True).first()
    days = 7 if restaurant.backup_weekday else 31 if restaurant.backup_monthday else restaurant.backup_every
    return timezone.now() - good > timedelta(days=days) + SHORT_OF_COPIES


def storage_dict(storage):
    return storage and {
        "address": storage.address, "region": storage.region, "bucket": storage.bucket, "folder": storage.folder, "key_id": storage.key_id, "is_on": storage.is_on,
        "tried_at": storage.tried_at, "problem": storage.problem,
    }  # fmt: skip


def next_run():
    """When the backup service makes the next copy by itself."""
    rules, now = Restaurant.current(), timezone.localtime()
    good = last_good()
    for ahead in range(63):
        day = now.date() + timedelta(days=ahead)
        at = timezone.make_aware(datetime.combine(day, time(rules.backup_hour)))
        if rules.backup_weekday:
            fits = day.isoweekday() == rules.backup_weekday
        elif rules.backup_monthday:
            fits = day.day == min(rules.backup_monthday, monthrange(day.year, day.month)[1])
        else:
            fits = not good or (day - timezone.localdate(good)).days >= rules.backup_every
        if fits and at > now:
            return at


class RulesIn(Schema):
    backup_every: Annotated[int, Field(ge=1, le=31)] = 1
    backup_weekday: Annotated[int, Field(ge=1, le=7)] | None = None
    backup_monthday: Annotated[int, Field(ge=1, le=31)] | None = None
    backup_hour: Annotated[int, Field(ge=0, le=23)]
    backup_keep: Annotated[int, Field(ge=1, le=60)]


def state():
    last = Backup.objects.order_by("-id").first()
    job = BackupJob.objects.filter(done_at=None).order_by("id").first()
    failed = BackupJob.objects.filter(done_at__gt=timezone.now() - timedelta(days=1)).order_by("-done_at").first()
    restored = AuditEntry.objects.filter(action="backup_restored").first()
    return {
        "rules": read(RulesIn),
        "copies": copies(),
        "from_before": from_before(),
        "last_good": last_good(),
        "next_at": next_run(),
        "last_failed": last.at if last and not last.is_good else None,
        "is_late": is_late(),
        "job": job and {
            "what": job.what, "file": job.file, "is_running": bool(job.started_at),
            "is_stuck": not job.started_at and timezone.now() - job.asked_at > timedelta(minutes=2) and not BackupJob.objects.filter(started_at__isnull=False, done_at=None).exists(),
        },
        "problem": failed.problem if failed else "",
        "restored": restored and {"file": restored.subject, "at": restored.at, "by": restored.actor_name},
        "outside": storage_dict(Storage.objects.first()),
    }  # fmt: skip


@router.get("/backups", auth=OWNER)
def read_backups(request):
    return state()


@router.put("/backups", auth=OWNER)
def change_backup_rules(request, data: RulesIn):
    if data.backup_weekday and data.backup_monthday:
        raise Problem(422, "check_fields", "Choose a day of the week or a day of the month.")
    save(request, data, "backup_rules_changed")
    return state()


def ask_for(request, what, file=""):
    """At most one of each kind waits, and another tap adds nothing."""
    job, is_new = BackupJob.objects.get_or_create(what=what, done_at=None, defaults={"file": file, "asked_by": request.user})
    if job.file != file:
        raise Problem(409, "busy", "The backup service is still busy with another one. Try again in a minute.")
    return is_new


@router.post("/backups/now", auth=OWNER)
@transaction.atomic
def make_backup(request):
    if ask_for(request, "make"):
        record(request, "backup_asked")
    return state()


# ---------------------------------------------------------------- one copy


class CopyIn(Schema):
    file: Annotated[str, StringConstraints(max_length=120)]
    password: Password


def check(request, data, known):
    """The password again: whoever holds a copy holds everything."""
    tries = limits.take((f"password:{request.user.id}", 5))
    if not tries:
        raise Problem(429, "too_many_tries", "Too many tries. Wait 15 minutes, then try again.")
    if not request.user.check_password(data.password):
        raise Problem(400, "wrong_password", "Your password is not right.", {"password": "Not right."})
    limits.give_back(tries)
    if data.file not in {one["file"] for one in known}:
        raise Problem(404, "no_such_copy", "This copy is not there any more.")


@router.post("/backups/link", auth=OWNER)
def link_to_copy(request, data: CopyIn):
    check(request, data, copies())
    record(request, "backup_taken", subject=data.file)
    return {"link": f"/api/backups/file?ticket={signing.dumps([request.user.id, data.file], salt=LOCK)}"}


@router.get("/backups/file", auth=OWNER)
def take_copy(request, ticket: Annotated[str, StringConstraints(max_length=600)]):
    try:
        person, file = signing.loads(ticket, salt=LOCK, max_age=LINK_LASTS)
    except signing.BadSignature:
        person = file = None
    path = Path(settings.BACKUP_FOLDER) / (file or "-")
    if person != request.user.id or not path.is_file():
        raise Problem(404, "link_ended", "This link has ended. Start again.")
    try:
        return FileResponse(path.open("rb"), as_attachment=True, filename=file, content_type="application/octet-stream")
    except PermissionError:
        raise Problem(409, "not_readable", "The app may not read this file. It can still be put back, and copied from the folder on the server.") from None


class RestoreIn(CopyIn):
    word: Limited(20)


@router.post("/backups/restore", auth=OWNER)
def restore_copy(request, data: RestoreIn):
    if data.word.strip().upper() != "RESTORE":
        raise Problem(422, "not_sure", "Check the marked fields.", {"word": "Type RESTORE."})
    check(request, data, copies())
    with transaction.atomic():
        if ask_for(request, "restore", data.file):
            record(request, "backup_restore_asked", subject=data.file)
    return state()


@router.post("/backups/forget", auth=OWNER)
def forget_from_before(request, data: CopyIn):
    check(request, data, from_before())
    with transaction.atomic():
        if ask_for(request, "forget", data.file):
            record(request, "backup_forget_asked", subject=data.file)
    return state()


def catch_up():
    """A copy from an older version was put back: bring its tables up to date. Normally there is nothing to do."""
    executor = MigrationExecutor(connection)
    if executor.migration_plan(executor.loader.graph.leaf_nodes()):
        call_command("migrate", interactive=False, verbosity=0)
        return 1
    return 0


# ---------------------------------------------------------------- outside this computer


def _address(value):
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(:\d+)?/?|http://localhost(:\d+)?/?", value):
        raise ValueError("Enter the address, such as https://s3.ap-south-1.amazonaws.com.")
    return value.rstrip("/")


def _folder(value):
    if not re.fullmatch(r"[A-Za-z0-9._/-]*", value) or ".." in value:
        raise ValueError("Use letters, digits and dashes.")
    return value.strip("/")


class StorageIn(Schema):
    address: Annotated[Limited(200), AfterValidator(_address)]
    region: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[A-Za-z0-9-]{1,40}$")]
    bucket: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[A-Za-z0-9.-]{3,80}$")]
    folder: Annotated[Limited(80), AfterValidator(_folder)] = ""
    key_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=160)]
    secret_key: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    is_on: bool = True


@router.put("/backups/outside", auth=OWNER)
def change_storage(request, data: StorageIn):
    """Kept only after a file went there and came back, so nobody relies on an address that does not work."""
    before = Storage.objects.first()
    values = data.dict(exclude={"secret_key"})
    same_place = before and all(getattr(before, field) == values[field] for field in ("address", "key_id"))
    # An old key never goes to a new address: whoever changes the address has to know the key.
    secret = data.secret_key or (same_place and opened(LOCK, before.locked_key)) or ""
    if not secret:
        raise Problem(422, "no_key", "Check the marked fields.", {"secret_key": "Enter the secret key."})
    if data.is_on:
        try:
            outside.try_out(SimpleNamespace(**values), secret)
        except outside.Refused as error:
            raise Problem(409, "storage_refused", str(error)) from None
    Storage.objects.update_or_create(pk=1, defaults={**values, "locked_key": locked(LOCK, secret), "problem": "", "tried_at": None})
    record(request, "backup_storage_changed", subject=data.bucket, address=data.address, is_on=data.is_on)
    return state()


@router.delete("/backups/outside", auth=OWNER)
def forget_storage(request):
    """What is there already stays there."""
    if storage := Storage.objects.first():
        record(request, "backup_storage_changed", subject=storage.bucket, removed=True)
        storage.delete()
    return state()


def send_outside():
    """The newest good copy, if it is not there yet. After a problem again an hour later. Older ones there are cleared like here."""
    storage = Storage.objects.filter(is_on=True).first()
    now = timezone.now()
    if not storage or (storage.problem and storage.tried_at and now - storage.tried_at < timedelta(hours=1)):
        return 0
    newest = Backup.objects.filter(is_good=True).exclude(file="").order_by("-at").first()
    path = newest and Path(settings.BACKUP_FOLDER) / newest.file
    if not newest or newest.outside_at or not path.is_file():
        return 0
    secret = opened(LOCK, storage.locked_key)
    try:
        if not secret:
            raise outside.Refused("The key cannot be read any more, because SECRET_KEY was changed. Enter it again.")
        with path.open("rb") as file:
            body_hash = hashlib.file_digest(file, "sha256").hexdigest()
            file.seek(0)
            outside.send(storage, secret, "PUT", newest.file, file, path.stat().st_size, body_hash, seconds=120)
    except (outside.Refused, OSError) as error:
        problem = str(error) if isinstance(error, outside.Refused) else "The app may not read the copy."
        Storage.objects.filter(pk=1).update(problem=problem, tried_at=now)
        return 1
    Storage.objects.filter(pk=1).update(problem="", tried_at=now)
    Backup.objects.filter(pk=newest.pk).update(outside_at=now)
    there = Backup.objects.filter(outside_at__isnull=False).order_by("-at")
    for old in there[Restaurant.current().backup_keep :]:
        try:
            outside.send(storage, secret, "DELETE", old.file)
        except outside.Refused:
            break  # a key that may not delete is even safer: then the bucket's own rules clear up
        Backup.objects.filter(pk=old.pk).update(outside_at=None)
    return 1
