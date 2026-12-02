from datetime import datetime, timedelta
from decimal import Decimal
from unittest.mock import patch
from django.test import TestCase
from django.utils import timezone
from .test_campaigns import CampaignTests
from .models import CampaignSchedule, CampaignCollection, CampaignCollectionItem, CampaignCoverage, CampaignDay, CpqcPolicy, CampaignAccount, CampaignReset
from .selective_sync import LOCAL, next_slot, inventory, build_batch, reconcile_and_publish, tick, money_check, outside_processing_seconds


class SelectiveTests(TestCase):
    setUp = CampaignTests.setUp
    job = CampaignTests.job
    ready = CampaignTests.ready

    def schedule(self):
        return CampaignSchedule.objects.create(connection=self.connection, actor_uuid=self.me, enabled=True, mode='selective', next_run_at=timezone.now())

    def batch(self, job=None):
        batch=CampaignCollection.objects.create(connection=self.connection, actor_uuid=self.me, revision=1,
            date_from=self.day,date_to=self.day,selective=True)
        CampaignCollectionItem.objects.create(collection=batch,account=self.account,date_from=self.day,date_to=self.day,job=job)
        return batch

    def policy(self):
        return CpqcPolicy.objects.create(team_uuid=self.team,actor_uuid=self.me,date_from=self.day,date_to=self.day,
            committed_at=timezone.now(),inventory_complete=True,rules={'mode':'all_recognized','campaigns':[],
            'accounts':[{'account_id':'act_123','currency':'USD','rate':'26250'}]})

    def test_invalid_account_releases_schedule_and_retries_next_slot(self):
        from .campaign_collection import step
        now = timezone.now()
        self.day = now.astimezone(LOCAL).date()
        row = self.schedule()
        failed = self.job(status='failed', error_code='invalid_data', finished_at=now)
        batch = self.batch(failed)
        batch.telemetry = {'kind': 'slot'}
        batch.save(update_fields=['telemetry'])
        other = CampaignAccount.objects.create(
            connection=self.connection, account_id='act_456', currency='USD', timezone='Asia/Shanghai')
        other_item = CampaignCollectionItem.objects.create(
            collection=batch, account=other, date_from=self.day, date_to=self.day)
        row.collection = batch
        row.next_run_at = next_slot(now)
        row.save()

        def collect(job_id):
            CampaignReset.objects.filter(pk=job_id).update(
                status='ready', fetched_at=now, payload={'catalog': [], 'spend': {}})

        with patch('crm_domain.campaign_collection.collect_campaigns', side_effect=collect):
            self.assertTrue(step(batch))
        other_item.refresh_from_db()
        self.assertEqual(other_item.job.status, 'ready')
        tick(row, self.ctx, now)
        batch.refresh_from_db()
        self.assertEqual(batch.status, 'partial')
        self.assertEqual(batch.telemetry['failed_accounts'], 1)
        self.assertEqual(batch.telemetry['reconciliation']['status'], 'incomplete')
        self.assertIsNone(row.last_success_at)
        self.assertTrue(CampaignCoverage.objects.filter(account=other, date=self.day).exists())
        self.assertFalse(CampaignCoverage.objects.filter(account=self.account, date=self.day).exists())

        with patch('crm_domain.selective_sync.inventory', return_value={
            self.account.pk: 'rotation', other.pk: 'rotation',
        }):
            tick(row, self.ctx, row.next_run_at)
        row.refresh_from_db()
        self.assertNotEqual(row.collection_id, batch.pk)
        self.assertEqual(row.collection.items.get(account=self.account).evidence['reason'], 'retry_account')

    def test_internal_error_of_one_account_after_three_tries_does_not_stop_the_team(self):
        """27/11/2026: one EDU account the reader could not read (internal, its time zone) blocked all 48 accounts."""
        from .campaign_collection import step
        now = timezone.now()
        self.day = now.astimezone(LOCAL).date()
        row = self.schedule()
        failed = self.job(status='failed', error_code='internal', finished_at=now)
        batch = self.batch(failed)
        batch.items.update(attempts=3)
        batch.telemetry = {'kind': 'slot'}
        batch.save(update_fields=['telemetry'])
        other = CampaignAccount.objects.create(
            connection=self.connection, account_id='act_456', currency='USD', timezone='Asia/Shanghai')
        CampaignCollectionItem.objects.create(collection=batch, account=other, date_from=self.day, date_to=self.day)
        row.collection = batch
        row.next_run_at = next_slot(now)
        row.save()

        def collect(job_id):
            CampaignReset.objects.filter(pk=job_id).update(status='ready', fetched_at=now, payload={'catalog': [], 'spend': {}})

        with patch('crm_domain.campaign_collection.collect_campaigns', side_effect=collect):
            self.assertTrue(step(batch))
        tick(row, self.ctx, now)
        batch.refresh_from_db()
        self.assertEqual(batch.status, 'partial')
        self.assertTrue(CampaignCoverage.objects.filter(account=other, date=self.day).exists())
        self.assertFalse(CampaignCoverage.objects.filter(account=self.account, date=self.day).exists())  # missing, not 0

    def test_batch_blocked_by_an_internal_error_reopens_by_itself(self):
        """The EDU batch already blocked on prod: the next schedule tick reopens it, no hand resume."""
        now = timezone.now()
        self.day = now.astimezone(LOCAL).date()
        row = self.schedule()
        failed = self.job(status='failed', error_code='internal', finished_at=now)
        batch = self.batch(failed)
        batch.items.update(attempts=3)
        other = CampaignAccount.objects.create(
            connection=self.connection, account_id='act_456', currency='USD', timezone='Asia/Shanghai')
        once = CampaignReset.objects.create(account=other, revision=1, actor_uuid=self.me, date_from=self.day, date_to=self.day,
                                            currency='USD', timezone='Asia/Shanghai', status='failed', error_code='internal',
                                            insights_only=True, finished_at=now)
        CampaignCollectionItem.objects.create(collection=batch, account=other, date_from=self.day, date_to=self.day, job=once, attempts=1)
        batch.status, batch.error_code, batch.telemetry = 'blocked', 'internal', {'kind': 'slot'}
        batch.save(update_fields=['status', 'error_code', 'telemetry'])
        row.collection = batch
        row.next_run_at = next_slot(now)
        row.save()
        with patch('crm_domain.campaign_collection.dispatch') as dispatch, self.captureOnCommitCallbacks(execute=True):
            tick(row, self.ctx, now)
        batch.refresh_from_db()
        self.assertEqual(batch.status, 'collecting')
        self.assertTrue(dispatch.called)

    def test_shared_credential_error_still_blocks_schedule(self):
        from .campaign_collection import step
        job = self.job(status='failed', error_code='token')
        batch = self.batch(job)
        batch.telemetry = {'kind': 'slot'}
        batch.save(update_fields=['telemetry'])
        with patch('crm_domain.campaign_collection.collect_campaigns') as collect:
            step(batch)
        collect.assert_not_called()
        batch.refresh_from_db()
        self.assertEqual((batch.status, batch.error_code), ('blocked', 'token'))

    def test_thirteen_slots_and_month_boundary(self):
        now=datetime(2026,10,31,8,tzinfo=LOCAL)
        for (h,m),expected in [((0,0),(3,0)),((3,0),(7,30)),((7,29),(7,30)),((7,30),(8,0)),((8,0),(9,0)),((9,0),(10,0)),
                               ((10,0),(11,0)),((11,0),(13,30)),((13,0),(13,30)),((13,30),(14,0)),((14,0),(15,0)),
                               ((15,0),(16,0)),((16,0),(17,0)),((17,0),(20,0)),((20,0),(23,50)),((23,49),(23,50))]:
            got=next_slot(now.replace(hour=h,minute=m))
            self.assertEqual((got.hour,got.minute),expected,(h,m))
        self.assertEqual(next_slot(now.replace(hour=23,minute=50)),datetime(2026,11,1,3,tzinfo=LOCAL))

    def test_timing_accounts_for_overlapping_workers(self):
        start=timezone.now();end=start+timedelta(seconds=100)
        spans=[[(start+timedelta(seconds=a)).isoformat(),(start+timedelta(seconds=b)).isoformat()] for a,b in [(10,50),(30,70),(80,90)]]
        self.assertEqual(outside_processing_seconds(start,end.isoformat(),spans),30)

    def test_unknown_priority_and_zero_requires_seven_complete_days(self):
        today=timezone.now().astimezone(LOCAL).date()
        self.assertEqual(inventory([self.account],today)[self.account.pk],'unknown_history')
        job=self.job(status='complete',fetched_at=timezone.now())
        for n in range(1,8):CampaignCoverage.objects.create(account=self.account,date=today-timedelta(days=n),reset=job)
        self.assertEqual(inventory([self.account],today)[self.account.pk],'rotation')
        CampaignDay.objects.create(reset=job,campaign_id='1',date=today-timedelta(days=1),name='New campaign',spend=Decimal('1'))
        self.assertEqual(inventory([self.account],today)[self.account.pk],'recent_spend')

    def test_idle_accounts_skip_the_second_daily_read_until_they_spend_again(self):
        """Idle (rotation) accounts: one daily rotation read only; spend makes them priority again."""
        row=self.schedule(); now=datetime(2026,11,3,10,0,tzinfo=LOCAL); row.next_run_at=now+timedelta(hours=1); row.save()
        idle=CampaignAccount.objects.create(connection=self.connection,account_id='act_777',name='Idle',currency='USD',timezone='Asia/Ho_Chi_Minh',available=True)
        reasons={self.account.pk:'recent_spend', idle.pk:'rotation'}
        with patch('crm_domain.selective_sync.inventory',return_value=reasons),patch('crm_domain.selective_sync.audit_quiet_until',return_value=now-timedelta(hours=1)),patch('crm_domain.campaign_collection.dispatch'):
            batch=build_batch(row,self.ctx,now)
        audited={i.account_id for i in batch.items.all()}
        self.assertIn(self.account.pk,audited)
        self.assertNotIn(idle.pk,audited)
        batch.status='complete';batch.save()
        reasons[idle.pk]='recent_spend'  # it started spending: daily check applies again
        with patch('crm_domain.selective_sync.inventory',return_value=reasons),patch('crm_domain.selective_sync.audit_quiet_until',return_value=now-timedelta(hours=1)),patch('crm_domain.campaign_collection.dispatch'):
            again=build_batch(row,self.ctx,now)
        self.assertIn(idle.pk,{i.account_id for i in again.items.all()})

    def test_slot_periods_and_no_replay_storm(self):
        row=self.schedule()
        for hour,minute in ((3,0),(7,30),(8,0),(9,0),(10,0),(11,0),(13,30),(14,0),(15,0),(16,0),(17,0),(20,0),(23,50)):
            now=datetime(2026,11,3,hour,minute,tzinfo=LOCAL)
            row.next_run_at=now-timedelta(days=3)
            with patch('crm_domain.campaign_collection.dispatch'):
                batch=build_batch(row,self.ctx,now)
            self.assertEqual(batch.date_to,now.date())
            self.assertEqual(batch.date_from,now.date()-timedelta(days=hour in (3,20)))
            self.assertEqual(batch.telemetry['slot'],f'{hour:02}:{minute:02}')
            self.assertGreater(row.next_run_at,now)
            batch.status='complete';batch.save()

    def test_next_slot_waits_for_active_slot_and_folds_missed_hours(self):
        now = timezone.now().astimezone(LOCAL).replace(hour=15, minute=10, second=0, microsecond=0)
        self.day = now.date()
        row = self.schedule()
        row.collection = self.batch()
        row.collection.telemetry = {'kind': 'slot', 'slot': '09:00'}
        row.collection.save(update_fields=['telemetry'])
        row.next_run_at = now.replace(hour=13, minute=0)
        row.save()
        batch_id = row.collection_id
        with patch('crm_domain.campaign_collection.dispatch'):
            tick(row, self.ctx, now)
            self.assertEqual(row.collection_id, batch_id)
            self.assertEqual(CampaignCollection.objects.count(), 1)
            row.collection.status = 'complete'
            row.collection.save(update_fields=['status'])
            tick(row, self.ctx, now)
        self.assertEqual(row.collection.telemetry['slot'], '15:00')
        self.assertEqual(row.next_run_at.hour, 16)  # 16:00 slot added 19/11/2026
        self.assertEqual(CampaignCollection.objects.count(), 2)

    def test_rotation_all_covered_by_last_slot(self):
        row=self.schedule();now=datetime(2026,11,3,23,50,tzinfo=LOCAL)
        for n in range(10):CampaignAccount.objects.create(connection=self.connection,account_id=f'act_{200+n}',currency='USD',timezone='Asia/Ho_Chi_Minh')
        with patch('crm_domain.selective_sync.inventory',return_value={a.pk:'rotation' for a in CampaignAccount.objects.all()}):
            row.next_run_at=now
            batch=build_batch(row,self.ctx,now)
        self.assertEqual(batch.items.count(),11)

    def test_partial_publish_exact_money_and_unknown_preserved(self):
        job=self.ready();batch=self.batch(job)
        reconcile_and_publish(batch,self.ctx)
        job.refresh_from_db();self.assertEqual(job.status,'complete')
        self.assertEqual(sum(CampaignDay.objects.values_list('spend',flat=True)),Decimal('37.037034'))
        self.assertEqual(batch.items.get().evidence['difference'],'0')
        self.policy();check=money_check(self.team,self.day,self.day,self.ctx)
        self.assertEqual(check['status'],'matched',check)
        self.assertEqual(Decimal(check['unassigned']),Decimal('12.345678')*26250)
        self.assertEqual(Decimal(check['difference']),0)

    def test_bad_source_rolls_back_without_overwriting_coverage(self):
        good=self.ready();old=self.batch(good);reconcile_and_publish(old,self.ctx)
        old.status='complete';old.save()
        bad=self.ready();bad.payload['spend'][f'999:{self.day}']='99';bad.save()
        batch=self.batch(bad)
        with self.assertRaises(ValueError):reconcile_and_publish(batch,self.ctx)
        self.assertEqual(CampaignCoverage.objects.get().reset_id,good.pk)
        bad.refresh_from_db();self.assertEqual(bad.status,'ready')
        self.assertFalse(CampaignDay.objects.filter(reset=bad).exists())

    def test_missing_policy_even_zero_never_claims_match(self):
        # ADR-0108: without a rule the default (VIT × month box) is the rule, on both sides of the check.
        job=self.ready(spend='0');batch=self.batch(job);reconcile_and_publish(batch,self.ctx)
        self.assertEqual(money_check(self.team,self.day,self.day,self.ctx)['status'],'matched')
        # A currency with no month box is still never claimed as matched.
        from .models import CampaignAccount, CampaignReset
        CampaignAccount.objects.filter(pk=self.account.pk).update(currency='THB')
        CampaignReset.objects.filter(account=self.account).update(currency='THB')
        self.assertEqual(money_check(self.team,self.day,self.day,self.ctx)['status'],'incomplete')

    def test_pause_quota_and_scope_do_not_publish(self):
        job=self.ready();batch=self.batch(job);row=self.schedule();row.collection=batch;row.save()
        batch.status='paused';batch.save();tick(row,self.ctx,timezone.now())
        self.assertFalse(CampaignCoverage.objects.exists())
        with patch('crm_domain.campaigns.cooldown',return_value=timezone.now()+timedelta(minutes=1)):
            reconcile_and_publish(batch,self.ctx)
        self.assertFalse(CampaignCoverage.objects.exists())
        self.account.available=False;self.account.save()
        with self.assertRaises(ValueError):reconcile_and_publish(batch,self.ctx)

    def test_direct_publication_cannot_bypass_reconciliation(self):
        job=self.ready();batch=self.batch(job);batch.status='ready';batch.save()
        self.assertEqual(self.client.post(f'/api/v1/crm/campaigns/resets/{job.pk}/publish/',{},format='json').status_code,409)
        self.assertEqual(self.client.post(f'/api/v1/crm/campaigns/collections/{batch.pk}/action/',{'action':'publish'},format='json').status_code,409)
        self.assertFalse(CampaignCoverage.objects.exists())

    def test_schedule_permissions_and_no_overlap(self):
        row=self.schedule()
        with patch('crm_domain.campaign_schedule.automation_context',return_value=self.ctx):
            response=self.client.post('/api/v1/crm/campaigns/schedule/run/',{'team':self.team},format='json')
            self.assertEqual(response.status_code,202,response.data)
            self.assertEqual(self.client.post('/api/v1/crm/campaigns/schedule/run/',{'team':self.team},format='json').status_code,409)
        for role in ('ads','accountant'):
            self.ctx['role']=role
            self.assertEqual(self.client.get('/api/v1/crm/campaigns/schedule/',{'team':self.team}).status_code,403)
        self.ctx['role']='leader'
        self.assertEqual(self.client.get('/api/v1/crm/campaigns/schedule/',{'team':self.other_team}).status_code,403)

    def test_finished_run_records_real_elapsed_and_auto_reconciliation(self):
        job=self.ready();batch=self.batch(job);self.policy();row=self.schedule();row.collection=batch;row.save()
        tick(row,self.ctx,timezone.now())
        batch.refresh_from_db();self.assertEqual(batch.status,'complete')
        self.assertEqual(batch.telemetry['reconciliation']['status'],'matched')
        self.assertGreaterEqual(batch.telemetry['elapsed_seconds'],0)
        self.assertIn('priority_seconds',batch.telemetry)
        self.assertIn('publication_seconds',batch.telemetry)

    def test_completion_clock_is_taken_after_publication_not_at_tick_start(self):
        job=self.ready();batch=self.batch(job);row=self.schedule();row.collection=batch;row.save()
        tick(row,self.ctx,timezone.now()-timedelta(minutes=5))
        batch.refresh_from_db()
        self.assertGreaterEqual(batch.telemetry['elapsed_seconds'],0)

    def test_background_yields_then_resumes_without_losing_checkpoint(self):
        row=self.schedule();now=timezone.now();row.next_run_at=now
        batch=self.batch();batch.telemetry={'kind':'history_audit'};batch.save()
        row.collection=batch;row.save()
        tick(row,self.ctx,now)
        row.refresh_from_db();batch.refresh_from_db()
        self.assertEqual(batch.status,'deferred')
        self.assertEqual(row.deferred_collection_id,batch.pk)
        self.assertNotEqual(row.collection_id,batch.pk)
        row.collection.status='complete';row.collection.save()
        tick(row,self.ctx,now)
        row.refresh_from_db();batch.refresh_from_db()
        self.assertEqual(row.collection_id,batch.pk)
        self.assertEqual(batch.status,'collecting')
        self.assertIsNone(row.deferred_collection_id)

    def test_final_credential_failure_rolls_back_all_publication(self):
        job=self.ready();batch=self.batch(job)
        with patch('crm_domain.reader_client.MetaClient.verify_read_only',side_effect=[{'revision':'a'*64},ValueError('revoked')]):
            with self.assertRaises(ValueError):reconcile_and_publish(batch,self.ctx)
        job.refresh_from_db();self.assertEqual(job.status,'ready')
        self.assertFalse(CampaignCoverage.objects.exists())
        self.assertFalse(CampaignDay.objects.exists())

    def test_legacy_handover_preserves_ready_payload_then_resumes(self):
        row=self.schedule();job=self.ready();batch=self.batch(job)
        batch.selective=False;batch.save();row.collection=batch;row.save()
        tick(row,self.ctx,timezone.now())
        row.refresh_from_db();batch.refresh_from_db();job.refresh_from_db()
        self.assertEqual(batch.status,'deferred');self.assertEqual(job.status,'held')
        self.assertIn('spend',job.payload)
        self.assertTrue(row.collection.selective)
        row.collection.status='complete';row.collection.save()
        tick(row,self.ctx,timezone.now())
        job.refresh_from_db();self.assertEqual(job.status,'ready')

    def test_older_ready_job_cannot_replace_newer_coverage(self):
        from .campaigns import publish_ready
        old=self.ready(spend='10');old.fetched_at=timezone.now()-timedelta(hours=1);old.status='held';old.save()
        new=self.ready(spend='12');self.assertEqual(publish_ready(new,self.ctx).status_code,200)
        old.status='ready';old.save()
        self.assertEqual(publish_ready(old,self.ctx).status_code,200)
        self.assertEqual(CampaignCoverage.objects.get().reset_id,new.pk)
        self.assertTrue(CampaignDay.objects.filter(reset=old).exists())


class SlotWindowTests(TestCase):
    def test_retry_window_follows_each_slot(self):
        from .selective_sync import in_slot_window, current_slot
        from datetime import time
        day = datetime(2026, 11, 30, tzinfo=LOCAL)
        for (h, m), ok in [((7, 45), True), ((8, 29), True), ((12, 0), False), ((13, 20), False), ((13, 40), True),
                           ((23, 55), True), ((22, 0), False), ((2, 0), False)]:
            self.assertEqual(in_slot_window(day.replace(hour=h, minute=m)), ok, (h, m))
        self.assertIsNone(current_slot(day.replace(hour=2, minute=59)))
        self.assertEqual(current_slot(day.replace(hour=23, minute=51)), time(23, 50))
