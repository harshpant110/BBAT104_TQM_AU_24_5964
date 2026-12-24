from django.db import models
from django.db.models.functions import Now

from people.models import Staff


class Sent(models.Model):
    """Something a device kept while it had no connection, and that has arrived. Its key makes it count once."""

    key = models.UUIDField(primary_key=True)
    person = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    path = models.CharField(max_length=200)
    made_at = models.DateTimeField()  # by the clock of the device
    at = models.DateTimeField(db_default=Now())


class PriceList(models.Model):
    """The prices that devices took along. What was sold with them counts at these prices, whatever the menu says by then."""

    code = models.CharField(max_length=64, primary_key=True)  # made from the prices, so the same ones are kept once
    data = models.JSONField()  # {"dishes": {id: [price, half price]}, "options": {id: price}}
    used_at = models.DateTimeField()

    def put_on(self, dishes):
        """On dishes that were just read. They were on the menu when they were sold, whatever they are now."""
        for dish in dishes:
            if known := self.data["dishes"].get(str(dish.id)):
                dish.price, dish.half_price = known
                dish.is_available = dish.is_active = True
            for group in dish.groups:
                for option in group.options.all():
                    option.price = self.data["options"].get(str(option.id), option.price)
