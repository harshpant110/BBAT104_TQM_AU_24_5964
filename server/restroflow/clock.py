"""For what happens by the clock (see the housekeeping command)."""

import logging
from smtplib import SMTPException, SMTPServerDisconnected

log = logging.getLogger(__name__)


def each(rows, work):
    """One that goes wrong never stops the others. Returns how many changed."""
    changed = 0
    for row_id in list(rows.values_list("id", flat=True)):
        try:
            changed += bool(work(row_id))
        except Exception:
            log.exception("%s %s failed", work.__name__, row_id)
    return changed


def server_is_gone(error):
    """The mail server itself cannot be reached, so it makes no sense to try the next email now."""
    return isinstance(error, SMTPServerDisconnected) or (isinstance(error, OSError) and not isinstance(error, SMTPException))
