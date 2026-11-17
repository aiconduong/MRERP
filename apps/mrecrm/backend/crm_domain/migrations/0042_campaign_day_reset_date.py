from django.db import migrations, models

INDEX = models.Index(fields=['reset', 'date'], name='campaign_day_reset_date')


def create(apps, schema_editor):
    model = apps.get_model('crm_domain', 'CampaignDay')
    if schema_editor.connection.vendor == 'postgresql':
        # Built without blocking report reads or snapshot publication.
        schema_editor.execute('CREATE INDEX CONCURRENTLY IF NOT EXISTS campaign_day_reset_date '
                              'ON crm_domain_campaignday (reset_id, date)')
    else:
        schema_editor.add_index(model, INDEX)


def drop(apps, schema_editor):
    model = apps.get_model('crm_domain', 'CampaignDay')
    if schema_editor.connection.vendor == 'postgresql':
        schema_editor.execute('DROP INDEX CONCURRENTLY IF EXISTS campaign_day_reset_date')
    else:
        schema_editor.remove_index(model, INDEX)


class Migration(migrations.Migration):
    """Đợt C (#15): composite index for per-snapshot, per-day reads."""
    atomic = False

    dependencies = [('crm_domain', '0041_merge_reconciliation_attribution')]

    operations = [
        migrations.SeparateDatabaseAndState(
            state_operations=[migrations.AddIndex(model_name='campaignday', index=INDEX)],
            database_operations=[migrations.RunPython(create, drop)],
        ),
    ]
