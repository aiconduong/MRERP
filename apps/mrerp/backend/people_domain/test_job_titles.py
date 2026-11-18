from django.test import TestCase
from django.core.management import call_command
from rest_framework.test import APIClient
from .models import Employee, Team, AuditEvent
from .job_titles import ADS, TEST, HR, ACCOUNTANT
from .ads_participation import filter_ads_ranking


class JobTitleTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='QA-only-JobTitles-123!', verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.person = Employee.objects.get(identity_user__username='staff.demo')
        self.hr = Employee.objects.get(identity_user__username='hr.demo').identity_user
        self.url = f'/api/v1/people/employees/{self.person.pk}/'

    def change(self, title):
        self.person.refresh_from_db()
        return self.client.patch(self.url, {'job_title': title, 'expected_version': self.person.version}, format='json')

    def test_hr_changes_position_with_audit_and_scope_validation(self):
        self.client.force_authenticate(self.hr)
        self.assertEqual(self.change(ADS).status_code, 200)
        self.assertTrue(AuditEvent.objects.filter(action='people.employee.updated', target_uuid=str(self.person.pk)).exists())
        self.assertEqual(self.change(HR).status_code, 400)
        self.assertEqual(self.change('random position').status_code, 400)
        office = Team.objects.create(code='BACKOFFICE', name='BackOffice')
        self.person.team = office; self.person.save()
        self.assertEqual(self.change(ACCOUNTANT).status_code, 200)
        self.assertEqual(self.change(ADS).status_code, 400)

    def test_staff_cannot_edit_position(self):
        self.client.force_authenticate(self.person.identity_user)
        self.assertIn(self.change(ADS).status_code, [403, 404])

    def test_self_profile_cannot_overwrite_position_or_rank(self):
        self.person.job_title = ADS
        self.person.save(update_fields=['job_title'])
        self.client.force_authenticate(self.person.identity_user)
        before = (self.person.job_title, self.person.rank, self.person.team_id)
        response = self.client.patch('/api/v1/people/employees/me/', {
            'expected_version': self.person.version, 'job_title': TEST, 'rank': 'ceo',
            'team': None, 'display_name': 'QA self update'}, format='json')
        self.assertIn(response.status_code, [200, 400, 403])
        self.person.refresh_from_db()
        self.assertEqual((self.person.job_title, self.person.rank, self.person.team_id), before)
        self.assertEqual(self.client.get('/api/v1/people/employees/me/').data['job_title'], ADS)

    def test_ceo_can_edit_and_leader_only_own_team(self):
        # ADR-0084: Leader edits the position of their own Team members, not outsiders.
        self.client.force_authenticate(Employee.objects.get(identity_user__username='leader.demo').identity_user)
        self.assertEqual(self.change(ADS).status_code, 200)
        other = Employee.objects.get(identity_user__username='other.demo')
        self.assertIn(self.client.patch(f'/api/v1/people/employees/{other.pk}/', {'job_title': ADS, 'expected_version': other.version}, format='json').status_code, [403, 404])
        self.client.force_authenticate(Employee.objects.get(identity_user__username='ceo.demo').identity_user)
        self.assertEqual(self.change(ADS).status_code, 200)

    def test_saved_ads_snapshot_rechecks_current_position(self):
        self.person.job_title = ADS; self.person.save()
        other = Employee.objects.get(identity_user__username='other.demo')
        other.job_title = TEST; other.save()
        payload = {'results': [{'employee_uuid': str(other.pk), 'rank': 1}, {'employee_uuid': str(self.person.pk), 'rank': 2}]}
        result = filter_ads_ranking(payload)
        self.assertEqual(result['results'], [{'employee_uuid': str(self.person.pk), 'rank': 1}])
        self.person.job_title = ''; self.person.save()
        self.assertEqual(filter_ads_ranking(payload)['results'], [])
