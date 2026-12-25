from django.db import migrations

NAMES = {
    "order_made": "order.created", "order_paid": "order.paid", "order_cancelled": "order.cancelled", "booking_made": "reservation.created", "letter_made": "campaign.message",
}  # fmt: skip


def rename(names):
    def run(apps, schema):
        for address in apps.get_model("connections", "Address").objects.all():
            address.events = [names.get(event, event) for event in address.events]
            address.save(update_fields=["events"])
        for old, new in names.items():
            apps.get_model("connections", "Message").objects.filter(event=old).update(event=new)
        for key in apps.get_model("connections", "Key").objects.filter(rights__contains=["letters"]):
            key.rights = [right for right in key.rights if right != "letters"]  # what it opened is gone: each message now comes to the address
            key.save(update_fields=["rights"])

    return run


class Migration(migrations.Migration):
    dependencies = [("connections", "0001_first")]
    operations = [migrations.RunPython(rename(NAMES), rename({new: old for old, new in NAMES.items()}))]
