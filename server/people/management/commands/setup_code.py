from django.conf import settings
from django.core.management.base import BaseCommand

from people.setup import is_set_up, setup_code


class Command(BaseCommand):
    help = "Shows the code for first-time setup, until an Owner account exists."

    def handle(self, **options):
        if is_set_up():
            self.stdout.write("RestroFlow is already set up.")
        else:
            self.stdout.write(f"First-time setup: open {settings.PUBLIC_URL}/staff/ and enter this setup token: {setup_code()}")
