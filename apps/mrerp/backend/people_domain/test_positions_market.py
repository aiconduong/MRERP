from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient
from .ads_participation import filter_ads_ranking
from .job_titles import ADS_GOOGLE, ADS_SHOPEE, ADS_TIKTOK, LEGACY_ADS, OPERATIONS, PURCHASING, SALE, TEST
from .models import Employee, Team


class PositionMarketTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='QA-only-Positions-123!', verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.person = Employee.objects.get(identity_user__username='staff.demo')
        self.client.force_authenticate(Employee.objects.get(identity_user__username='hr.demo').identity_user)

    def patch(self, person, **data):
        person.refresh_from_db()
        return self.client.patch(f'/api/v1/people/employees/{person.pk}/', {**data, 'expected_version': person.version}, format='json')

    def test_new_positions_and_ads_participation(self):
        for title in [ADS_GOOGLE, ADS_TIKTOK, ADS_SHOPEE, TEST, '']:
            with self.subTest(title=title):
                self.assertEqual(self.patch(self.person, job_title=title).status_code, 200)
        self.assertEqual(self.patch(self.person, job_title='Ads Zalo').status_code, 400)
        for title in ['HCNS', SALE, OPERATIONS, PURCHASING]:  # BackOffice only
            self.assertEqual(self.patch(self.person, job_title=title).status_code, 400, title)
        office = Team.objects.create(code='BACKOFFICE', name='BackOffice')
        clerk = Employee.objects.get(identity_user__username='other.demo')
        clerk.team = office; clerk.save()
        for title in [SALE, OPERATIONS, PURCHASING, 'Kế toán', 'HCNS']:
            self.assertEqual(self.patch(clerk, job_title=title).status_code, 200, title)
        self.assertEqual(self.patch(clerk, job_title=ADS_GOOGLE).status_code, 400)
        payload = {'results': [{'employee_uuid': str(self.person.pk), 'rank': 1}]}
        for title, counted in [(ADS_TIKTOK, True), (LEGACY_ADS, True), (TEST, False)]:
            self.person.job_title = title; self.person.save(update_fields=['job_title'])
            self.assertEqual(bool(filter_ads_ranking(payload)['results']), counted, title)

    def test_leader_and_ceo_have_no_position(self):
        for username in ['leader.demo', 'ceo.demo']:
            person = Employee.objects.get(identity_user__username=username)
            with self.subTest(username=username):
                self.assertEqual(self.patch(person, job_title=ADS_GOOGLE).status_code, 400)
                self.assertEqual(self.client.get(f'/api/v1/people/employees/{person.pk}/').data['job_title_options'], [])

    def test_market_rules(self):
        for code in ['PH', 'TH', 'MY', '']:
            self.assertEqual(self.patch(self.person, market=code).status_code, 200)
        self.assertEqual(self.patch(self.person, market='VN').status_code, 400)
        ceo = Employee.objects.get(identity_user__username='ceo.demo')
        self.assertEqual(self.patch(ceo, market='PH').status_code, 400)
        office = Team.objects.create(code='BACKOFFICE', name='BackOffice')
        self.person.team = office; self.person.save()
        self.assertEqual(self.patch(self.person, market='PH').status_code, 400)
        self.assertEqual(self.client.get(f'/api/v1/people/employees/{self.person.pk}/').data['market_options'], [])

    def test_staff_cannot_change_market(self):
        self.client.force_authenticate(self.person.identity_user)
        self.assertIn(self.patch(self.person, market='PH').status_code, [403, 404])


class EditRightsTests(TestCase):
    """ADR-0084: Admin/HCNS/CEO edit everyone; Leader edits own Team members (limited fields)."""
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='QA-only-Rights-123!', verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.staff = Employee.objects.get(identity_user__username='staff.demo')  # Team ALPHA
        self.other = Employee.objects.get(identity_user__username='other.demo')  # Team BETA
        self.leader = Employee.objects.get(identity_user__username='leader.demo')  # leads ALPHA

    def patch(self, person, **data):
        person.refresh_from_db()
        return self.client.patch(f'/api/v1/people/employees/{person.pk}/', {**data, 'expected_version': person.version}, format='json')

    def test_leader_edits_own_team_limited_fields(self):
        self.client.force_authenticate(self.leader.identity_user)
        r = self.patch(self.staff, rank='captain', job_title=ADS_TIKTOK, market='TH', display_name='QA Đổi tên')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data['can_edit'])
        self.assertNotIn('national_id', r.data)
        self.assertEqual(self.patch(self.staff, national_id='012345678901').status_code, 403)
        self.assertEqual(self.patch(self.staff, rank='leader').status_code, 400)
        self.assertIn(self.patch(self.other, job_title=ADS_TIKTOK).status_code, [403, 404])
        self.assertIn(self.patch(self.leader, job_title=ADS_TIKTOK).status_code, [400, 403])
        listed = self.client.get('/api/v1/people/employees/').data['results']
        self.assertNotIn(str(self.other.pk), {e['uuid'] for e in listed})

    def test_hr_ceo_and_admin_edit_everyone(self):
        from django.contrib.auth import get_user_model
        admin = get_user_model().objects.create_superuser('qa.admin', password='QA-only-Admin-123!')
        Employee.objects.create(employee_code='QAADM', identity_user=admin, rank='ceo', employment_status='official')
        for username in ['hr.demo', 'ceo.demo', 'qa.admin']:
            user = get_user_model().objects.get(username=username)
            self.client.force_authenticate(user)
            with self.subTest(username=username):
                self.assertEqual(self.patch(self.other, rank='captain').status_code, 200)
                self.assertEqual(self.patch(self.other, rank='staff').status_code, 200)
                self.assertEqual(len(self.client.get('/api/v1/people/employees/?page_size=200').data['results']) >= 6, True)
        self.client.force_authenticate(get_user_model().objects.get(username='hr.demo'))
        self.other.employment_status = 'probation'; self.other.save(update_fields=['employment_status'])
        r = self.client.post(f'/api/v1/people/employees/{self.other.pk}/promote/', {'note': 'QA'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)

    def test_staff_cannot_edit_others(self):
        self.client.force_authenticate(self.staff.identity_user)
        self.assertIn(self.patch(self.other, rank='captain').status_code, [403, 404])
