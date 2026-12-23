from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from people import twostep
from people.models import AuditEntry, Staff


class Command(BaseCommand):
    help = "Switches the code app of a person off, for an Owner whose phone is lost. Everybody else asks whoever looks after them."

    def add_arguments(self, parser):
        parser.add_argument("username")

    @transaction.atomic
    def handle(self, username, **options):
        person = Staff.objects.filter(username=username.lower()).first()
        if not person:
            raise CommandError("There is no such username.")
        twostep.switch_off(person)
        AuditEntry.objects.create(action="two_step_reset", subject=str(person), actor_name="On the server")
        self.stdout.write("Done. The password alone is enough now.")
