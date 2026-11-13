from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("documents_domain", "0002_company_read_capability")]
    operations = [migrations.AddField(model_name="document", name="external_url", field=models.URLField(blank=True, max_length=2048))]
