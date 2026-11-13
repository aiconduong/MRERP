from django.core.management import call_command
from django.test import TestCase, override_settings
from .models import Employee, CRMAccessGrant, Team, TeamLeadership
from .crm_bridge import crm_context
from rest_framework.exceptions import PermissionDenied


@override_settings(CRM_TEAM_READ_ACCESS=True)
class CRMTeamReadTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Scope-test-only123!', verbosity=0)

    def setUp(self):
        self.staff = Employee.objects.select_related('identity_user').get(identity_user__username='staff.demo')

    def test_no_grant_has_read_access_not_write_role(self):
        CRMAccessGrant.objects.filter(employee=self.staff).delete()
        ctx = crm_context(self.staff.identity_user)
        self.assertEqual(ctx['role'], 'viewer')
        self.assertEqual(ctx['write_teams'], [])
        self.assertEqual({t['uuid'] for t in ctx['teams']}, {str(self.staff.team_id)})
        self.assertTrue(ctx['can_read_contacts'])

    def test_mkt_gross_requires_superuser_not_ceo_rank_or_staff(self):
        ceo=Employee.objects.select_related('identity_user').get(identity_user__username='ceo.demo')
        user=ceo.identity_user
        user.is_superuser=False;user.is_staff=True;user.save()
        self.assertFalse(crm_context(user)['mkt_sales_gross'])
        user.is_superuser=True;user.save()
        self.assertTrue(crm_context(user)['mkt_sales_gross'])
        user.is_superuser=False;user.save()
        self.assertFalse(crm_context(user)['mkt_sales_gross'])
        user.is_superuser=True;user.is_active=False;user.save()
        with self.assertRaises(PermissionDenied):crm_context(user)
        user.is_active=True;user.save();ceo.employment_status='terminated';ceo.save()
        user.refresh_from_db()
        with self.assertRaises(PermissionDenied):crm_context(user)

    def test_backoffice_uses_uuid_and_does_not_elevate_role(self):
        with override_settings(CRM_COMPANY_READ_TEAM_UUIDS=(str(self.staff.team_id),)):
            ctx = crm_context(self.staff.identity_user)
        self.assertTrue(ctx['company_scope'])
        self.assertGreater(len(ctx['teams']), 1)
        self.assertNotEqual(ctx['role'], 'ceo')

    def test_no_team_has_no_data(self):
        self.staff.team = None
        self.staff.save()
        ctx = crm_context(self.staff.identity_user)
        self.assertEqual(ctx['teams'], [])
        self.assertEqual(ctx['employees'], [])
        self.assertIsNone(ctx['default_team_uuid'])

    def test_default_own_team_even_with_several_readable_teams(self):
        other = Team.objects.exclude(pk=self.staff.team_id).first()
        self.staff.rank = 'leader'
        self.staff.save(update_fields=['rank'])
        TeamLeadership.objects.get_or_create(leader=self.staff, team=other)
        self.assertEqual(crm_context(self.staff.identity_user)['default_team_uuid'], str(self.staff.team_id))

    def test_ceo_default_edu_is_navigation_only(self):
        edu, _ = Team.objects.get_or_create(code='EDU', defaults={'name':'EDU'})
        ceo = Employee.objects.get(identity_user__username='ceo.demo')
        ctx = crm_context(ceo.identity_user)
        self.assertEqual(ctx['default_team_uuid'], str(edu.pk))
        self.assertGreater(len(ctx['teams']), 1)
        edu.is_active = False
        edu.save()
        self.assertIsNone(crm_context(ceo.identity_user)['default_team_uuid'])

    def test_backoffice_default_edu_does_not_grant_access(self):
        backoffice, _ = Team.objects.get_or_create(code='BACKOFFICE', defaults={'name':'BackOffice'})
        edu, _ = Team.objects.get_or_create(code='EDU', defaults={'name':'EDU'})
        self.staff.team = backoffice
        self.staff.save(update_fields=['team'])
        ctx = crm_context(self.staff.identity_user)
        self.assertIsNone(ctx['default_team_uuid'])
        self.assertNotIn(str(edu.pk), [t['uuid'] for t in ctx['teams']])
        with override_settings(CRM_COMPANY_READ_TEAM_UUIDS=(str(backoffice.pk),)):
            ctx = crm_context(self.staff.identity_user)
        self.assertEqual(ctx['default_team_uuid'], str(edu.pk))
        self.assertEqual(ctx['write_teams'], [])

    def test_staff_with_old_leadership_link_cannot_read_another_team(self):
        other = Team.objects.filter(is_active=True).exclude(pk=self.staff.team_id).first()
        TeamLeadership.objects.create(leader=self.staff, team=other)
        ctx = crm_context(self.staff.identity_user)
        self.assertEqual({t['uuid'] for t in ctx['teams']}, {str(self.staff.team_id)})

    def test_ceo_reads_all_active_teams(self):
        ceo = Employee.objects.get(identity_user__username='ceo.demo')
        ctx = crm_context(ceo.identity_user)
        self.assertEqual({t['uuid'] for t in ctx['teams']},
                         {str(t) for t in Team.objects.filter(is_active=True).values_list('pk', flat=True)})

    def test_team_change_applies_on_next_context(self):
        previous = self.staff.team_id
        self.staff.team = Team.objects.filter(is_active=True).exclude(pk=previous).first()
        self.staff.save(update_fields=['team'])
        ctx = crm_context(self.staff.identity_user)
        self.assertEqual({t['uuid'] for t in ctx['teams']}, {str(self.staff.team_id)})
        self.assertNotIn(str(previous), {t['uuid'] for t in ctx['teams']})

    def test_backoffice_leader_read_all_write_only_managed(self):
        CRMAccessGrant.objects.update_or_create(employee=self.staff, defaults={'role': 'leader'})
        managed = Team.objects.filter(is_active=True).exclude(pk=self.staff.team_id).first()
        TeamLeadership.objects.get_or_create(leader=self.staff, team=managed)
        with override_settings(CRM_COMPANY_READ_TEAM_UUIDS=(str(self.staff.team_id),)):
            ctx = crm_context(self.staff.identity_user)
        self.assertEqual(ctx['role'], 'leader')
        self.assertGreater(len(ctx['teams']), len(ctx['write_teams']))
        self.assertEqual({t['uuid'] for t in ctx['write_teams']}, {str(managed.pk)})

    def test_accountant_without_backoffice_is_team_scoped(self):
        CRMAccessGrant.objects.update_or_create(employee=self.staff, defaults={'role': 'accountant'})
        ctx = crm_context(self.staff.identity_user)
        self.assertFalse(ctx['company_scope'])
        self.assertEqual({t['uuid'] for t in ctx['teams']}, {str(self.staff.team_id)})
        self.assertEqual(ctx['write_teams'], ctx['teams'])

    def test_revoked_grant_removes_write_access_on_next_request(self):
        CRMAccessGrant.objects.update_or_create(employee=self.staff, defaults={'role': 'accountant'})
        self.assertTrue(crm_context(self.staff.identity_user)['write_teams'])
        CRMAccessGrant.objects.filter(employee=self.staff).delete()
        result = crm_context(self.staff.identity_user)
        self.assertEqual(result['role'], 'viewer')
        self.assertEqual(result['write_teams'], [])

    def test_inactive_team_removes_read_and_write_scope(self):
        CRMAccessGrant.objects.update_or_create(employee=self.staff, defaults={'role': 'accountant'})
        Team.objects.filter(pk=self.staff.team_id).update(is_active=False)
        result = crm_context(self.staff.identity_user)
        self.assertEqual(result['teams'], [])
        self.assertEqual(result['write_teams'], [])

    def test_locked_account_and_terminated_employment_cannot_use_company_read(self):
        with override_settings(CRM_COMPANY_READ_TEAM_UUIDS=(str(self.staff.team_id),)):
            self.assertTrue(crm_context(self.staff.identity_user)['company_scope'])
            for mode in ['locked', 'terminated']:
                with self.subTest(mode=mode):
                    self.staff.identity_user.is_active = mode != 'locked'
                    self.staff.identity_user.save(update_fields=['is_active'])
                    self.staff.employment_status = 'terminated' if mode == 'terminated' else 'official'
                    self.staff.save(update_fields=['employment_status'])
                    with self.assertRaises(PermissionDenied):
                        crm_context(self.staff.identity_user)

    def test_webcake_team_catalog_excludes_configured_backoffice_uuid_even_renamed(self):
        with override_settings(CRM_COMPANY_READ_TEAM_UUIDS=(str(self.staff.team_id),)):
            ctx=crm_context(self.staff.identity_user)
        self.assertNotIn(str(self.staff.team_id),{t['uuid'] for t in ctx['webcake_teams']})
        self.assertEqual({t['uuid'] for t in ctx['webcake_teams']}, {t['uuid'] for t in ctx['teams']}-{str(self.staff.team_id)})
