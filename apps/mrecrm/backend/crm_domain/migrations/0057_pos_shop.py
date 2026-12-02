# ADR-0111 (28/11/2026): LadiPage orders read from Pancake POS; the POS key stays in a private file.
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('crm_domain', '0056_ads_code_per_team'),
    ]

    operations = [
        migrations.CreateModel(
            name='PosConnection',
            fields=[
                ('team_uuid', models.UUIDField(primary_key=True, serialize=False)),
                ('key_hint', models.CharField(blank=True, max_length=8)),
                ('key_revision', models.CharField(blank=True, max_length=64)),
                ('key_saved_at', models.DateTimeField(blank=True, null=True)),
                ('shops_revision', models.CharField(blank=True, max_length=64)),
                ('shops_seen', models.JSONField(blank=True, default=list)),
                ('only_ladipage', models.BooleanField(default=True)),
                ('field_map', models.JSONField(blank=True, default=dict)),
                ('confirmed_at', models.DateTimeField(blank=True, null=True)),
                ('preview', models.JSONField(blank=True, default=list)),
                ('note_fields', models.JSONField(blank=True, default=list)),
                ('last_error', models.CharField(blank=True, max_length=80)),
                ('updated_by', models.UUIDField(blank=True, null=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
        ),
        migrations.CreateModel(
            name='PosShop',
            fields=[
                ('shop_id', models.CharField(max_length=40, primary_key=True, serialize=False)),
                ('team_uuid', models.UUIDField(blank=True, db_index=True, null=True)),
                ('name', models.CharField(blank=True, max_length=200)),
                ('currency', models.CharField(blank=True, max_length=8)),
                ('enabled', models.BooleanField(default=False)),
                ('cursor_until', models.DateTimeField(blank=True, null=True)),
                ('last_started_at', models.DateTimeField(blank=True, null=True)),
                ('last_ok_at', models.DateTimeField(blank=True, null=True)),
                ('last_error', models.CharField(blank=True, max_length=80)),
                ('orders_seen', models.PositiveIntegerField(default=0)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
        ),
    ]
