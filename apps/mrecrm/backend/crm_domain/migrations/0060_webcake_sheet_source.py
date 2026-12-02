import uuid

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0059_ads_code_fix')]

    operations = [
        migrations.CreateModel(
            name='WebcakeSheetSource',
            fields=[
                ('uuid', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('team_uuid', models.UUIDField(db_index=True)),
                ('spreadsheet_id', models.CharField(max_length=100)),
                ('gid', models.CharField(default='0', max_length=12)),
                ('title', models.CharField(blank=True, max_length=200)),
                ('enabled', models.BooleanField(default=True)),
                ('created_by', models.UUIDField()),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('last_read_at', models.DateTimeField(blank=True, null=True)),
                ('last_ok_at', models.DateTimeField(blank=True, null=True)),
                ('last_error', models.CharField(blank=True, max_length=40)),
                ('rows_seen', models.PositiveIntegerField(default=0)),
                ('added_on', models.DateField(blank=True, null=True)),
                ('added_today', models.PositiveIntegerField(default=0)),
            ],
            options={'constraints': [models.UniqueConstraint(fields=('team_uuid', 'spreadsheet_id', 'gid'), name='webcake_sheet_source_unique')]},
        ),
    ]
