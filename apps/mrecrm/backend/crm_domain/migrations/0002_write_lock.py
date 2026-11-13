from django.db import migrations


def create_lock(apps, schema_editor):
    apps.get_model("crm_domain", "WriteLock").objects.get_or_create(pk=1)


class Migration(migrations.Migration):
    dependencies = [("crm_domain", "0001_initial")]
    operations = [migrations.RunPython(create_lock, migrations.RunPython.noop)]
