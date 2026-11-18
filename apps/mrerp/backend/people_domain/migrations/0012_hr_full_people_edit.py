"""ADR-0084 (user-confirmed 18/11/2026): HCNS (People HR) edits every employee like CEO."""
from django.db import migrations

PERMS = ['promote_employee', 'promote_any_employee', 'manage_membership', 'view_company_directory']


def grant(apps, schema_editor):
    Group = apps.get_model('auth', 'Group')
    Permission = apps.get_model('auth', 'Permission')
    group = Group.objects.filter(name='People HR').first()
    if group:
        group.permissions.add(*Permission.objects.filter(content_type__app_label='people_domain', codename__in=PERMS))


def revoke(apps, schema_editor):
    Group = apps.get_model('auth', 'Group')
    Permission = apps.get_model('auth', 'Permission')
    group = Group.objects.filter(name='People HR').first()
    if group:
        group.permissions.remove(*Permission.objects.filter(content_type__app_label='people_domain', codename__in=PERMS))


class Migration(migrations.Migration):
    dependencies = [('people_domain', '0011_positions_and_market'), ('auth', '0012_alter_user_first_name_max_length')]
    operations = [migrations.RunPython(grant, revoke)]
