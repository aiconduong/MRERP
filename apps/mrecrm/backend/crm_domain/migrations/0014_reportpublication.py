from django.db import migrations, models


def bootstrap(apps, schema_editor):
    months = set()
    for model in ['SheetDay', 'CampaignCoverage']:
        months.update(d.strftime('%Y-%m') for d in apps.get_model('crm_domain', model).objects.values_list('date', flat=True).distinct())
    publication = apps.get_model('crm_domain', 'ReportPublication')
    for month in sorted(months):
        publication.objects.get_or_create(key='bootstrap:' + month, defaults={'month': month})


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0013_campaign_website_leads')]
    operations = [
        migrations.CreateModel(name='ReportPublication', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('key', models.CharField(max_length=180, unique=True)),
            ('month', models.CharField(db_index=True, max_length=7)),
            ('created_at', models.DateTimeField(auto_now_add=True)),
        ]),
        migrations.RunPython(bootstrap, migrations.RunPython.noop),
    ]
