"""Each person's list of what they were told, read and unread. It is made from the alerts on their screen."""

from datetime import timedelta

from django.utils import timezone
from ninja import Router, Schema

from money.api import alerts_for
from people.access import SignedIn
from people.fields import Limited
from people.models import Staff

from .models import Note

router = Router()
SHOWN, KEEP = 100, timedelta(days=14)
NOT_KEPT = ("ticket",)  # the kitchen screen is a list already


def note_down(person, alerts):
    """Writes what is new for this person. Gives back the new notes."""
    alerts = {a["key"][:120]: a for a in alerts if a["kind"] not in NOT_KEPT}
    known = set(Note.objects.filter(person=person, key__in=alerts).values_list("key", flat=True)) if alerts else set()
    new = [Note(person=person, key=key, kind=a["kind"], text=a["text"][:400], to=a["to"][:160]) for key, a in alerts.items() if key not in known]
    return Note.objects.bulk_create(new, ignore_conflicts=True) if new else []


def unread(person):
    return Note.objects.filter(person=person, read_at=None).count()


def write_notes():
    """For everybody, also those whose screen is off. Run by the clock."""
    return sum(len(note_down(person, alerts_for(person))) for person in Staff.objects.filter(is_active=True))


def forget_notes():
    Note.objects.filter(at__lt=timezone.now() - KEEP).delete()
    return 0


@router.get("/notes", auth=SignedIn())
def list_notes(request):
    found = Note.objects.filter(person=request.user)[:SHOWN]
    return {
        "unread": unread(request.user),
        "notes": [{"key": n.key, "kind": n.kind, "text": n.text, "to": n.to, "at": n.at, "is_read": n.read_at is not None} for n in found],
    }


class ReadIn(Schema):
    keys: list[Limited(120)] | None = None  # empty: all of them
    is_read: bool = True


@router.post("/notes/read", auth=SignedIn())
def mark_notes(request, data: ReadIn):
    found = Note.objects.filter(person=request.user, read_at__isnull=data.is_read)
    if data.keys is not None:
        found = found.filter(key__in=data.keys)
    found.update(read_at=timezone.now() if data.is_read else None)
    return {"unread": unread(request.user)}
