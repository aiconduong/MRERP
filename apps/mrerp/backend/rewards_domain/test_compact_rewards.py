from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from people_domain.models import Employee
from .models import StarLedgerEntry, RewardGift


class CompactRewardsTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-only-1234!')

    def setUp(self):
        self.client = APIClient()
        self.hr = get_user_model().objects.get(username='hr.demo')
        self.staff = Employee.objects.get(employee_code='STF01')

    def login(self, username):
        self.client.force_authenticate(get_user_model().objects.get(username=username))

    def test_only_hr_manages_catalog_including_existing_gifts(self):
        payload = dict(title='Quà kiểm thử', category='Sách', cost=20, stock=2, active=True)
        self.login('hr.demo')
        made = self.client.post('/api/v1/rewards/gifts/', payload, format='json')
        self.assertEqual(made.status_code, 201, made.data)
        url = f"/api/v1/rewards/gifts/{made.data['uuid']}/"
        for username in ['ceo.demo', 'leader.demo', 'staff.demo']:
            self.login(username)
            self.assertEqual(self.client.post('/api/v1/rewards/gifts/', payload, format='json').status_code, 403)
            self.assertEqual(self.client.patch(url, {'active': False, 'updated_at': made.data['updated_at']}, format='json').status_code, 403)
        self.login('hr.demo')
        self.assertEqual(self.client.patch(url, {'active': False, 'updated_at': made.data['updated_at']}, format='json').status_code, 200)
        self.login('ceo.demo')
        self.assertEqual(self.client.get('/api/v1/rewards/gifts/').data, [])

    def test_paginated_history_is_own_only_and_beyond_100(self):
        StarLedgerEntry.objects.bulk_create([StarLedgerEntry(employee=self.staff, actor=self.hr, amount=1, entry_type='grant', reason=f'Grant {i}') for i in range(110)])
        other = Employee.objects.get(employee_code='OTH01')
        StarLedgerEntry.objects.create(employee=other, actor=self.hr, amount=999, entry_type='grant', reason='Private other')
        self.login('staff.demo')
        rows = []
        for page in range(1, 6):
            response = self.client.get(f'/api/v1/rewards/stars/history/?page={page}&employee_uuid={other.pk}')
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data['count'], 110)
            rows.extend(response.data['results'])
        self.assertEqual(len({r['uuid'] for r in rows}), 110)
        self.assertNotIn('Private other', str(rows))
        self.assertNotIn('idempotency_key', rows[0])

    def test_rewards_context_without_crm_grant_and_redaction(self):
        self.login('staff.demo')
        response = self.client.get('/api/v1/integrations/crm/rewards-context/')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['purpose'], 'rewards_leaderboard')
        self.assertEqual(response.data['role'], 'rewards_reader')
        self.assertGreater(len(response.data['teams']), 1)
        self.assertEqual(set(response.data['employees'][0]), {'uuid','code','name','team_uuid','job_title','rank'})
        self.assertEqual(self.client.get('/api/v1/integrations/crm/context/').status_code, 403)
        self.assertEqual(self.client.post('/api/v1/integrations/crm/rewards-context/').status_code, 405)

    def test_missing_capability_inactive_and_terminated_are_denied(self):
        urls = ['/api/v1/rewards/stars/history/', '/api/v1/integrations/crm/rewards-context/']
        user = self.staff.identity_user
        for mode in ['no_capability', 'inactive', 'terminated']:
            with self.subTest(mode=mode):
                self.staff.employment_status = 'terminated' if mode == 'terminated' else 'official'
                self.staff.save()
                user.is_active = mode != 'inactive'; user.save()
                if mode == 'no_capability':
                    groups = list(user.groups.all()); user.groups.clear()
                self.login('staff.demo')
                for url in urls:
                    self.assertEqual(self.client.get(url).status_code, 403)
                if mode == 'no_capability': user.groups.set(groups)

    @override_settings(APP_ENV='production')
    def test_production_context_rejects_unsigned_request(self):
        self.login('staff.demo')
        self.assertEqual(self.client.get('/api/v1/integrations/crm/rewards-context/').status_code, 403)
