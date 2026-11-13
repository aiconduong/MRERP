from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase
from django.utils import timezone
from rest_framework.exceptions import AuthenticationFailed
from .test_campaigns import CampaignTests
from .models import CampaignAccount, CampaignCoverage, CampaignDay, EmployeeCampaignCoverage, CampaignConnection


class TraceStatusTests(TestCase):
    setUp = CampaignTests.setUp
    job = CampaignTests.job

    def set_source(self, spend='0', publish=True):
        job = self.job(status='complete', fetched_at=timezone.now())
        CampaignDay.objects.create(reset=job, campaign_id='1', name='LINHTX Book', date=self.day,
            spend=spend, employee_uuid=self.second, team_uuid=self.team)
        if publish:
            CampaignCoverage.objects.update_or_create(account=self.account, date=self.day, defaults={'reset':job})
        return job

    def trace(self, **extra):
        return self.client.get('/api/v1/crm/cpqc/trace/', {'team':self.team, 'employee':self.second, 'date':str(self.day), **extra})

    def test_zero_published_source_counts_without_positive_campaign(self):
        job = self.set_source()
        response = self.trace()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['rows'], [])
        self.assertEqual(response.data['source_status'], {'scope':'known_employee_accounts', 'expected':1,
            'published':1, 'last_fetched_at':job.fetched_at.isoformat()})

    def test_unpublished_attempt_not_counted_or_used_as_last_fetch(self):
        old = self.set_source()
        self.set_source(publish=False)
        self.assertEqual(self.trace().data['source_status']['last_fetched_at'], old.fetched_at.isoformat())
        CampaignCoverage.objects.all().delete()
        self.assertEqual(self.trace().data['source_status']['published'], 0)
        self.assertIsNone(self.trace().data['source_status']['last_fetched_at'])

    def test_overlay_uses_correct_employee_and_zero_result(self):
        old = self.set_source('5')
        new = self.set_source(publish=False)
        EmployeeCampaignCoverage.objects.create(account=self.account, date=self.day, employee_uuid=self.me, reset=new)
        self.assertEqual(self.trace().data['source_status']['last_fetched_at'], old.fetched_at.isoformat())
        EmployeeCampaignCoverage.objects.create(account=self.account, date=self.day, employee_uuid=self.second, reset=new)
        self.assertEqual(self.trace().data['source_status']['last_fetched_at'], new.fetched_at.isoformat())

    def test_day_account_and_team_scope(self):
        self.set_source()
        self.assertEqual(self.trace(date=str(self.day+timedelta(days=1))).data['source_status']['published'],0)
        other = CampaignConnection.objects.create(team_uuid=self.other_team)
        account = CampaignAccount.objects.create(connection=other,account_id='act_456')
        self.assertEqual(self.trace(account=str(account.pk)).status_code,403)
        self.assertEqual(self.trace(team=self.other_team).status_code,403)
        self.assertEqual(self.trace(employee=str(uuid4())).status_code,403)
        self.assertEqual(self.trace(account=str(self.account.pk)).data['source_status']['expected'],1)
        self.assertEqual(self.trace(page='2').data['source_status'],self.trace().data['source_status'])

    def test_capability_reason_and_read_only_roles(self):
        self.set_source()
        for role in ['ceo','leader']:
            self.ctx.update(role=role,team_read_access=True,write_teams=self.ctx['teams'])
            self.assertTrue(self.trace().data['can_refresh'])
        self.ctx['write_teams']=[]
        self.assertFalse(self.trace().data['can_refresh'])
        self.assertIn('quyền xem',self.trace().data['refresh_unavailable_reason'])
        for role in ['viewer','ads','accountant']:
            self.ctx['role']=role
            self.assertFalse(self.trace().data['can_refresh'])
            self.assertEqual(self.client.post('/api/v1/crm/cpqc/refresh/',{'team':self.team,'employee':self.second,'date':str(self.day)},format='json').status_code,403)
        self.ctx['role']='ceo';self.ctx['write_teams']=self.ctx['teams']
        self.assertFalse(self.trace(date='2020-01-01').data['can_refresh'])

    def test_invalid_identity_denied_before_provenance(self):
        with patch('crm_domain.identity.fetch_context',side_effect=AuthenticationFailed('inactive')):
            response=self.trace()
        self.assertIn(response.status_code,[401,403])
        self.assertNotIn('source_status',response.data)
