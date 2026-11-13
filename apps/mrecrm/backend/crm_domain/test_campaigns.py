from copy import deepcopy
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
import tempfile
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient
from .tests import context
from .models import CampaignConnection, CampaignAccount, CampaignReset, CampaignDay, CampaignCoverage, CampaignRecognition, AdCost
from .campaigns import collect_campaigns, recognizable, expire
from .facebook_client import MetaError, MetaClient


class CampaignTests(TestCase):
    def setUp(self):
        self.ctx = context('leader')
        self.team = self.ctx['teams'][0]['uuid']
        self.other_team = self.ctx['teams'][1]['uuid']
        self.ctx['teams'] = self.ctx['teams'][:1]
        self.me = self.ctx['employee_uuid']
        self.second = str(uuid4())
        self.ctx['employees'].append({'uuid': self.second, 'code': 'LINHTX', 'name': 'Linh', 'team_uuid': self.team})
        self.ctx['performance_employees'] = deepcopy(self.ctx['employees'])
        self.client = APIClient()
        patcher = patch('crm_domain.identity.fetch_context', side_effect=lambda request: self.ctx)
        patcher.start(); self.addCleanup(patcher.stop)
        reader = patch('crm_domain.reader_client.MetaClient.verify_read_only', return_value={'revision':'a'*64})
        reader.start(); self.addCleanup(reader.stop)
        self.connection = CampaignConnection.objects.create(team_uuid=self.team)
        self.account = CampaignAccount.objects.create(connection=self.connection, account_id='act_123', name='Shared QA', currency='USD', timezone='Asia/Shanghai')
        self.day = timezone.now().date() - timedelta(days=3)

    def job(self, **overrides):
        return CampaignReset.objects.create(account=self.account, revision=1, actor_uuid=self.me, date_from=self.day, date_to=self.day, currency='USD', timezone=self.account.timezone, **overrides)

    def ready(self, names=None, spend='12.345678', day=None):
        job = self.job(status='ready', fetched_at=timezone.now())
        if day:
            job.date_from = job.date_to = day
        names = names or ['NV001 - VIT - Book', 'LINHTX_TEST_Book', 'UNKNOWN - private']
        job.payload = {'catalog': [{'id': str(i + 1), 'name': name, 'status': 'ACTIVE'} for i, name in enumerate(names)],
                       'spend': {f'{i + 1}:{job.date_from}': spend for i in range(len(names))}}
        job.save()
        return job

    def publish(self, job):
        return self.client.post(f'/api/v1/crm/campaigns/resets/{job.uuid}/publish/', {}, format='json')

    def report(self, **extra):
        return self.client.get('/api/v1/crm/campaigns/report/', {'team': self.team, 'from': str(self.day), 'to': str(self.day), **extra})

    def test_exact_prefix_and_no_guess(self):
        refs = self.ctx['employees']
        self.assertEqual(recognizable('  linhTX - VIT - item', refs)['uuid'], self.second)
        for name in ['LINHTX2 - VIT', 'Linh - VIT', 'item LINHTX', 'LINHTXTEST']:
            self.assertIsNone(recognizable(name, refs))
        self.assertIsNone(recognizable('LINHTX - x', refs + [refs[1]]))

    def test_progress_resumes_exact_period_revision_and_scopes(self):
        job=self.ready();self.publish(job)
        url='/api/v1/crm/campaigns/reset-progress/'
        query={'team':self.team,'from':str(self.day),'to':str(self.day)}
        result=self.client.get(url,query)
        self.assertEqual(result.status_code,200)
        self.assertEqual(result.data['accounts'][0]['job']['status'],'complete')
        self.assertIsNone(self.client.get(url,{**query,'since':timezone.now().isoformat()}).data['accounts'][0]['job'])
        self.assertEqual(self.client.get(url,{**query,'since':'invalid'}).status_code,400)
        self.assertIsNone(self.client.get(url,{**query,'to':str(self.day+timedelta(days=1))}).data['accounts'][0]['job'])
        self.connection.revision+=1;self.connection.save()
        data=self.client.get(url,query).data['accounts'][0]
        self.assertIsNone(data['job'])
        self.assertEqual(data['covered_days'],1)
        self.assertTrue(data['coverage_complete'])
        self.assertEqual(self.client.get(url,{**query,'team':self.other_team}).status_code,403)
        self.ctx['role']='accountant'
        self.assertEqual(self.client.get(url,query).status_code,403)

    def test_rate_limit_is_persisted_and_blocks_another_account(self):
        from .campaigns import record_cooldown
        job=self.job(status='failed',error_code='rate_limit')
        retry=record_cooldown(job,MetaError('rate_limit',900))
        self.assertGreaterEqual((retry-timezone.now()).total_seconds(),899)
        second=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='Other',currency='USD',timezone='Asia/Shanghai')
        with patch('crm_domain.campaigns.collect_campaigns.apply_async') as queue:
            result=self.client.post('/api/v1/crm/campaigns/resets/',{'account_uuid':str(second.pk),'from':str(self.day),'to':str(self.day)},format='json')
        self.assertEqual(result.status_code,429)
        self.assertEqual(result.data['code'],'rate_limit')
        queue.assert_not_called()

    def test_ready_payload_survives_quota_wait_but_requires_publish(self):
        job=self.ready()
        CampaignReset.objects.filter(pk=job.pk).update(created_at=timezone.now()-timedelta(minutes=30))
        expire();job.refresh_from_db()
        self.assertEqual(job.status,'ready')
        self.assertFalse(CampaignCoverage.objects.exists())
        from .campaigns import record_cooldown
        first=record_cooldown(job,MetaError('rate_limit'))
        second=record_cooldown(job,MetaError('rate_limit'))
        self.assertGreater((second-first).total_seconds(),119)
        job.refresh_from_db()
        self.assertIn('catalog',job.payload)

    def test_account_rotation_keeps_shared_source_backoff(self):
        from .campaigns import record_cooldown
        for _ in range(3):
            self.job(status='failed',error_code='rate_limit')
        self.account=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='Other',currency='USD',timezone='Asia/Shanghai')
        other=self.job(status='running')
        retry=record_cooldown(other,MetaError('rate_limit'))
        self.assertGreater((retry-timezone.now()).total_seconds(),950)

    def test_scope_before_count_total_and_unassigned(self):
        job = self.ready(); self.assertEqual(self.publish(job).status_code, 200)
        data = self.report().json()
        self.assertEqual(data['count'], 2)
        self.assertEqual(Decimal(data['totals']['USD']), Decimal('24.691356'))
        self.assertNotIn('UNKNOWN', str(data))
        self.ctx['role'] = 'ads'; self.ctx['employees'] = self.ctx['employees'][:1]
        data = self.report().json()
        self.assertEqual(data['count'], 1)
        self.assertEqual(Decimal(data['totals']['USD']), Decimal('12.345678'))
        self.assertNotIn('LINHTX', str(data))
        self.assertEqual(self.report(employee=self.second).status_code, 403)
        self.assertEqual(self.report(unassigned='1').status_code, 403)
        self.ctx['role'] = 'ceo'
        self.assertEqual(self.report(unassigned='1').json()['count'], 1)
        self.assertEqual(AdCost.objects.count(), 0)

    def test_foreign_team_and_uuid_blocked(self):
        job = self.ready()
        self.ctx['teams'] = [{'uuid': self.other_team}]
        for response in [self.report(), self.publish(job), self.client.get(f'/api/v1/crm/campaigns/resets/{job.uuid}/')]:
            self.assertEqual(response.status_code, 403)

    def test_accountant_and_revoked_actor_cannot_publish(self):
        job = self.ready()
        self.ctx['role'] = 'accountant'
        self.assertEqual(self.publish(job).status_code, 403)
        self.ctx['role'] = 'leader'
        from rest_framework.exceptions import AuthenticationFailed
        with patch('crm_domain.identity.fetch_context', side_effect=AuthenticationFailed('revoked')):
            self.assertEqual(self.publish(job).status_code, 403)
        self.assertFalse(CampaignCoverage.objects.exists())

    def test_idempotent_publish_and_overlapping_replacement(self):
        job = self.ready(); self.publish(job); self.publish(job)
        self.assertEqual(CampaignDay.objects.count(), 3)
        next_job = self.ready(spend='2'); self.publish(next_job)
        self.assertEqual(Decimal(self.report().json()['totals']['USD']), Decimal('4'))
        self.assertEqual(CampaignDay.objects.count(), 6)
        self.assertEqual(CampaignCoverage.objects.count(), 1)

    def test_token_change_prevents_publish_and_keeps_old(self):
        old = self.ready(); self.publish(old)
        new = self.ready(spend='900')
        self.connection.revision = 2; self.connection.save()
        self.assertEqual(self.publish(new).status_code, 409)
        self.assertEqual(CampaignCoverage.objects.get().reset_id, old.pk)

    def test_partial_is_not_zero_and_success_empty_is_zero(self):
        self.assertIsNone(self.report().json()['totals'])
        job = self.ready(); job.payload = {'catalog': [], 'spend': {}}; job.save()
        self.publish(job)
        data = self.report().json()
        self.assertEqual(data['count'], 0); self.assertEqual(data['totals'], {'USD': '0'})
        data = self.report(to=str(self.day + timedelta(days=1))).json()
        self.assertFalse(data['complete']); self.assertIsNone(data['totals'])

    def test_inventory_without_spend_has_zero(self):
        job = self.ready(); job.payload['spend'] = {}; job.save(); self.publish(job)
        self.assertEqual(Decimal(self.report().json()['totals']['USD']), 0)
        self.assertEqual(self.report().json()['count'], 2)

    def test_rename_does_not_transfer_history(self):
        job = self.ready(names=['NV001 - VIT']); self.publish(job)
        renamed = self.ready(names=['LINHTX - VIT']); self.publish(renamed)
        self.assertEqual(str(CampaignDay.objects.get(reset=renamed).employee_uuid), str(job.actor_uuid))
        today = timezone.now().astimezone(__import__('zoneinfo').ZoneInfo(self.account.timezone)).date()
        same_day = self.ready(names=['LINHTX - VIT'], day=today); self.publish(same_day)
        self.assertIsNone(CampaignDay.objects.get(reset=same_day).employee_uuid)
        self.assertEqual(CampaignDay.objects.get(reset=same_day).basis, 'review_required')
        self.assertEqual(CampaignRecognition.objects.get().history[-1]['employee_uuid'], self.second)

    def test_same_day_second_rename_remains_unallocated(self):
        job = self.ready(names=['NV001 - VIT']); self.publish(job)
        job = self.ready(names=['LINHTX - VIT']); self.publish(job)
        job = self.ready(names=['NV001 - VIT']); self.publish(job)
        history = CampaignRecognition.objects.get().history
        self.assertEqual(history[-1]['employee_uuid'], self.me)
        self.assertEqual(history[-2]['basis'], 'review_required')

    def test_employee_changed_team_cannot_read_old_costs(self):
        job = self.ready(); self.publish(job)
        self.ctx['role'] = 'ads'; self.ctx['teams'] = [{'uuid': self.other_team}]
        self.assertEqual(self.report().status_code, 403)

    @patch('crm_domain.campaigns.collect_campaigns.apply_async')
    def test_duplicate_reset_and_other_period(self, dispatch):
        body = {'account_uuid': str(self.account.uuid), 'from': str(self.day), 'to': str(self.day)}
        response = self.client.post('/api/v1/crm/campaigns/resets/', body, format='json')
        self.assertEqual(response.status_code, 202)
        second = self.client.post('/api/v1/crm/campaigns/resets/', body, format='json')
        self.assertEqual(second.json()['uuid'], response.json()['uuid'])
        self.assertEqual(dispatch.call_count, 1)
        second = self.client.post('/api/v1/crm/campaigns/resets/', body | {'to': str(self.day + timedelta(days=1))}, format='json')
        self.assertEqual(second.status_code, 409)
        job = CampaignReset.objects.get(); job.status = 'failed'; job.save()
        self.assertEqual(self.client.post('/api/v1/crm/campaigns/resets/', body, format='json').status_code, 429)
        self.assertEqual(dispatch.call_args.kwargs['args'], [str(job.uuid)])

    @patch('crm_domain.campaigns.collect_campaigns.apply_async', side_effect=RuntimeError('private'))
    def test_queue_failure_sanitized(self, dispatch):
        response = self.client.post('/api/v1/crm/campaigns/resets/', {'account_uuid': str(self.account.uuid), 'from': str(self.day), 'to': str(self.day)}, format='json')
        self.assertEqual(response.json()['status'], 'failed'); self.assertNotIn('private', str(response.json()))

    def test_abandoned_worker_expires(self):
        job = self.job(status='running')
        CampaignReset.objects.filter(pk=job.pk).update(created_at=timezone.now() - timedelta(minutes=11))
        expire(); job.refresh_from_db()
        self.assertEqual(job.status, 'failed'); self.assertEqual(job.error_code, 'timeout')

    @patch('crm_domain.campaigns.MetaClient')
    def test_connection_source_ceo_only_no_token(self, client):
        client.return_value.revision = 'a'*64
        client.return_value.pages.return_value = [{'id':'act_123','name':'QA','currency':'USD','timezone_name':'Asia/Shanghai'}]
        body = {'team': self.team, 'revision':1, 'account_ids':['act_123']}
        self.assertEqual(self.client.post('/api/v1/crm/campaigns/connections/',body,format='json').status_code,403)
        self.ctx['role']='ceo'
        self.assertEqual(self.client.post('/api/v1/crm/campaigns/connections/',body | {'token':'do-not-accept'},format='json').status_code,400)
        response=self.client.post('/api/v1/crm/campaigns/connections/',body,format='json')
        self.assertEqual(response.status_code,200)
        self.connection.refresh_from_db();self.assertEqual(self.connection.source_revision,'a'*64)
        self.assertNotIn('token',str(response.json()))

    @patch('crm_domain.campaigns.MetaClient')
    def test_invalid_permissions_or_account_do_not_replace(self, client):
        self.ctx['role']='ceo'
        for code in ['token','permission','network']:
            client.return_value.verify_read_only.side_effect=MetaError(code)
            self.assertEqual(self.client.post('/api/v1/crm/campaigns/connections/',{'team':self.team,'revision':1,'account_ids':['act_123']},format='json').status_code,400)
        client.return_value.verify_read_only.side_effect=None
        client.return_value.pages.return_value=[]
        self.assertEqual(self.client.post('/api/v1/crm/campaigns/connections/',{'team':self.team,'revision':1,'account_ids':['act_999']},format='json').status_code,400)
        self.connection.refresh_from_db();self.assertEqual(self.connection.revision,1)

    @patch('crm_domain.campaigns.MetaClient')
    def test_worker_complete_duplicate_validation_and_mid_page_error(self, client):
        client.return_value.get.return_value = {'id': 'act_123', 'name': 'QA', 'currency': 'USD', 'timezone_name': 'Asia/Shanghai'}
        row = {'account_id': '123', 'campaign_id': '1', 'campaign_name': 'NV001 - VIT', 'date_start': str(self.day), 'date_stop': str(self.day), 'spend': '0.125', 'account_currency': 'USD', 'website_leads': '2'}
        def pages(path, params):
            return iter([{'id': '1', 'name': 'NV001 - VIT', 'status': 'ACTIVE'}]) if path.endswith('campaigns') else iter([row, row])
        client.return_value.pages.side_effect = pages
        job = self.job(); collect_campaigns(str(job.uuid)); job.refresh_from_db()
        self.assertEqual(job.status, 'ready'); self.assertFalse(CampaignCoverage.objects.exists())
        self.publish(job); self.assertEqual(CampaignDay.objects.count(), 1)
        def broken(path, params):
            yield {'id': '1', 'name': 'NV001 - VIT', 'status': 'ACTIVE'} if path.endswith('campaigns') else row
            raise MetaError('network')
        client.return_value.pages.side_effect = broken
        job = self.job(); collect_campaigns(str(job.uuid)); job.refresh_from_db()
        self.assertEqual(job.status, 'failed'); self.assertEqual(CampaignCoverage.objects.count(), 1)
        self.assertEqual(Decimal(self.report().json()['totals']['USD']), Decimal('0.125'))

    def test_failed_publication_rolls_back_everything(self):
        job = self.ready()
        with patch('crm_domain.campaigns.CampaignCoverage.objects.update_or_create', side_effect=RuntimeError('QA transaction failure')):
            with self.assertRaises(RuntimeError):
                self.publish(job)
        self.assertEqual(CampaignDay.objects.count(), 0)
        self.assertEqual(CampaignRecognition.objects.count(), 0)
        job.refresh_from_db(); self.assertEqual(job.status, 'ready')

    def test_multiple_currencies_remain_separate(self):
        job = self.ready(spend='0.25'); self.publish(job)
        self.account = CampaignAccount.objects.create(connection=self.connection, account_id='act_456', name='VND QA', currency='VND', timezone='Asia/Ho_Chi_Minh')
        job = self.ready(spend='1000.125'); job.currency = 'VND'; job.save(); self.publish(job)
        self.assertEqual({k: Decimal(v) for k, v in self.report().json()['totals'].items()}, {'USD': Decimal('.5'), 'VND': Decimal('2000.25')})

    def test_period_limits_and_bad_json(self):
        for body in [[], {'account_uuid': 'bad'}, {'account_uuid': str(self.account.pk), 'from': str(self.day), 'to': str(self.day + timedelta(days=32))}]:
            self.assertEqual(self.client.post('/api/v1/crm/campaigns/resets/', body, format='json').status_code, 400)

    @patch('crm_domain.campaigns.MetaClient')
    def test_worker_duplicate_conflict_and_currency_fail_closed(self, client):
        client.return_value.get.return_value = {'id': 'act_123', 'name': 'QA', 'currency': 'USD', 'timezone_name': 'Asia/Shanghai'}
        row = {'account_id': '123', 'campaign_id': '1', 'campaign_name': 'NV001', 'date_start': str(self.day), 'date_stop': str(self.day), 'spend': '1', 'account_currency': 'USD', 'website_leads': '2'}
        for wrong in [row | {'website_leads': '3'}, row | {'website_leads': 'NaN'}, row | {'spend': '2'}, row | {'account_currency': 'VND'}, row | {'spend': 'NaN'}, row | {'date_stop': str(self.day + timedelta(days=1))}]:
            client.return_value.pages.side_effect = lambda path, params: [] if path.endswith('campaigns') else [row, wrong]
            job = self.job(); collect_campaigns(str(job.pk)); job.refresh_from_db()
            self.assertEqual(job.status, 'failed'); self.assertFalse(CampaignCoverage.objects.exists())

    def test_source_revision_change_blocks_publication(self):
        job=self.ready()
        with patch('crm_domain.reader_client.MetaClient.verify_read_only',side_effect=MetaError('revision')):
            self.assertEqual(self.publish(job).status_code,409)
        self.assertFalse(CampaignCoverage.objects.exists())


class CampaignConcurrencyTests(TransactionTestCase):
    def test_two_simultaneous_resets_dispatch_once(self):
        from django.db import connection, connections
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        if connection.vendor != 'postgresql':
            self.skipTest('Requires PostgreSQL row locking')
        ctx = context('leader')
        connection_row = CampaignConnection.objects.create(team_uuid=ctx['teams'][0]['uuid'])
        account = CampaignAccount.objects.create(connection=connection_row, account_id='act_123', name='QA', currency='USD', timezone='Asia/Shanghai')
        barrier = Barrier(2)
        day = str(timezone.now().date() - timedelta(days=1))
        def send(_):
            connections.close_all()
            try:
                barrier.wait(timeout=10)
                response = APIClient().post('/api/v1/crm/campaigns/resets/', {'account_uuid': str(account.pk), 'from': day, 'to': day}, format='json')
                return response.status_code, response.json()['uuid']
            finally:
                connections.close_all()
        with patch('crm_domain.identity.fetch_context', return_value=ctx), patch('crm_domain.campaigns.collect_campaigns.apply_async') as dispatch:
            with ThreadPoolExecutor(max_workers=2) as pool:
                values = list(pool.map(send, range(2)))
            self.assertEqual(values[0], values[1]); self.assertEqual(values[0][0], 202)
            self.assertEqual(dispatch.call_count, 1)
