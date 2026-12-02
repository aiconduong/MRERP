import uuid

from django.db import migrations, models


class Migration(migrations.Migration):
    """ADR-0118: typo'd Ads code -> right code, per Team."""
    dependencies = [
        ('crm_domain', '0058_manual_ad_cost'),
    ]

    operations = [
        migrations.CreateModel(
            name='AdsCodeFix',
            fields=[
                ('uuid', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('team_uuid', models.UUIDField()),
                ('wrong', models.CharField(max_length=20)),
                ('right', models.CharField(max_length=20)),
                ('created_by', models.UUIDField()),
                ('created_at', models.DateTimeField(auto_now_add=True)),
            ],
            options={'constraints': [models.UniqueConstraint(fields=('team_uuid', 'wrong'), name='crm_ads_code_fix_one_per_team')]},
        ),
    ]
