from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [("crm_domain", "0004_facebook_source")]
    operations = [migrations.CreateModel(
        name="SheetDay",
        fields=[
            ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
            ("team_uuid", models.UUIDField()), ("date", models.DateField()),
            ("people", models.JSONField(default=list)),
            ("batch", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, to="crm_domain.importbatch")),
        ], options={"constraints": [models.UniqueConstraint(fields=("team_uuid", "date"), name="unique_sheet_team_day")]},
    )]
