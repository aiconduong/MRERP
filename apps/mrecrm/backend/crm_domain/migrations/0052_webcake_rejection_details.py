# ADR-0105 (23/11): more detail on refused Webcake deliveries, and Webcake workspace names.
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('crm_domain', '0051_webcake_delivery_rejection'),
    ]

    operations = [
        migrations.AddField(model_name='webcakedeliveryrejection', name='ads_code', field=models.CharField(blank=True, default='', max_length=40)),
        migrations.AddField(model_name='webcakedeliveryrejection', name='location', field=models.CharField(blank=True, default='', max_length=500)),
        migrations.AddField(model_name='webcakedeliveryrejection', name='ad_id', field=models.CharField(blank=True, default='', max_length=40)),
        migrations.AddField(model_name='webcakedeliveryrejection', name='campaign_id', field=models.CharField(blank=True, default='', max_length=40)),
        migrations.AddField(model_name='webcakedeliveryrejection', name='key_hint', field=models.CharField(blank=True, default='', max_length=12)),
        migrations.AddField(model_name='webcakedeliveryrejection', name='key_config', field=models.CharField(blank=True, default='', max_length=120)),
        migrations.AddField(model_name='webcakedeliveryrejection', name='fields', field=models.JSONField(blank=True, default=list)),
        migrations.CreateModel(
            name='WebcakeWorkspace',
            fields=[
                ('organization_id', models.CharField(max_length=100, primary_key=True, serialize=False)),
                ('name', models.CharField(max_length=120)),
                ('updated_by', models.UUIDField(blank=True, null=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
        ),
    ]
