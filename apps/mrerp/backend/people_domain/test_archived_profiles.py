"""Plan approved 20/11/2026: HR records a former employee (no account) so reports keep their past costs."""
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from people_domain.models import AuditEvent, Employee, EmploymentTransition, Team

URL = '/api/v1/people/employees/archived/'


class ArchivedProfileTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='qa-archived-password', verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.team = Team.objects.filter(is_active=True).first()
        self.body = {'employee_code': 'mre920', 'display_name': '  Khánh  DN ', 'team': str(self.team.pk), 'job_title': 'Ads Google', 'left_on': '2026-11-14'}

    def as_user(self, username):
        self.client.force_authenticate(Employee.objects.get(identity_user__username=username).identity_user)

    def test_hr_creates_a_terminated_profile_without_account(self):
        self.as_user('ceo.demo')
        r = self.client.post(URL, self.body, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        e = Employee.objects.get(employee_code='MRE920')
        self.assertEqual((e.employment_status, e.display_name, e.team_id, e.identity_user_id), ('terminated', 'Khánh DN', self.team.pk, None))
        t = EmploymentTransition.objects.get(employee=e)
        self.assertEqual((t.to_status, str(t.effective_at.date())), ('terminated', '2026-11-14'))
        self.assertTrue(AuditEvent.objects.filter(action='people.employee.archived_created', target_uuid=str(e.pk)).exists())

    def test_used_code_is_never_issued_again(self):
        self.as_user('ceo.demo')
        used = Employee.objects.create(employee_code='MRE930', employment_status='terminated').employee_code.lower()  # retired code
        r = self.client.post(URL, {**self.body, 'employee_code': used}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('không cấp lại', str(r.data))
        self.assertEqual(self.client.post(URL, {**self.body, 'left_on': '2099-01-01'}, format='json').status_code, 400)
        self.assertEqual(self.client.post(URL, {**self.body, 'employee_code': 'KHANHDN'}, format='json').status_code, 400)

    def test_staff_without_add_capability_is_refused(self):
        self.as_user('staff.demo')
        self.assertEqual(self.client.post(URL, self.body, format='json').status_code, 403)
        self.assertFalse(Employee.objects.filter(employee_code='MRE920').exists())
