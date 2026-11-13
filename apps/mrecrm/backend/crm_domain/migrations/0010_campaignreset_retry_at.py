from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('crm_domain', '0009_campaign_cpqc_policy')]
    operations = [migrations.AddField(model_name='campaignreset', name='retry_at', field=models.DateTimeField(null=True))]
