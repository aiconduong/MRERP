from django.db import migrations, models

class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0021_schedule_deferred_collection')]
    operations = [
        migrations.AddField('campaigncollection','selective',models.BooleanField(default=False)),
        migrations.AddField('campaigncollection','telemetry',models.JSONField(default=dict)),
        migrations.AddField('campaigncollectionitem','date_from',models.DateField(null=True)),
        migrations.AddField('campaigncollectionitem','priority',models.PositiveSmallIntegerField(default=0)),
        migrations.AddField('campaigncollectionitem','evidence',models.JSONField(default=dict)),
        migrations.AlterField('campaignschedule','mode',models.CharField(max_length=16,default='daily',choices=[('daily','Daily'),('interval','Every 30 minutes'),('selective','Five daily slots')])),
    ]
