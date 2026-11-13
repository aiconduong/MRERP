from django.db import migrations


def forwards(apps, schema_editor):
    ct, _ = apps.get_model('contenttypes', 'ContentType').objects.get_or_create(app_label='leave_domain', model='teamattendanceboard')
    Permission = apps.get_model('auth', 'Permission')
    Group = apps.get_model('auth', 'Group')
    grants = {
        'view_team_attendance_board': ['People Staff', 'People Leader', 'People HR', 'People CEO'],
        'view_company_attendance_board': ['People HR', 'People CEO'],
        'publish_team_attendance_board': ['People HR'],
    }
    for code, groups in grants.items():
        permission, _ = Permission.objects.get_or_create(content_type=ct, codename=code, defaults={'name': code})
        for group in Group.objects.filter(name__in=groups):
            group.permissions.add(permission)


class Migration(migrations.Migration):
    dependencies = [('leave_domain', '0006_team_attendance_publications')]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
