from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0018_combo_pricing')]
    operations = [
        migrations.AddField('campaignschedule', 'mode', models.CharField(max_length=16, default='daily', choices=[('daily', 'Daily'), ('interval', 'Every 30 minutes')])),
        migrations.AddField('campaignschedule', 'last_success_at', models.DateTimeField(null=True)),
        migrations.AddField('campaignschedule', 'last_fetched_at', models.DateTimeField(null=True)),
        migrations.AddField('campaignschedule', 'error_code', models.CharField(max_length=40, blank=True)),
        migrations.AddField('campaignschedule', 'collection_kind', models.CharField(max_length=16, default='recent')),
    ]
