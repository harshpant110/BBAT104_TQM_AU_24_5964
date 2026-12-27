import django.db.models.deletion
from django.db import migrations, models

WAYS = [("email", "Email"), ("sms", "SMS"), ("whatsapp", "WhatsApp")]
GROUPS = [("all", "All customers"), ("regular", "Loyal"), ("away", "Lapsed"), ("birthday", "Birthday month")]


def by_sms(apps, schema):
    """One word for both ways, before they were told apart."""
    for name in ("Letter", "Campaign"):
        apps.get_model("regulars", name).objects.filter(way="phone").update(way="sms")


def by_phone(apps, schema):
    for name in ("Letter", "Campaign"):
        apps.get_model("regulars", name).objects.filter(way__in=("sms", "whatsapp")).update(way="phone")


class Migration(migrations.Migration):
    dependencies = [("regulars", "0004_kept_letters")]
    operations = [
        migrations.RenameModel("KeptLetter", "Campaign"),
        migrations.AlterModelOptions(name="campaign", options={"ordering": ["-id"]}),
        migrations.AlterField(model_name="campaign", name="name", field=models.CharField(max_length=80)),
        *[
            migrations.AlterField(model_name=model, name=field, field=models.CharField(choices=choices, max_length=10))
            for model in ("campaign", "letter")
            for field, choices in (("group", GROUPS), ("way", WAYS))
        ],
        migrations.AddField(
            model_name="letter",
            name="campaign",
            field=models.ForeignKey(null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="letters", to="regulars.campaign"),
        ),
        migrations.RunPython(by_sms, by_phone),
    ]
