from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from .models import Employee, AuditEvent
from .services import update_employee_details
from rest_framework.exceptions import PermissionDenied


class EmployeeCodeTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-Only-1234!', verbosity=0)

    def setUp(self):
        users = get_user_model()
        self.hr = users.objects.get(username='hr.demo')
        self.staff = users.objects.get(username='staff.demo')
        self.leader = users.objects.get(username='leader.demo')
        self.target = self.staff.employee_profile
        self.url = f'/api/v1/people/employees/{self.target.pk}/'
        self.client.force_login(self.hr)

    def change_code(self, code='MRE001', version=None):
        return self.client.patch(self.url, {'employee_code': code, 'expected_version': version or self.target.version}, format='json')

    def test_hr_renames_code_and_username_atomically_without_password_or_uuid_change(self):
        password, pk, user_pk = self.staff.password, self.target.pk, self.staff.pk
        result = self.change_code(' mre001 ')
        self.assertEqual(result.status_code, 200, result.data)
        self.target.refresh_from_db()
        self.staff.refresh_from_db()
        self.assertEqual((self.target.pk, self.staff.pk, self.staff.password), (pk, user_pk, password))
        self.assertEqual((self.target.employee_code, self.staff.username), ('MRE001', 'MRE001'))
        self.assertTrue(AuditEvent.objects.filter(target_uuid=str(pk), action='people.employee.updated').exists())
        self.client.logout()
        self.assertTrue(self.client.login(username='MRE001', password='Test-Only-1234!'))
        self.assertFalse(self.client.login(username='staff.demo', password='Test-Only-1234!'))

    def test_create_uses_assigned_number_and_derives_username(self):
        result = self.client.post('/api/v1/people/employees/', {'employee_code': 'mre123', 'create_account': True}, format='json')
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(result.data['username'], 'MRE123')
        self.assertEqual(result.data['employee_code'], 'MRE123')

    def test_create_cannot_supply_unrelated_username(self):
        result = self.client.post('/api/v1/people/employees/', {'employee_code': 'MRE123', 'username': 'another.login'}, format='json')
        self.assertEqual(result.status_code, 400)
        self.assertFalse(Employee.objects.filter(employee_code='MRE123').exists())

    def test_invalid_codes_are_rejected_without_changing_account(self):
        for code in ('ABC1', 'MRE000', 'MRE-001', 'MRE', 'MRE1.5', 'MRE١'):
            with self.subTest(code=code):
                self.assertEqual(self.change_code(code).status_code, 400)
        self.staff.refresh_from_db()
        self.assertEqual(self.staff.username, 'staff.demo')

    def test_duplicate_code_or_username_rolls_back(self):
        Employee.objects.create(employee_code='MRE001')
        self.assertEqual(self.change_code('mre001').status_code, 400)
        get_user_model().objects.create_user(username='mre002')
        self.assertEqual(self.change_code('MRE002').status_code, 400)
        self.target.refresh_from_db()
        self.staff.refresh_from_db()
        self.assertEqual(self.target.employee_code, 'STF01')
        self.assertEqual(self.staff.username, 'staff.demo')

    def test_stale_version_does_not_rename_account(self):
        self.assertEqual(self.change_code(version=self.target.version + 1).status_code, 400)
        self.staff.refresh_from_db()
        self.assertEqual(self.staff.username, 'staff.demo')

    def test_leader_and_staff_cannot_edit_even_own_or_outside_team_code(self):
        for user in (self.staff, self.leader):
            self.client.force_login(user)
            self.assertEqual(self.change_code().status_code, 403)
            other = get_user_model().objects.get(username='other.demo').employee_profile
            result = self.client.patch(f'/api/v1/people/employees/{other.pk}/', {'employee_code': 'MRE888', 'expected_version': other.version}, format='json')
            self.assertIn(result.status_code, [403, 404])  # outside a Leader's Teams is not even visible
        with self.assertRaises(PermissionDenied):
            update_employee_details(actor=self.staff, employee=self.target, validated_data={'employee_code': 'MRE001', 'expected_version': self.target.version})

    def test_self_profile_cannot_change_code(self):
        self.client.force_login(self.staff)
        self.client.patch('/api/v1/people/employees/me/', {'employee_code': 'MRE001', 'expected_version': self.target.version}, format='json')
        self.target.refresh_from_db()
        self.assertEqual(self.target.employee_code, 'STF01')

    def test_inactive_or_terminated_hr_cannot_change_code(self):
        self.hr.employee_profile.employment_status = 'terminated'
        self.hr.employee_profile.save()
        self.assertEqual(self.change_code().status_code, 403)
        self.hr.is_active = False
        self.hr.save()
        self.assertIn(self.change_code().status_code, (401, 403))

    def test_staff_response_does_not_expose_another_username(self):
        self.assertEqual(self.change_code().status_code, 200)
        self.client.force_login(self.staff)
        response = self.client.get('/api/v1/people/employees/')
        self.assertEqual(response.status_code, 200)
        for row in response.data['results']:
            self.assertNotIn('username', row)
            self.assertNotIn('national_id', row)

    @override_settings(IDENTITY_MODE='oidc')
    def test_oidc_rename_fails_before_any_local_mutation(self):
        from .identity_adapter import IdentityAdapterUnavailable
        with self.assertRaises(IdentityAdapterUnavailable):
            update_employee_details(actor=self.hr, employee=self.target, validated_data={'employee_code': 'MRE001', 'expected_version': self.target.version})
        self.target.refresh_from_db()
        self.staff.refresh_from_db()
        self.assertEqual((self.target.employee_code, self.staff.username), ('STF01', 'staff.demo'))

    def test_csv_and_candidate_conversion_enforce_same_rule(self):
        from .csv_services import import_employee_csv
        from recruitment_domain.serializers import CandidateConvertSerializer
        from rest_framework.exceptions import ValidationError
        file = SimpleUploadedFile('people.csv', b'employee_code,display_name,job_title,team_code\nABC1,Test,QA,ALPHA\n')
        with self.assertRaises(ValidationError):
            import_employee_csv(actor=self.hr, uploaded_file=file)
        serializer = CandidateConvertSerializer(data={'employee_code': 'mre009', 'create_account': True})
        self.assertTrue(serializer.is_valid(), serializer.errors)
        self.assertEqual(serializer.validated_data['username'], 'MRE009')

    def test_provision_later_uses_current_code(self):
        target = Employee.objects.create(employee_code='MRE050')
        result = self.client.post(f'/api/v1/people/employees/{target.pk}/account/provision/', {}, format='json')
        self.assertEqual(result.status_code, 200, result.data)
        target.refresh_from_db()
        self.assertEqual(target.identity_user.username, 'MRE050')

    def test_debug_persona_tracks_renamed_identity_without_new_permissions(self):
        from mock_identity.views import available_debug_personas
        permissions = self.hr.get_all_permissions()
        target = self.hr.employee_profile
        update_employee_details(actor=self.hr, employee=target, validated_data={'employee_code': 'MRE090', 'expected_version': target.version})
        self.assertIn('MRE090', [p['username'] for p in available_debug_personas()])
        user = get_user_model().objects.get(pk=self.hr.pk)
        self.assertEqual(user.get_all_permissions(), permissions)
