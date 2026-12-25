from django.core.management.base import BaseCommand, CommandError

from demo.reviews import review_allergens
from demo.today import is_the_demo


class Command(BaseCommand):
    help = "Says and confirms the allergens of everything in the filled example. Nothing is deleted, and what is confirmed already stays as it is."

    def handle(self, **options):
        if not is_the_demo():
            raise CommandError("This is not the example of fill_demo, so nothing was confirmed. In a real restaurant, only a person who looked may do that.")
        self.stdout.write(self.style.SUCCESS(f"Confirmed {review_allergens(say=self.stdout.write)} products."))
