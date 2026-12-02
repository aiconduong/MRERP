# User 01/12/2026: several Pancake POS keys per Team (ADR-0111), none overwriting another; orders of the last
# 30 days are read back by themselves.
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.db import migrations, models
import django.db.models.deletion

LOCAL = ZoneInfo('Asia/Ho_Chi_Minh')
BACK = timedelta(days=30)


def day_start(moment):
    return datetime.combine(moment.astimezone(LOCAL).date(), time.min, tzinfo=LOCAL)


def first_keys(apps, schema_editor):
    """The key a Team saved before 01/12 becomes its first key. Its file is <team>.json, so the key's uuid is the
    Team's uuid and the file stays where it is. Its shops are read again from 30 days back (user: "tự động đọc bù
    luôn trong 1 tháng đổ lại"); orders already counted stay one order."""
    PosConnection = apps.get_model('crm_domain', 'PosConnection')
    PosKey = apps.get_model('crm_domain', 'PosKey')
    PosShop = apps.get_model('crm_domain', 'PosShop')
    for c in PosConnection.objects.exclude(key_revision=''):
        saved = c.key_saved_at or c.confirmed_at or c.updated_at
        counts_from = day_start(saved) - BACK
        key = PosKey.objects.create(uuid=c.team_uuid, team_uuid=c.team_uuid, key_hint=c.key_hint, key_revision=c.key_revision,
                                    key_saved_at=c.key_saved_at, shops_revision=c.shops_revision, shops_seen=c.shops_seen,
                                    counts_from=counts_from, last_error=c.last_error)
        PosShop.objects.filter(team_uuid=c.team_uuid).update(key=key, cursor_until=None, last_started_at=None, last_ok_at=None)


class Migration(migrations.Migration):

    dependencies = [
        ('crm_domain', '0060_webcake_sheet_source'),
    ]

    operations = [
        migrations.CreateModel(
            name='PosKey',
            fields=[
                ('uuid', models.UUIDField(primary_key=True, serialize=False)),
                ('team_uuid', models.UUIDField(db_index=True)),
                ('key_hint', models.CharField(blank=True, max_length=8)),
                ('key_revision', models.CharField(blank=True, max_length=64)),
                ('key_saved_at', models.DateTimeField(blank=True, null=True)),
                ('shops_revision', models.CharField(blank=True, max_length=64)),
                ('shops_seen', models.JSONField(blank=True, default=list)),
                ('counts_from', models.DateTimeField(blank=True, null=True)),
                ('last_error', models.CharField(blank=True, max_length=80)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
            ],
        ),
        migrations.AddField(
            model_name='posshop',
            name='key',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='shops', to='crm_domain.poskey'),
        ),
        migrations.RunPython(first_keys, migrations.RunPython.noop),
    ]
