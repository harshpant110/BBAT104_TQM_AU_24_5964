from django.core.management.base import BaseCommand, CommandError

from demo.today import fill_today, is_the_demo


class Command(BaseCommand):
    help = "Adds the work of today, up to now, to the filled example. Every order in it is written once, however often this runs."

    def handle(self, **options):
        if not is_the_demo():
            raise CommandError("This is not the example of fill_demo, so nothing was added. In a real restaurant, invented sales would count as sales.")
        added = fill_today(say=self.stdout.write)
        if not any(added.values()):
            self.stdout.write("Nothing to add: what the plan has up to now is written already, or the day has only begun.")
        self.stdout.write(self.style.SUCCESS(f"Added {', '.join(f'{count} {name}' for name, count in added.items())}."))
