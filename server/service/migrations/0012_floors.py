import django.db.models.functions.text
from django.db import migrations, models

STEP = 7.6  # plans were 100 steps wide until now, and are 760 pixels wide from now on


def onto_the_tables(apps, schema_editor):
    """The place of a table moves from the plan in use to the table itself. Tables that stood on no plan get a row below."""
    Table, Layout, Floor = (apps.get_model("service", name) for name in ("Table", "Layout", "Floor"))
    places = {}
    for plan in Layout.objects.all():
        plan.places = {key: {**place, **{side: round(place[side] * STEP) for side in ("x", "y", "width", "height")}} for key, place in plan.places.items()}
        plan.save(update_fields=["places"])
        if plan.is_current:
            places |= {key: place for key, place in plan.places.items()}
    below, count = {}, {}
    for table in Table.objects.filter(is_active=True):
        place = places.get(str(table.id))
        if place:
            below[table.section] = max(below.get(table.section, 0), place["y"] + place["height"])
    for table in Table.objects.filter(is_active=True).order_by("id"):
        place = places.get(str(table.id))
        if place:
            table.x, table.y, table.width, table.height = place["x"], place["y"], place["width"], place["height"]
            table.shape = {"oval": "round"}.get(place["shape"], place["shape"])
        else:
            row, column = divmod(count.setdefault(table.section, 0), 8)
            count[table.section] += 1
            table.x, table.y = 20 + column * 100, below.get(table.section, 0) + 20 + row * 100
        table.save(update_fields=["x", "y", "width", "height", "shape"])
    names = [
        *Table.objects.filter(is_active=True).order_by("id").values_list("section", flat=True),
        *Layout.objects.order_by("id").values_list("section", flat=True),
    ]
    seen = set()
    for name in names:
        if name and name.lower() not in seen:
            seen.add(name.lower())
            Floor.objects.create(name=name)


def back_onto_the_plans(apps, schema_editor):
    Table, Layout = apps.get_model("service", "Table"), apps.get_model("service", "Layout")
    for plan in Layout.objects.all():
        shapes = dict(Table.objects.filter(id__in=plan.places).values_list("id", "shape"))
        plan.places = {
            key: {
                "turn": 0, "colour": "", "shape": shapes.get(int(key), "square").replace("other", "square"), **place,
                **{side: min(100, round(place[side] / STEP, 2)) for side in ("x", "y", "width", "height")},
            }
            for key, place in plan.places.items()
        }  # fmt: skip
        plan.save(update_fields=["places"])


class Migration(migrations.Migration):
    dependencies = [("service", "0011_order_number")]
    operations = [
        migrations.CreateModel(
            "Floor",
            [
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=40)),
            ],
            {
                "ordering": ["id"],
                "constraints": [models.UniqueConstraint(django.db.models.functions.text.Lower("name"), name="floor_name_once")],
            },
        ),
        migrations.AddField("table", "label", models.CharField(blank=True, max_length=40)),
        migrations.AddField("table", "x", models.PositiveIntegerField(default=20)),
        migrations.AddField("table", "y", models.PositiveIntegerField(default=20)),
        migrations.AddField("table", "width", models.PositiveSmallIntegerField(default=80)),
        migrations.AddField("table", "height", models.PositiveSmallIntegerField(default=80)),
        migrations.AddField("table", "is_hidden", models.BooleanField(default=False)),
        migrations.AddField(
            "table",
            "shape",
            models.CharField(
                choices=[
                    ("square", "Square"),
                    ("round", "Round"),
                    ("long", "Rectangle"),
                    ("booth", "Booth"),
                    ("counter", "Counter / bar seat"),
                    ("other", "Other"),
                ],
                default="square",
                max_length=10,
            ),  # fmt: skip
        ),
        migrations.RunPython(onto_the_tables, back_onto_the_plans),
    ]
