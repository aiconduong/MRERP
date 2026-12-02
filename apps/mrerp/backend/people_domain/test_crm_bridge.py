from django.core.management import call_command
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from people_domain.models import Employee, CRMAccessGrant, AuditEvent


class CRMBridgeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='qa-crm-only-password', verbosity=0)

    def setUp(self):
        self.ceo = Employee.objects.get(identity_user__username='ceo.demo')
        self.staff = Employee.objects.get(identity_user__username='staff.demo')
        self.leader = Employee.objects.get(identity_user__username='leader.demo')
        self.client = APIClient()

    def login(self, e):
        self.client.force_authenticate(e.identity_user)

    def test_requires_explicit_grant_and_redacts_hr_fields(self):
        self.login(self.staff)
        self.assertEqual(self.client.get('/api/v1/integrations/crm/context/').status_code, 403)
        CRMAccessGrant.objects.create(employee=self.staff, role='ads')
        r = self.client.get('/api/v1/integrations/crm/context/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.data['employees']), 1)
        self.assertNotIn('national_id', str(r.data))
        self.assertNotIn('address', str(r.data))
        self.assertIn('performance_employees', r.data)
        self.assertTrue(all(e['team_uuid'] == str(self.staff.team_id) for e in r.data['performance_employees']))
        self.assertTrue(all(set(e) == {'uuid', 'code', 'ads_code', 'name', 'team_uuid', 'job_title', 'market', 'rank', 'joined_on'} for e in r.data['performance_employees']))

    def test_ceo_grants_without_changing_erp_groups_and_stale_conflicts(self):
        self.login(self.ceo)
        old = set(self.staff.identity_user.groups.values_list('name', flat=True))
        body = {'employee_uuid': str(self.staff.pk), 'role': 'ads', 'version': 0}
        self.assertEqual(self.client.post('/api/v1/people/access/crm/', body).status_code, 200)
        self.assertEqual(self.client.post('/api/v1/people/access/crm/', body).status_code, 409)
        self.assertEqual(old, set(self.staff.identity_user.groups.values_list('name', flat=True)))
        self.assertTrue(AuditEvent.objects.filter(action='people.crm_access.changed').exists())

    def test_non_ceo_cannot_grant(self):
        self.login(self.leader)
        self.assertEqual(self.client.get('/api/v1/people/access/crm/').status_code, 403)
        self.assertEqual(self.client.post('/api/v1/people/access/crm/', {'employee_uuid': str(self.staff.pk), 'role': 'ads', 'version': 0}).status_code, 403)

    def test_webcake_eligibility_tracks_locked_target(self):
        CRMAccessGrant.objects.update_or_create(employee=self.ceo, defaults={'role':'ceo'})
        self.login(self.ceo)
        self.staff.identity_user.is_active=False
        self.staff.identity_user.save()
        r=self.client.get('/api/v1/integrations/crm/context/')
        self.assertEqual(r.status_code,200)
        e=next(e for e in r.data['employees'] if e['uuid']==str(self.staff.pk))
        self.assertFalse(e['webcake_eligible'])

    def test_locked_and_terminated_context_denied(self):
        CRMAccessGrant.objects.create(employee=self.staff, role='ads')
        self.staff.identity_user.is_active = False;self.staff.identity_user.save()
        self.login(self.staff)
        self.assertEqual(self.client.get('/api/v1/integrations/crm/context/').status_code, 403)
        self.staff.identity_user.is_active = True;self.staff.identity_user.save()
        self.staff.employment_status = 'terminated';self.staff.save()
        self.login(self.staff)
        self.assertEqual(self.client.get('/api/v1/integrations/crm/context/').status_code, 403)

    @override_settings(APP_ENV='production')
    def test_bridge_unavailable_in_production(self):
        self.login(self.ceo)
        self.assertEqual(self.client.get('/api/v1/integrations/crm/context/').status_code, 403)

    def test_post_context_enforces_csrf_for_real_session(self):
        CRMAccessGrant.objects.create(employee=self.staff, role='ads')
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.staff.identity_user)
        self.assertEqual(client.get('/api/v1/integrations/crm/context/').status_code, 200)
        self.assertEqual(client.post('/api/v1/integrations/crm/context/', {}).status_code, 403)

    def test_revoke_and_team_scope_take_effect_on_next_request(self):
        grant = CRMAccessGrant.objects.create(employee=self.leader, role='leader')
        self.login(self.leader)
        r = self.client.get('/api/v1/integrations/crm/context/')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data['teams'])
        grant.role = '';grant.save()
        self.assertEqual(self.client.get('/api/v1/integrations/crm/context/').status_code, 403)


class FormerEmployeeContextTests(TestCase):
    """Plan approved 20/11/2026: people who left keep their past costs; CRM gets them for attribution only."""
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='qa-crm-only-password', verbosity=0)

    def test_leader_sees_former_people_of_own_team_only_with_leave_day(self):
        from datetime import datetime, timezone as dt_timezone
        from people_domain.models import EmploymentTransition
        leader = Employee.objects.get(identity_user__username='leader.demo')
        staff = Employee.objects.get(identity_user__username='staff.demo')
        CRMAccessGrant.objects.create(employee=leader, role='leader')
        staff.employment_status = 'terminated'; staff.save()
        EmploymentTransition.objects.create(employee=staff, from_status='official', to_status='terminated', note='qa',
                                            actor=leader.identity_user, effective_at=datetime(2026, 11, 14, 3, tzinfo=dt_timezone.utc))
        outsider = Employee.objects.exclude(team_id=staff.team_id).exclude(team_id=None).first()
        if outsider:
            outsider.employment_status = 'terminated'; outsider.save()
        client = APIClient(); client.force_authenticate(leader.identity_user)
        r = client.get('/api/v1/integrations/crm/context/')
        self.assertEqual(r.status_code, 200, r.data)
        former = {e['uuid']: e for e in r.data['former_employees']}
        teams = {t['uuid'] for t in r.data['teams']}
        self.assertTrue(all(e['team_uuid'] in teams for e in former.values()))
        self.assertIn(str(staff.team_id), teams)
        self.assertEqual(former[str(staff.pk)]['left_on'], '2026-11-14')
        self.assertEqual(former[str(staff.pk)]['status'], 'terminated')
        self.assertNotIn(str(staff.pk), {e['uuid'] for e in r.data['employees']})
        self.assertNotIn(str(staff.pk), {e['uuid'] for e in r.data['performance_employees']})
        if outsider:
            self.assertNotIn(str(outsider.pk), former)
        self.assertTrue(all(set(e) == {'uuid', 'code', 'ads_code', 'name', 'job_title', 'team_uuid', 'status', 'left_on'} for e in former.values()))
        self.assertNotIn('national_id', str(r.data['former_employees']))
