# User 26/11/2026 ("Đồng ý, làm đi"): each Team has its own Ads code table; a code is unique inside a Team only.
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('crm_domain', '0055_sales_fx_rates'),
    ]

    operations = [
        migrations.AlterField(
            model_name='adscodealias',
            name='code',
            field=models.CharField(max_length=20),
        ),
        migrations.AddConstraint(
            model_name='adscodealias',
            constraint=models.UniqueConstraint(fields=('team_uuid', 'code'), name='crm_ads_code_one_per_team'),
        ),
    ]
