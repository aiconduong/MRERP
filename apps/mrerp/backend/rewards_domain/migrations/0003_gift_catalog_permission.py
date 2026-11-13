from django.db import migrations


def grant_hr(apps, schema_editor):
    ct, _ = apps.get_model('contenttypes', 'ContentType').objects.get_or_create(
        app_label='rewards_domain', model='rewardgift')
    permission, _ = apps.get_model('auth', 'Permission').objects.get_or_create(
        content_type=ct, codename='manage_gift_catalog',
        defaults={'name': 'Can manage reward gift catalog'})
    group = apps.get_model('auth', 'Group').objects.filter(name='People HR').first()
    if group:
        group.permissions.add(permission)


class Migration(migrations.Migration):
    dependencies = [('rewards_domain', '0002_alter_starledgerentry_entry_type_rewardgift_and_more')]
    operations = [
        migrations.AlterModelOptions(name='rewardgift', options={
            'ordering': ['cost', 'title'],
            'permissions': [('manage_gift_catalog', 'Can manage reward gift catalog')]}),
        migrations.RunPython(grant_hr, migrations.RunPython.noop),
    ]
