from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.exceptions import AuthenticationFailed

from .test_campaigns import CampaignTests
from .campaign_collection import advance_collection, dispatch_collections
from .campaigns import collect_campaigns
from .facebook_client import MetaError
from .models import CampaignCollection, CampaignCollectionItem, CampaignReset, CampaignDay, CampaignCoverage, CampaignConnection, CampaignAccount


class CollectionTests(TestCase):
    setUp = CampaignTests.setUp
    job = CampaignTests.job
    ready = CampaignTests.ready
    publish = CampaignTests.publish
    report = CampaignTests.report

    def start(self, **extra):
        with patch('crm_domain.campaign_collection.advance_collection.apply_async'):
            return self.client.post('/api/v1/crm/campaigns/collections/',{'team':self.team,'from':str(self.day),'to':str(self.day),**extra},format='json')

    def action(self,batch,action):
        with patch('crm_domain.campaign_collection.advance_collection.apply_async'):
            return self.client.post(f'/api/v1/crm/campaigns/collections/{batch.pk}/action/',{'action':action},format='json')

    def tick(self,batch):
        CampaignCollection.objects.filter(pk=batch.pk).update(retry_at=None)
        advance_collection(str(batch.pk));batch.refresh_from_db()

    def fake(self,client,rows=None):
        row={'account_id':'123','campaign_id':'1','campaign_name':'NV001 - VIT','date_start':str(self.day),'date_stop':str(self.day),'spend':'0.123456','account_currency':'USD','website_leads':'2'}
        client.return_value.get.return_value={'id':'act_123','name':'QA','currency':'USD','timezone_name':'Asia/Shanghai'}
        client.return_value.pages.return_value=iter(rows if rows is not None else [row,row])
        return row

    @patch('crm_domain.campaign_collection.dispatch')
    @patch('crm_domain.campaigns.MetaClient')
    def test_success_continues_after_lease_release_without_fixed_wait(self, client, dispatch):
        self.fake(client)
        self.start(); batch = CampaignCollection.objects.get()
        dispatch.reset_mock()
        def check_released(uuid):
            current = CampaignCollection.objects.get(pk=uuid)
            self.assertIsNone(current.lease_id)
            self.assertIsNone(current.lease_until)
            self.assertIsNone(current.retry_at)
        dispatch.side_effect = check_released
        with self.captureOnCommitCallbacks(execute=True):
            advance_collection(str(batch.pk))
        dispatch.assert_called_once_with(str(batch.pk))

    @patch('crm_domain.campaign_collection.dispatch')
    @patch('crm_domain.campaigns.MetaClient')
    def test_cooldown_does_not_chain_or_bypass_retry(self, client, dispatch):
        self.start(); batch = CampaignCollection.objects.get()
        dispatch.reset_mock()
        client.return_value.get.side_effect = MetaError('rate_limit', 900)
        with self.captureOnCommitCallbacks(execute=True):
            advance_collection(str(batch.pk))
            advance_collection(str(batch.pk))
        dispatch.assert_not_called()
        self.assertEqual(client.return_value.get.call_count, 1)
        batch.refresh_from_db()
        self.assertGreater(batch.retry_at, timezone.now() + timedelta(seconds=895))

    @patch('crm_domain.campaign_collection.advance_collection.apply_async')
    @patch('crm_domain.campaigns.MetaClient')
    def test_chain_queue_failure_keeps_checkpoint_and_beat_recovers(self, client, enqueue):
        self.fake(client)
        self.start(); batch = CampaignCollection.objects.get()
        enqueue.side_effect = RuntimeError('queue unavailable')
        with self.captureOnCommitCallbacks(execute=True):
            advance_collection(str(batch.pk))
        batch.refresh_from_db()
        self.assertEqual(batch.status, 'collecting')
        self.assertEqual(batch.error_code, 'queue')
        self.assertEqual(batch.items.get().job.status, 'ready')
        self.assertIsNone(batch.lease_until)
        enqueue.side_effect = None; enqueue.reset_mock()
        dispatch_collections()
        enqueue.assert_called_once()

    @patch('crm_domain.campaign_collection.dispatch')
    @patch('crm_domain.campaigns.MetaClient')
    def test_pause_between_success_and_continuation_stops_next_fetch(self, client, dispatch):
        self.fake(client)
        self.start(); batch = CampaignCollection.objects.get()
        with self.captureOnCommitCallbacks(execute=False) as callbacks:
            advance_collection(str(batch.pk))
        CampaignCollection.objects.filter(pk=batch.pk).update(status='paused')
        dispatch.side_effect = advance_collection
        for callback in callbacks:
            callback()
        self.assertEqual(client.return_value.get.call_count, 1)
        batch.refresh_from_db()
        self.assertEqual(batch.status, 'paused')
        self.assertIsNone(batch.lease_until)

    def test_open_collection_visible_for_month_filter_but_only_to_owner(self):
        self.start(); batch=CampaignCollection.objects.get()
        query={'team':self.team,'from':str(self.day.replace(day=1)),'to':str(self.day.replace(day=28))}
        url='/api/v1/crm/campaigns/collections/'
        response=self.client.get(url,query)
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.data['collection']['uuid'],str(batch.pk))
        self.assertEqual(response.data['collection']['from'],str(self.day))
        self.assertNotIn('actor_uuid',response.data['collection'])
        batch.actor_uuid=uuid4();batch.save()
        managed = self.client.get(url,query).data
        self.assertEqual(managed['collection']['uuid'], str(batch.pk))
        self.assertFalse(managed['busy_elsewhere'])
        self.assertFalse(managed['collection']['can_publish'])
        self.assertEqual(self.action(batch, 'pause').status_code, 200)
        self.assertEqual(self.action(batch, 'resume').status_code, 200)
        self.assertEqual(self.action(batch, 'publish').status_code, 403)
        self.assertEqual(self.action(batch, 'cancel').status_code, 403)
        self.ctx['role'] = 'ads'
        self.assertIsNone(self.client.get(url,query).data['collection'])
        self.assertEqual(self.client.get(url,query).data, {'collection': None, 'busy_elsewhere': True})
        self.assertEqual(self.action(batch, 'pause').status_code, 403)
        self.ctx['role'] = 'leader'
        batch.actor_uuid=self.ctx['employee_uuid'];batch.status='complete';batch.save()
        self.assertIsNone(self.client.get(url,query).data['collection'])
        self.assertEqual(self.client.get(url,{'team':self.team,'from':str(self.day),'to':str(self.day)}).data['collection']['uuid'],str(batch.pk))

    @patch('crm_domain.campaign_collection.collect_campaigns')
    def test_failed_account_rotates_behind_untouched_and_ready_is_preserved(self, collect):
        self.start();batch=CampaignCollection.objects.get()
        first=batch.items.get()
        failed=self.job(status='failed',error_code='rate_limit')
        first.job=failed;first.save()
        other=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='other',currency='USD',timezone='Asia/Shanghai')
        second=CampaignCollectionItem.objects.create(collection=batch,account=other,date_to=self.day)
        self.tick(batch)
        second.refresh_from_db();first.refresh_from_db()
        self.assertIsNotNone(second.job_id)
        self.assertEqual(first.job_id,failed.pk)
        collect.assert_called_once_with(str(second.job_id))

    @patch('crm_domain.campaign_collection.collect_campaigns')
    def test_rotation_never_bypasses_source_cooldown(self, collect):
        self.start();batch=CampaignCollection.objects.get()
        failed=self.job(status='failed',error_code='rate_limit',retry_at=timezone.now()+timedelta(minutes=5))
        batch.items.update(job=failed)
        other=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='other',currency='USD',timezone='Asia/Shanghai')
        CampaignCollectionItem.objects.create(collection=batch,account=other,date_to=self.day)
        self.tick(batch)
        collect.assert_not_called()
        self.assertEqual(batch.error_code,'rate_limit')

    @patch('crm_domain.campaign_collection.collect_campaigns')
    def test_untouched_accounts_cannot_hide_fatal_failure(self, collect):
        self.start();batch=CampaignCollection.objects.get()
        failed=self.job(status='failed',error_code='token')
        batch.items.update(job=failed)
        other=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='other',currency='USD',timezone='Asia/Shanghai')
        CampaignCollectionItem.objects.create(collection=batch,account=other,date_to=self.day)
        self.tick(batch)
        collect.assert_not_called()
        self.assertEqual(batch.status,'blocked')
        self.assertEqual(batch.error_code,'token')

    @patch('crm_domain.campaign_collection.collect_campaigns')
    def test_exhausted_transient_does_not_stop_remaining_accounts(self, collect):
        self.start();batch=CampaignCollection.objects.get()
        failed=self.job(status='failed',error_code='network')
        batch.items.update(job=failed,attempts=3)
        other=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='other',currency='USD',timezone='Asia/Shanghai')
        second=CampaignCollectionItem.objects.create(collection=batch,account=other,date_to=self.day)
        self.tick(batch)
        second.refresh_from_db()
        self.assertIsNotNone(second.job_id)
        collect.assert_called_once_with(str(second.job_id))
        self.assertFalse(CampaignCoverage.objects.exists())

    @patch('crm_domain.campaigns.MetaClient')
    def test_insights_only_duplicate_rows_exact_amount_no_catalog(self,client):
        self.fake(client)
        job=self.job(insights_only=True)
        collect_campaigns(str(job.pk));job.refresh_from_db()
        self.assertEqual(job.status,'ready')
        self.assertEqual(client.return_value.pages.call_count,1)
        self.assertEqual(client.return_value.pages.call_args.args[0],'act_123/insights')
        self.publish(job)
        self.assertEqual(CampaignDay.objects.count(),1)
        self.assertEqual(str(CampaignDay.objects.get().spend),'0.123456')
        self.assertEqual(CampaignDay.objects.get().source_status,'INSIGHTS')
        self.assertIsNone(CampaignDay.objects.get().website_leads)
        job.refresh_from_db()
        self.assertEqual(job.lead_query, {})
        self.assertNotIn('actions', client.return_value.pages.call_args.args[1]['fields'])

    @patch('crm_domain.campaigns.MetaClient')
    def test_backend_collects_then_authenticated_atomic_publish(self,client):
        self.fake(client)
        self.assertEqual(self.start().status_code,202)
        batch=CampaignCollection.objects.get()
        self.tick(batch)
        self.assertFalse(CampaignCoverage.objects.exists())
        self.tick(batch);self.assertEqual(batch.status,'ready')
        self.assertEqual(self.action(batch,'publish').status_code,200)
        self.assertEqual(self.action(batch,'publish').status_code,200)
        self.assertEqual(CampaignDay.objects.count(),1)
        self.assertEqual(CampaignCoverage.objects.count(),1)

    def test_publication_checks_shared_source_twice_and_rolls_back_on_last_failure(self):
        self.start();batch=CampaignCollection.objects.get()
        job=self.ready()
        batch.items.update(job=job);batch.status='ready';batch.save()
        with patch('crm_domain.campaign_collection.MetaClient') as shared, patch('crm_domain.campaigns.MetaClient') as per_account:
            shared.return_value.verify_read_only.side_effect=[{'revision':'a'*64},MetaError('revision')]
            self.assertEqual(self.action(batch,'publish').status_code,400)
            self.assertFalse(CampaignCoverage.objects.exists())
            job.refresh_from_db();self.assertEqual(job.status,'ready')
            per_account.assert_not_called()
            shared.return_value.verify_read_only.side_effect=None
            shared.reset_mock()
            self.assertEqual(self.action(batch,'publish').status_code,200)
            self.assertEqual(shared.return_value.verify_read_only.call_count,2)
            per_account.assert_not_called()

    @patch('crm_domain.campaigns.MetaClient')
    def test_empty_is_zero_coverage_only_after_complete(self,client):
        self.fake(client,[]);self.start();batch=CampaignCollection.objects.get()
        self.tick(batch);self.tick(batch)
        self.assertFalse(CampaignDay.objects.exists());self.assertFalse(CampaignCoverage.objects.exists())
        self.action(batch,'publish')
        self.assertEqual(CampaignCoverage.objects.count(),1)
        self.assertEqual(self.report().data['totals']['USD'],'0')

    @patch('crm_domain.campaigns.MetaClient')
    def test_mid_page_failure_never_publishes_partial_and_retry_only_failed_account(self,client):
        row=self.fake(client)
        def broken(*args):
            yield row
            raise MetaError('network')
        client.return_value.pages.side_effect=broken
        self.start();batch=CampaignCollection.objects.get();self.tick(batch)
        self.assertFalse(CampaignCoverage.objects.exists())
        self.assertEqual(batch.status,'collecting')
        client.return_value.pages.side_effect=None;client.return_value.pages.return_value=iter([row])
        self.tick(batch);self.tick(batch)
        self.assertEqual(batch.status,'ready');self.action(batch,'publish')
        self.assertEqual(CampaignDay.objects.count(),1)

    @patch('crm_domain.campaigns.MetaClient')
    def test_token_blocks_and_requires_explicit_resume(self,client):
        client.return_value.get.side_effect=MetaError('token')
        self.start();batch=CampaignCollection.objects.get();self.tick(batch)
        self.assertEqual(batch.status,'blocked')
        self.tick(batch);self.assertEqual(client.return_value.get.call_count,1)
        self.action(batch,'resume');self.tick(batch)
        self.assertEqual(client.return_value.get.call_count,2)

    @patch('crm_domain.campaigns.MetaClient')
    def test_quota_cooldown_persisted_and_not_counted_as_transient_failure(self,client):
        client.return_value.get.side_effect=MetaError('rate_limit',900)
        self.start();batch=CampaignCollection.objects.get();self.tick(batch)
        self.assertEqual(batch.status,'collecting');self.assertGreater(batch.retry_at,timezone.now()+timedelta(seconds=895))
        self.assertEqual(batch.items.get().attempts,0)
        advance_collection(str(batch.pk));self.assertEqual(client.return_value.get.call_count,1)

    @patch('crm_domain.campaigns.MetaClient')
    def test_three_transient_failures_stop(self,client):
        client.return_value.get.side_effect=MetaError('network')
        self.start();batch=CampaignCollection.objects.get()
        for _ in range(4):self.tick(batch)
        self.assertEqual(batch.status,'blocked');self.assertEqual(client.return_value.get.call_count,3)

    @patch('crm_domain.campaigns.MetaClient')
    def test_restart_lease_and_abandoned_job_recover_without_duplicate_rows(self,client):
        self.fake(client);self.start();batch=CampaignCollection.objects.get()
        job=self.job(status='running',insights_only=True)
        CampaignReset.objects.filter(pk=job.pk).update(created_at=timezone.now()-timedelta(minutes=13))
        CampaignCollectionItem.objects.filter(collection=batch).update(job=job,attempts=1)
        CampaignCollection.objects.filter(pk=batch.pk).update(lease_id=uuid4(),lease_until=timezone.now()+timedelta(minutes=1))
        self.tick(batch);client.return_value.get.assert_not_called()
        CampaignCollection.objects.filter(pk=batch.pk).update(lease_until=timezone.now()-timedelta(seconds=1))
        self.tick(batch);self.tick(batch);self.action(batch,'publish')
        self.assertEqual(CampaignDay.objects.count(),1)

    def test_repeat_different_period_scope_and_no_secrets(self):
        first=self.start();self.assertEqual(self.start().data['uuid'],first.data['uuid'])
        self.assertEqual(self.start(to=str(self.day+timedelta(days=1))).status_code,409)
        batch=CampaignCollection.objects.get()
        self.ctx['employee_uuid']=str(uuid4())
        self.assertEqual(self.action(batch,'pause').status_code,200)
        self.assertEqual(self.action(batch,'resume').status_code,200)
        self.assertEqual(self.start().status_code,409)
        self.ctx['role']='accountant';self.assertEqual(self.start().status_code,403)
        self.ctx['role']='leader';self.assertEqual(self.start(team=self.other_team).status_code,403)
        self.assertNotIn('payload',str(first.data));self.assertNotIn('source_revision',str(first.data))
        self.assertNotIn('token',str(first.data));self.assertNotIn('cookie',str(first.data))

    def test_ceo_management_is_scoped_and_redacted(self):
        self.start(); batch=CampaignCollection.objects.get()
        self.ctx['employee_uuid']=str(uuid4());self.ctx['role']='ceo'
        response=self.action(batch,'pause')
        self.assertEqual(response.status_code,200)
        self.assertNotIn('actor_uuid', response.data)
        self.assertNotIn('payload', response.data)
        self.assertFalse(response.data['can_cancel'])
        self.ctx['teams']=[]
        self.assertEqual(self.action(batch,'resume').status_code,403)

    @patch('crm_domain.campaigns.MetaClient')
    def test_revoked_erp_grant_cannot_publish(self,client):
        self.fake(client);self.start();batch=CampaignCollection.objects.get();self.tick(batch);self.tick(batch)
        with patch('crm_domain.identity.fetch_context',side_effect=AuthenticationFailed('revoked')):
            self.assertEqual(self.action(batch,'publish').status_code,403)
        self.assertFalse(CampaignCoverage.objects.exists())

    @patch('crm_domain.campaigns.MetaClient')
    def test_revision_change_stops_collection_and_publication(self,client):
        self.fake(client);self.start();batch=CampaignCollection.objects.get()
        self.connection.revision+=1;self.connection.save()
        self.tick(batch);self.assertEqual(batch.status,'blocked');client.return_value.get.assert_not_called()
        self.assertEqual(self.action(batch,'resume').status_code,409)

    @patch('crm_domain.campaign_collection.advance_collection.apply_async',side_effect=RuntimeError('secret marker'))
    def test_queue_outage_preserves_durable_work(self,queue):
        self.start();batch=CampaignCollection.objects.get();dispatch_collections();batch.refresh_from_db()
        self.assertEqual(batch.status,'collecting');self.assertEqual(batch.error_code,'queue')
        with patch('crm_domain.campaign_collection.advance_collection.apply_async') as recovered:
            dispatch_collections();recovered.assert_called_once_with(args=[str(batch.pk)],retry=False)

    @patch('crm_domain.campaigns.MetaClient')
    def test_pause_cancel_and_atomic_publish_failure(self,client):
        self.fake(client);self.start();batch=CampaignCollection.objects.get()
        self.action(batch,'pause');self.tick(batch);client.return_value.get.assert_not_called()
        self.action(batch,'resume');self.tick(batch);self.tick(batch)
        with patch('crm_domain.campaigns.CampaignCoverage.objects.update_or_create',side_effect=RuntimeError('QA')):
            with self.assertRaises(RuntimeError):self.action(batch,'publish')
        self.assertFalse(CampaignDay.objects.exists());self.assertFalse(CampaignCoverage.objects.exists())
        self.action(batch,'cancel');self.assertEqual(CampaignReset.objects.get().status,'failed')

    @patch('crm_domain.campaigns.MetaClient')
    def test_existing_completed_account_is_skipped(self,client):
        job=self.ready();self.publish(job)
        client.reset_mock()
        self.start();batch=CampaignCollection.objects.get();self.tick(batch)
        client.assert_not_called();self.assertEqual(batch.status,'ready')
        self.assertEqual(batch.items.get().job_id,job.pk)

    @patch('crm_domain.campaigns.MetaClient')
    def test_changed_names_in_insights_are_rejected(self,client):
        row=self.fake(client)
        client.return_value.pages.return_value=iter([row,row|{'campaign_name':'LINHTX - other'}])
        self.start();batch=CampaignCollection.objects.get();self.tick(batch)
        self.assertEqual(batch.status,'blocked');self.assertEqual(batch.error_code,'invalid_data')
        self.assertFalse(CampaignCoverage.objects.exists())


class CollectionConcurrencyTests(TransactionTestCase):
    def test_duplicate_start_creates_one_batch_and_one_dispatch(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        from django.db import connection, connections
        from rest_framework.test import APIClient
        from .tests import context
        if connection.vendor!='postgresql':self.skipTest('PostgreSQL locks required')
        ctx=context('leader');team=ctx['teams'][0]['uuid']
        conn=CampaignConnection.objects.create(team_uuid=team,source_revision='a'*64)
        CampaignAccount.objects.create(connection=conn,account_id='act_123',name='QA',currency='USD',timezone='Asia/Shanghai')
        day=str(timezone.now().date()-timedelta(days=1));barrier=Barrier(2)
        def start(_):
            connections.close_all()
            try:
                barrier.wait(timeout=10)
                response=APIClient().post('/api/v1/crm/campaigns/collections/',{'team':team,'from':day,'to':day},format='json')
                return response.status_code,response.data['uuid']
            finally:connections.close_all()
        with patch('crm_domain.identity.fetch_context',return_value=ctx), patch('crm_domain.campaign_collection.advance_collection.apply_async') as dispatch:
            with ThreadPoolExecutor(max_workers=2) as pool:results=list(pool.map(start,range(2)))
            self.assertEqual(results[0],results[1]);self.assertEqual(results[0][0],202)
            self.assertEqual(CampaignCollection.objects.count(),1);dispatch.assert_called_once()
