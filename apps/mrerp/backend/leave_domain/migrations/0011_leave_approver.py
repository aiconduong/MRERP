from django.db import migrations, models
import django.db.models.deletion


def grant_ceo(apps, schema_editor):
    ct, _ = apps.get_model('contenttypes', 'ContentType').objects.get_or_create(app_label='leave_domain', model='leaverequest')
    permission, _ = apps.get_model('auth', 'Permission').objects.get_or_create(content_type=ct,
        codename='review_leader_leave_request', defaults={'name': 'Can review leader leave requests'})
    for group in apps.get_model('auth', 'Group').objects.filter(name='People CEO'):
        group.permissions.add(permission)


class Migration(migrations.Migration):
    dependencies = [('leave_domain', '0010_attendance_source_retention')]
    operations = [
        migrations.AddField(model_name='leaverequest', name='assigned_approver', field=models.ForeignKey(
            to='people_domain.employee', on_delete=django.db.models.deletion.PROTECT,
            null=True, blank=True, related_name='assigned_leave_requests')),
        migrations.AlterModelOptions(name='leaverequest', options={'ordering': ['-created_at'], 'permissions': [
            ('submit_leave_request', 'Can submit own leave request'),
            ('view_own_leave_request', 'Can view own leave requests'),
            ('review_team_leave_request', 'Can review leave requests in led teams'),
            ('review_leader_leave_request', 'Can review leader leave requests'),
            ('view_company_attendance', 'Can view company attendance projection')]}),
        migrations.RunPython(grant_ceo, migrations.RunPython.noop),
    ]
