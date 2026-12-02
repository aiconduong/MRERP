"""ADR-0121 (user 02/12/2026): an Ads code on the ERP profile (HR and the Team's Leader fill it); one person per code
inside a Team. Empty for everyone at first: nothing changes until someone fills it."""
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('people_domain', '0014_team_ads_unit_split')]
    operations = [
        migrations.AddField(model_name='employee', name='ads_code', field=models.CharField(blank=True, default='', max_length=20)),
        migrations.AddConstraint(
            model_name='employee',
            constraint=models.UniqueConstraint(condition=~models.Q(ads_code=''), fields=('team', 'ads_code'), name='unique_ads_code_per_team'),
        ),
    ]
