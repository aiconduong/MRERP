from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0038_webcake_history_run')]
    operations = [
        migrations.AddField('webcakereportbinding', 'attribution_key', models.CharField(max_length=64, blank=True, default='',db_default='')),
        migrations.RemoveConstraint('webcakereportbinding', 'webcake_report_binding_unique'),
        migrations.AddConstraint('webcakereportbinding', models.UniqueConstraint(fields=['organization_id','page_id','attribution_key'], name='webcake_report_binding_attribution_unique')),
        migrations.AddField('webcakewebhookinbox', 'attribution', models.JSONField(default=dict,db_default={})),
        migrations.AddField('webcakewebhookinbox', 'attribution_decision', models.JSONField(default=dict,db_default={})),
        migrations.CreateModel(name='WebcakeAdsIdentity', fields=[('key',models.CharField(max_length=100,primary_key=True,serialize=False)),('evidence',models.JSONField(default=dict)),('expires_at',models.DateTimeField())]),
        migrations.CreateModel(name='WebcakeReviewBatch', fields=[('uuid',models.UUIDField(primary_key=True,serialize=False)),('actor_uuid',models.UUIDField()),('request_hash',models.CharField(max_length=64)),('result',models.JSONField(default=dict)),('created_at',models.DateTimeField(auto_now_add=True))]),
    ]
