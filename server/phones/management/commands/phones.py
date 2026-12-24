import logging
import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from phones.push import tell_phones
from restroflow.pulse import current

log = logging.getLogger("phones")


class Command(BaseCommand):
    help = "Sends new tickets, calls and other news to the phones of the staff who asked for it. Runs all the time."

    def handle(self, **options):
        known, looked = None, 0
        while True:
            close_old_connections()
            started = time.monotonic()
            try:
                # Something changed, or a minute went by: some news comes from the clock alone, such as a booking that is near.
                if (now := current()) != known or started - looked > 60:
                    known, looked = now, started
                    tell_phones()
            except Exception:
                log.exception("The phones could not be told this time")
            time.sleep(max(1, 3 * (time.monotonic() - started)))  # never takes more than a quarter of the time of the database
