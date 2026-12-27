"""Tells the Owner when something breaks on the server. The whole story is in the log of the server."""

import logging
import re
import threading

from django.db import DatabaseError, connection
from django.utils import timezone

log = logging.getLogger(__name__)
MOST = 20  # a day, so that a server in real trouble does not fill the list


def tell_owner(what):
    """Once a day for each kind of fault. It comes to the phone of the Owner as well, when they switched messages on."""
    from office.models import Note
    from people.models import Staff
    from restroflow.pulse import bump

    kind, day = re.sub(r"\d+", "#", what)[:90], timezone.localdate()
    for owner in Staff.objects.filter(role="owner", is_active=True):
        if Note.objects.filter(person=owner, key__startswith=f"fault-{day}-").count() < MOST:
            text = f"Something broke on the server: {kind}. Its log has the details."
            _, is_new = Note.objects.get_or_create(
                person=owner, key=f"fault-{day}-{kind}", defaults={"kind": "unusual", "text": text, "to": "/settings/advanced"}
            )
            if is_new:
                bump(["office_note"])


class TellOwner(logging.Handler):
    """Every fault that is written to the log, whichever program of the server had it."""

    def emit(self, record):
        fault = record.exc_info and record.exc_info[1]
        # When the database is away nobody can be told, and two people who did the same at the same moment are no fault.
        if fault and not isinstance(fault, DatabaseError):
            threading.Thread(target=self.tell, args=(record.getMessage(),), daemon=True).start()

    def tell(self, what):
        """On a connection of its own: what broke may be undoing everything it wrote."""
        try:
            tell_owner(what)
        except Exception as problem:
            log.warning("The Owner could not be told: %s", problem)
        finally:
            connection.close()
