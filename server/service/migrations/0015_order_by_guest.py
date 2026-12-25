from django.db import migrations, models
from django.db.models import Exists, OuterRef, Subquery


def look_back(apps, _):
    """Orders whose first dishes came from a phone at the table: nobody of the staff sent them."""
    Order, Ticket = apps.get_model("service", "Order"), apps.get_model("service", "Ticket")
    tickets = Ticket.objects.filter(order=OuterRef("pk")).order_by("id")
    found = Order.objects.filter(Exists(tickets), source="staff").annotate(first=Subquery(tickets.values("sent_by")[:1])).filter(first=None)
    Order.objects.filter(pk__in=list(found.values_list("pk", flat=True))).update(by_guest=True)


class Migration(migrations.Migration):
    dependencies = [("service", "0014_courses_can_go")]
    operations = [
        migrations.AddField(model_name="order", name="by_guest", field=models.BooleanField(default=False)),
        migrations.AddField(model_name="ticket", name="pays_first", field=models.BooleanField(default=False)),
        migrations.RunPython(look_back, migrations.RunPython.noop, elidable=True),
    ]
