# ADR-0105: log of Webcake deliveries the CRM refused.
import uuid
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('crm_domain', '0050_gg_usd_rate_and_ads_codes'),
    ]

    operations = [
        migrations.CreateModel(
            name='WebcakeDeliveryRejection',
            fields=[
                ('uuid', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('reason', models.CharField(max_length=24)),
                ('http_status', models.PositiveSmallIntegerField()),
                ('code', models.CharField(blank=True, max_length=60)),
                ('size', models.PositiveIntegerField(default=0)),
                ('page_id', models.UUIDField(blank=True, null=True)),
                ('display_id', models.CharField(blank=True, max_length=120)),
                ('placed_at', models.CharField(blank=True, max_length=40)),
                ('organization_id', models.CharField(blank=True, max_length=100)),
                ('team_uuid', models.UUIDField(blank=True, db_index=True, null=True)),
                ('trace_id', models.CharField(blank=True, max_length=64)),
                ('source', models.CharField(max_length=10)),
                ('attempts', models.PositiveIntegerField(default=1)),
                ('first_seen_at', models.DateTimeField(db_index=True)),
                ('last_seen_at', models.DateTimeField()),
            ],
            options={
                'indexes': [models.Index(fields=['page_id', 'display_id', 'reason'], name='webcake_rejection_order')],
            },
        ),
    ]
