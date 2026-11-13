from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0019_interval_campaign_schedule')]
    operations = [
        migrations.AddField('campaignschedule', 'priority_from', models.DateField(null=True)),
        migrations.AddField('campaignschedule', 'priority_to', models.DateField(null=True)),
    ]
