from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("money", "0015_counted_days")]
    operations = [
        migrations.AlterModelOptions(name="happyhour", options={"ordering": ["-id"]}),
        migrations.AddField(model_name="happyhour", name="removed_at", field=models.DateTimeField(null=True)),
        migrations.AddField(model_name="voucher", name="removed_at", field=models.DateTimeField(null=True)),
        migrations.AlterField(model_name="voucher", name="code", field=models.CharField(max_length=24)),
        migrations.AddConstraint(
            model_name="voucher", constraint=models.UniqueConstraint(condition=models.Q(removed_at=None), fields=("code",), name="one_voucher_of_a_code")
        ),
    ]
