from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0029_employee_cpqc_coverage')]
    operations = [
        migrations.RemoveConstraint(model_name='campaigncollection', name='campaign_one_collection'),
        migrations.AddConstraint(model_name='campaigncollection', constraint=models.UniqueConstraint(
            fields=['connection'], condition=models.Q(status__in=['collecting', 'ready', 'blocked']),
            name='campaign_one_collection')),
    ]
