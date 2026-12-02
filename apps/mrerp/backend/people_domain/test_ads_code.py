"""ADR-0121 (user 02/12/2026): the Ads code on the ERP profile. HR and the Team's Leader edit it ("HR và Leader");
one person per code inside a Team; CRM receives it in the context."""
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from .models import AuditEvent, CRMAccessGrant, Employee


class AdsCodeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='QA-only-AdsCode-123!', verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.staff = Employee.objects.get(identity_user__username='staff.demo')  # Team ALPHA
        self.other = Employee.objects.get(identity_user__username='other.demo')  # Team BETA
        self.leader = Employee.objects.get(identity_user__username='leader.demo')  # leads ALPHA
        self.hr = Employee.objects.get(identity_user__username='hr.demo')

    def patch(self, person, **data):
        person.refresh_from_db()
        return self.client.patch(f'/api/v1/people/employees/{person.pk}/', {**data, 'expected_version': person.version}, format='json')

    def test_hr_sets_clears_and_code_is_upper_case(self):
        self.client.force_authenticate(self.hr.identity_user)
        r = self.patch(self.staff, ads_code=' bhanh ')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['ads_code'], 'BHANH')
        self.assertTrue(AuditEvent.objects.filter(action='people.employee.updated', changes__ads_code__to='BHANH').exists())
        self.assertEqual(self.patch(self.staff, ads_code='ĐAIGG').data['ads_code'], 'ĐAIGG')
        for bad in ['B', 'BH-ANH', 'X' * 21]:
            self.assertEqual(self.patch(self.staff, ads_code=bad).status_code, 400, bad)
        self.assertEqual(self.patch(self.staff, ads_code='').status_code, 200)
        self.staff.refresh_from_db(); self.assertEqual(self.staff.ads_code, '')

    def test_one_person_per_code_inside_a_team_other_team_may_reuse(self):
        self.client.force_authenticate(self.hr.identity_user)
        self.assertEqual(self.patch(self.staff, ads_code='GIANG').status_code, 200)
        mate = Employee.objects.create(employee_code='QA900', display_name='QA Mate', team=self.staff.team, employment_status='official')
        r = self.patch(mate, ads_code='giang')
        self.assertEqual(r.status_code, 400)
        self.assertIn('ads_code', r.data['errors'])
        # A person who left keeps the code: still taken (codes are never reissued).
        self.staff.employment_status = 'terminated'; self.staff.save(update_fields=['employment_status'])
        self.assertEqual(self.patch(mate, ads_code='GIANG').status_code, 400)
        self.assertEqual(self.patch(self.other, ads_code='GIANG').status_code, 200)  # another Team

    def test_leader_edits_own_team_only(self):
        self.client.force_authenticate(self.leader.identity_user)
        self.assertEqual(self.patch(self.staff, ads_code='TIENHOC').status_code, 200)
        self.assertIn(self.patch(self.other, ads_code='TIENHOC').status_code, [403, 404])
        self.client.force_authenticate(self.staff.identity_user)
        self.assertIn(self.patch(self.staff, ads_code='HACK').status_code, [400, 403])
        self.staff.refresh_from_db(); self.assertEqual(self.staff.ads_code, 'TIENHOC')

    def test_crm_context_carries_the_code(self):
        self.staff.ads_code = 'BHANH'; self.staff.save(update_fields=['ads_code'])
        CRMAccessGrant.objects.create(employee=self.leader, role='leader')
        self.client.force_authenticate(self.leader.identity_user)
        r = self.client.get('/api/v1/integrations/crm/context/')
        self.assertEqual(r.status_code, 200)
        mine = [e for e in r.data['performance_employees'] + r.data['employees'] if e['uuid'] == str(self.staff.pk)]
        self.assertTrue(mine)
        self.assertTrue(all(e['ads_code'] == 'BHANH' for e in mine))
