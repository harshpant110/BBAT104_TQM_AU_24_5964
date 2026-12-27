"""What the people who look after the stock should know now."""

from datetime import timedelta

from django.db.models import Exists, OuterRef
from django.utils import timezone

from .models import Entry, Item, Move, Wanted
from .reports import expiring
from .units import shown


def stock_alerts(user):
    found = []
    if not user.can("record_stock"):
        return found
    # The key holds the moment it ran low, so the same item is news again after it was filled up.
    # An item that was only just added, and never had any stock, is no news.
    had_some = Exists(Move.objects.filter(item=OuterRef("pk")))
    for item in Item.objects.filter(had_some, low_since__isnull=False).order_by("-low_since")[:20]:
        text = f"{item} is low: {shown(item.on_hand)} {item.unit} left"
        found.append({"key": f"low-{item.id}-{item.low_since:%y%m%d%H%M%S%f}", "kind": "stock", "text": text, "to": "/inventory?filter=low"})
    past = [batch for batch in expiring() if batch["is_past"]]
    if past:
        names = ", ".join(sorted({batch["item"] for batch in past}))
        found.append(
            {
                "key": f"past-{max(b['id'] for b in past)}-{len(past)}",
                "kind": "stock",
                "text": f"Past the use-by date: {names}",
                "to": "/inventory/shopping-list#expiring",
            }
        )
    if user.can("manage_stock"):
        for entry in Entry.objects.filter(look="waiting", status="posted").select_related("made_by"):
            found.append(
                {
                    "key": f"waste-{entry.id}",
                    "kind": "approval",
                    "text": f"{entry.made_by} threw away a large amount",
                    "to": f"/inventory/journal?entry={entry.id}",
                }
            )
        for wanted in Wanted.objects.filter(status="waiting").select_related("asked_by"):
            text = f"{wanted.asked_by} asks for goods" + (", urgent" if wanted.is_urgent else "")
            found.append({"key": f"wanted-{wanted.id}", "kind": "approval", "text": text, "to": "/inventory/procurement"})
        for entry in Entry.objects.filter(status="draft", kind__in=["count", "correction"]).exclude(made_by=user).select_related("made_by"):
            found.append(
                {
                    "key": f"draft-{entry.id}",
                    "kind": "approval",
                    "text": f"{entry.made_by} wrote a {entry.get_kind_display().lower()} to post",
                    "to": f"/inventory/journal?entry={entry.id}",
                }
            )
    since = timezone.now() - timedelta(hours=12)
    for wanted in Wanted.objects.filter(asked_by=user, decided_at__gt=since).exclude(status="waiting"):
        said = "refused" if wanted.status == "refused" else "approved"
        text = f"Your request for goods was {said}" + (f": {wanted.answer}" if wanted.answer else "")
        found.append({"key": f"answered-{wanted.id}", "kind": "decided", "text": text, "to": "/inventory/procurement"})
    return found
