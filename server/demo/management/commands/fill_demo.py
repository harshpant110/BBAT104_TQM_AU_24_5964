from getpass import getpass

from django.core.management.base import BaseCommand, CommandError

from demo.fill import fill, load
from demo.reviews import review_allergens
from demo.today import fill_today
from money.models import Shift
from people.access import Problem
from people.api import check_password_strength
from people.models import Staff
from restaurant.models import Restaurant
from service.models import Dish, Order, Table
from stock.models import Item


class Command(BaseCommand):
    help = "Fills an empty system with a demo restaurant: menu, stock, staff, guests, and three weeks of orders, bills and working times."

    def add_arguments(self, parser):
        parser.add_argument("--password", help="For all demo accounts. Without it you are asked, and nobody can read it in the history of your shell.")
        parser.add_argument("--owner", default="owner", help="Username of the Owner, if there is none yet.")
        parser.add_argument("--yes", action="store_true", help="Do not ask whether you are sure.")

    def handle(self, password=None, owner="owner", yes=False, **options):
        if any(model.objects.exists() for model in (Dish, Order, Table, Item)):
            raise CommandError(
                "There is a menu, a table or an order here already. The demo goes only into an empty system, so nothing of yours gets mixed with it."
            )
        people = [row["username"] for row in load("staff")["staff"]]
        if taken := Staff.objects.filter(username__in=[*people, *([] if Staff.objects.filter(role="owner").exists() else [owner.lower()])]).first():
            raise CommandError(f"The username {taken.username} is taken already. The demo needs it.")
        if not yes:
            place = Restaurant.current()
            self.stdout.write(
                f"This turns {place.name if place else 'this empty system'} into the demo restaurant The Saffron Table, with invented people and figures."
            )
            self.stdout.write("Bills and payments can never be deleted, so for real work you start again with a new database.")
            if input("Type yes to go on: ").strip().lower() != "yes":
                raise CommandError("Nothing was changed.")
        if password is None:
            password = getpass("Choose a password for the demo accounts: ")
            if getpass("Once more: ") != password:
                raise CommandError("These are not the same. Nothing was changed.")
        try:
            check_password_strength(password, Staff(username="manager"), "password")
        except Problem as problem:
            raise CommandError(problem.fields["password"]) from None
        fill(password, owner.lower(), say=self.stdout.write)
        if not Shift.objects.filter(day=Restaurant.current().day_of()).exists():  # until half past ten in the evening, the data ends yesterday
            fill_today(say=self.stdout.write)
        review_allergens(say=self.stdout.write)
        self.stdout.write(self.style.SUCCESS("The Saffron Table is ready."))
        self.stdout.write(
            f"Sign in as {', '.join(people)}{'' if Staff.objects.filter(role='owner', last_login__isnull=False).exists() else f' or {owner.lower()}'}, all with the password you chose."
        )
