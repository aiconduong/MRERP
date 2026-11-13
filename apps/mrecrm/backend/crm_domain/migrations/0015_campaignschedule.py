from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0014_reportpublication')]
    operations = [migrations.CreateModel(name='CampaignSchedule', fields=[
        ('connection', models.OneToOneField(on_delete=django.db.models.deletion.PROTECT, primary_key=True, serialize=False, to='crm_domain.campaignconnection')),
        ('enabled', models.BooleanField(default=False)),
        ('run_at', models.TimeField(default='02:00')),
        ('actor_uuid', models.UUIDField()),
        ('next_run_at', models.DateTimeField(null=True)),
        ('last_run_at', models.DateTimeField(null=True)),
        ('state', models.CharField(default='disabled', max_length=24)),
        ('version', models.PositiveIntegerField(default=1)),
        ('collection', models.ForeignKey(null=True, on_delete=django.db.models.deletion.PROTECT, to='crm_domain.campaigncollection')),
    ])]
