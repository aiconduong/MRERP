from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0020_schedule_priority_backfill')]
    operations = [migrations.AddField('campaignschedule', 'deferred_collection', models.ForeignKey(
        to='crm_domain.campaigncollection', on_delete=django.db.models.deletion.PROTECT, null=True, related_name='+'))]
