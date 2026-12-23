import logging
import time
from concurrent.futures import ThreadPoolExecutor

from django.core.management.base import BaseCommand
from django.db import close_old_connections, connection

from devices.printing import due, forget_lost, work
from restroflow.pulse import bump

log = logging.getLogger("printing")
AT_ONCE = 8  # a slow printer never holds up the others


def work_alone(printer_id):
    try:
        if work(printer_id):
            bump()
    except Exception:
        log.exception("Printer %s", printer_id)
    finally:
        connection.close()


class Command(BaseCommand):
    help = "Sends kitchen tickets and bills to the printers on the network and by USB. Runs all the time."

    def handle(self, **options):
        busy, looked = {}, 0
        with ThreadPoolExecutor(AT_ONCE) as pool:
            while True:
                close_old_connections()
                try:
                    if time.monotonic() - looked > 10:
                        looked = time.monotonic()
                        if forget_lost():
                            bump()
                    for printer_id in due():
                        if printer_id not in busy or busy[printer_id].done():
                            busy[printer_id] = pool.submit(work_alone, printer_id)
                except Exception:
                    log.exception("The printers could not be looked after this time")
                time.sleep(1)
