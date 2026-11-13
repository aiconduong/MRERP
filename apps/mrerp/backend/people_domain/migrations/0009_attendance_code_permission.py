from django.db import migrations


def create_permission(apps, schema_editor):
    ContentType = apps.get_model('contenttypes', 'ContentType')
    Permission = apps.get_model('auth', 'Permission')
    ct, _ = ContentType.objects.get_or_create(app_label='people_domain', model='employee')
    Permission.objects.get_or_create(content_type=ct, codename='view_attendance_code',
                                     defaults={'name':'Can view attendance code by explicit designation'})


class Migration(migrations.Migration):
    dependencies = [('people_domain', '0008_account_handover')]
    operations = [migrations.RunPython(create_permission, migrations.RunPython.noop)]
