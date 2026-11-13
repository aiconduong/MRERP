from django.contrib.auth import get_user_model
from django.core.management import call_command
from rest_framework.test import APITestCase
from leave_domain.models import AttendanceEmployeeMapping, AttendanceRecord
from leave_domain.actual_attendance import prepare_batch, preview_payload, commit_batch, ImportConflict
from leave_domain.attendance_parser import parse_workbook
from leave_domain.test_hr_month import monthly_file


class AttendanceCodeTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)

    def setUp(self):
        self.hr = get_user_model().objects.get(username='hr.demo')
        self.staff = get_user_model().objects.get(username='staff.demo')
        self.person = self.staff.employee_profile
        self.url = f'/api/v1/people/employees/{self.person.pk}/'
        self.client.force_login(self.hr)

    def change(self, code):
        self.person.refresh_from_db()
        return self.client.patch(self.url, {'attendance_code': code, 'expected_version': self.person.version}, format='json')

    def test_configured_code_refreshes_pending_and_keeps_history(self):
        content = monthly_file()
        batch = prepare_batch(self.hr, 'fake.xlsx', content, parse_workbook(content))
        self.assertEqual(self.change('001').status_code, 200)
        self.assertEqual(preview_payload(batch)['mappings']['001'], str(self.person.pk))
        commit_batch(self.hr, batch.pk, {'001':str(self.person.pk)}, False)
        self.assertEqual(AttendanceRecord.objects.filter(employee=self.person).count(), 30)
        self.assertEqual(self.change('00075').data['attendance_code'], '00075')
        self.assertEqual(AttendanceRecord.objects.filter(employee=self.person).count(), 30)
        self.assertFalse(AttendanceEmployeeMapping.objects.filter(source_code='001').exists())
        self.assertEqual(self.change('').status_code, 200)
        self.assertFalse(AttendanceEmployeeMapping.objects.filter(employee=self.person).exists())

    def test_duplicate_stale_and_forbidden(self):
        other = get_user_model().objects.get(username='other.demo').employee_profile
        AttendanceEmployeeMapping.objects.create(employee=other, source_code='00075')
        self.assertEqual(self.change('00075').status_code, 400)
        self.assertEqual(self.change('00 75').status_code, 400)
        self.assertEqual(self.change('002').status_code, 200)
        self.assertEqual(self.client.patch(self.url, {'attendance_code':'003','expected_version':1},format='json').status_code,400)
        for username in ('staff.demo','leader.demo'):
            self.client.force_login(get_user_model().objects.get(username=username))
            self.assertEqual(self.change('004').status_code,403)
            self.assertNotIn('attendance_code', self.client.get(self.url).data)
        self.client.force_login(self.hr)
        self.hr.is_active = False
        self.hr.save(update_fields=['is_active'])
        self.assertIn(self.change('004').status_code, (401,403))

    def test_old_preview_cannot_restore_removed_code(self):
        self.change('001')
        content = monthly_file()
        batch = prepare_batch(self.hr,'fake.xlsx',content,parse_workbook(content))
        self.change('002')
        self.assertNotIn('001',preview_payload(batch)['mappings'])
        with self.assertRaises(ImportConflict):
            commit_batch(self.hr,batch.pk,{'001':str(self.person.pk)},False,selected_codes=['001'])

    def test_explicit_reader_and_ceo_redaction(self):
        from django.contrib.auth.models import Permission
        from people_domain.serializers import AuditEventSerializer
        from people_domain.models import AuditEvent
        self.change('00075')
        ceo = get_user_model().objects.get(username='ceo.demo')
        self.client.force_login(ceo)
        self.assertNotIn('attendance_code', self.client.get(self.url).data)
        self.assertEqual(self.change('00076').status_code, 403)
        event = AuditEvent.objects.filter(changes__has_key='attendance_code').latest('created_at')
        self.assertNotIn('attendance_code', AuditEventSerializer(event).data['changes'])
        permission = Permission.objects.get(content_type__app_label='people_domain', codename='view_attendance_code')
        self.staff.user_permissions.add(permission)
        self.client.force_login(self.staff)
        self.assertEqual(self.client.get(self.url).data['attendance_code'], '00075')
        self.assertEqual(self.change('00076').status_code, 403)
        self.staff.employee_profile.employment_status = 'terminated'
        self.staff.employee_profile.save(update_fields=['employment_status'])
        self.assertNotIn('attendance_code', self.client.get(self.url).data)
