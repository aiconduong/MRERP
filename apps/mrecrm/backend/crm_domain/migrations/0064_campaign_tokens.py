"""ADR-0124 (user 02/12/2026): several Facebook tokens (one per Business Manager) per Team. Additive only:
the token a Team has today stays Token 1 on its connection; no row moves."""
import uuid

import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0063_sheet_kind')]
    operations = [
        migrations.AddField(model_name='campaignconnection', name='listed', field=models.JSONField(blank=True, null=True)),
        migrations.CreateModel(
            name='CampaignToken',
            fields=[
                ('uuid', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('source_id', models.CharField(max_length=40, unique=True)),
                ('source_revision', models.CharField(blank=True, max_length=64)),
                ('listed', models.JSONField(blank=True, null=True)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('created_by', models.UUIDField(null=True)),
                ('connection', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='tokens', to='crm_domain.campaignconnection')),
            ],
            options={'ordering': ['created_at', 'uuid']},
        ),
        migrations.AddField(model_name='campaignaccount', name='token',
                            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT,
                                                    related_name='accounts', to='crm_domain.campaigntoken')),
    ]
