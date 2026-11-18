"""ADR-0089: turn off the forced password change for every employee already flagged."""
from django.db import migrations


def clear(apps, schema_editor):
    apps.get_model('people_domain', 'EmployeeAccountState').objects.filter(must_change_password=True).update(must_change_password=False)


class Migration(migrations.Migration):
    dependencies = [('people_domain', '0012_hr_full_people_edit')]
    operations = [migrations.RunPython(clear, migrations.RunPython.noop)]
