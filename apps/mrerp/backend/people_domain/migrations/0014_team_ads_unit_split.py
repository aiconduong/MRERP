"""ADR-0092: Ads units inside a Team. Trend Ads, Thái Lan and Malaysia are split into Facebook and Google (user, 18-19/11/2026)."""
from django.db import migrations, models


def split(apps, schema_editor):
    apps.get_model('people_domain', 'Team').objects.filter(code__in=['TREND_ADS', 'THAILAND', 'MALAYSIA']).update(ads_unit_split=True)


class Migration(migrations.Migration):
    dependencies = [('people_domain', '0013_no_forced_password_change')]
    operations = [
        migrations.AddField(model_name='team', name='ads_unit_split', field=models.BooleanField(default=False)),
        migrations.RunPython(split, migrations.RunPython.noop),
    ]
