import uuid

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0061_pos_keys')]

    operations = [
        migrations.CreateModel(
            name='ReportTab',
            fields=[
                ('uuid', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('team_uuid', models.UUIDField(db_index=True)),
                ('kind', models.CharField(max_length=10)),
                ('value', models.CharField(max_length=64)),
                ('created_by', models.UUIDField()),
                ('created_at', models.DateTimeField(auto_now_add=True)),
            ],
            options={'constraints': [models.UniqueConstraint(fields=('team_uuid', 'kind', 'value'), name='crm_report_tab_unique')]},
        ),
    ]
