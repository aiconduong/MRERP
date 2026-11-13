from datetime import datetime, time, timedelta
from unittest.mock import patch
from django.test import TestCase
from django.utils import timezone
from .test_campaigns import CampaignTests
from .models import CampaignSchedule, CampaignCollection
from .campaign_schedule import run_schedule, next_due, LOCAL


class ScheduleTests(TestCase):
    setUp = CampaignTests.setUp
    job = CampaignTests.job
    ready = CampaignTests.ready

    def save(self, **changes):
        body = {'team': self.team, 'enabled': True, 'time': '02:00', 'version': 0, **changes}
        with patch('crm_domain.campaign_schedule.automation_context', return_value=self.ctx):
            return self.client.post('/api/v1/crm/campaigns/schedule/', body, format='json')

    def tick(self):
        with patch('crm_domain.campaign_schedule.automation_context', return_value=self.ctx), patch('crm_domain.campaign_collection.dispatch'):
            run_schedule(self.connection.pk)

    def test_settings_scope_validation_and_version(self):
        self.assertEqual(self.save().status_code, 200)
        self.assertEqual(self.save().status_code, 409)
        self.assertEqual(self.save(team=self.other_team).status_code, 403)
        self.assertEqual(self.save(time='25:00').status_code, 400)
        self.ctx['role'] = 'ads'
        self.assertEqual(self.save(version=1).status_code, 403)
        self.assertEqual(self.client.get('/api/v1/crm/campaigns/schedule/', {'team': self.team}).status_code, 403)

    def test_first_day_daily_waits_for_current_month_day(self):
        self.save()
        due = datetime(2026, 11, 1, 3, tzinfo=LOCAL)
        CampaignSchedule.objects.update(next_run_at=due-timedelta(days=3))
        with patch('crm_domain.campaign_schedule.timezone.now', return_value=due):
            self.tick(); self.tick()
        self.assertFalse(CampaignCollection.objects.exists())
        row = CampaignSchedule.objects.get()
        self.assertEqual(row.next_run_at.astimezone(LOCAL), datetime(2026, 11, 2, 2, tzinfo=LOCAL))

    def test_no_duplicate_when_manual_collection_active(self):
        self.save(); CampaignSchedule.objects.update(next_run_at=timezone.now()-timedelta(minutes=1))
        CampaignCollection.objects.create(connection=self.connection, actor_uuid=self.me, revision=1,
                                           date_from=self.day, date_to=self.day)
        self.tick()
        self.assertEqual(CampaignCollection.objects.count(), 1)
        self.assertEqual(CampaignSchedule.objects.get().state, 'waiting')

    def test_disabled_pause_and_revocation_do_not_publish(self):
        self.save(); CampaignSchedule.objects.update(next_run_at=timezone.now()-timedelta(minutes=1))
        self.tick()
        batch = CampaignCollection.objects.get()
        self.assertEqual(self.save(enabled=False, version=1).status_code, 200)
        batch.refresh_from_db(); self.assertEqual(batch.status, 'paused')
        self.tick(); batch.refresh_from_db(); self.assertEqual(batch.status, 'paused')
        CampaignSchedule.objects.update(enabled=True)
        CampaignCollection.objects.update(status='ready')
        with patch('crm_domain.campaign_schedule.automation_context', side_effect=ValueError('revoked')), patch('crm_domain.campaign_schedule.CollectionActionView.post') as publish:
            run_schedule(self.connection.pk)
            publish.assert_not_called()
        self.assertEqual(CampaignSchedule.objects.get().state, 'error')

    def test_ready_publishes_with_fresh_context(self):
        from rest_framework.response import Response
        self.save(); CampaignSchedule.objects.update(next_run_at=timezone.now()-timedelta(minutes=1))
        self.tick(); CampaignCollection.objects.update(status='ready')
        with patch('crm_domain.campaign_schedule.CollectionActionView.post', return_value=Response({})) as publish:
            self.tick(); self.assertEqual(publish.call_count, 1)
            self.assertEqual(publish.call_args.args[0].auth, self.ctx)

    def test_local_next_due(self):
        now = datetime(2026, 10, 26, 1, tzinfo=LOCAL)
        self.assertEqual(next_due(time(2), now), now.replace(hour=2))
        self.assertEqual(next_due(time(2), now.replace(hour=3)), now.replace(day=27, hour=2))

    def test_interval_immediate_and_month_boundary(self):
        now = datetime(2026, 11, 1, 0, 5, tzinfo=LOCAL)
        with patch('crm_domain.campaign_schedule.timezone.now', return_value=now):
            self.assertEqual(self.save(mode='interval').status_code, 200)
            self.tick(); self.tick()
        batch = CampaignCollection.objects.get()
        self.assertEqual(str(batch.date_from), '2026-11-01')
        self.assertEqual(str(batch.date_to), '2026-11-01')
        self.assertEqual(CampaignSchedule.objects.get().next_run_at, now+timedelta(minutes=30))

    def test_missing_window_uses_coverage_including_zero(self):
        from .campaign_schedule import missing_window
        from .models import CampaignCoverage
        now = datetime(2026, 11, 15, tzinfo=LOCAL).date()
        self.assertEqual(tuple(map(str, missing_window(self.ctx, self.connection, now))), ('2026-11-01','2026-11-07'))
        job = self.job(status='complete')
        CampaignCoverage.objects.create(account=self.account, date='2026-11-01', reset=job)
        self.assertEqual(tuple(map(str, missing_window(self.ctx, self.connection, now))), ('2026-11-02','2026-11-08'))

    def test_interval_downtime_prioritizes_recent_and_paused_stays_paused(self):
        self.save(mode='interval')
        CampaignSchedule.objects.update(next_run_at=timezone.now()-timedelta(days=8))
        self.tick()
        row=CampaignSchedule.objects.get();batch=row.collection
        self.assertEqual(batch.date_to, timezone.now().astimezone(LOCAL).date())
        CampaignCollection.objects.filter(pk=batch.pk).update(status='paused')
        self.tick()
        self.assertEqual(CampaignCollection.objects.count(),1)
        self.assertEqual(CampaignSchedule.objects.get().state,'paused')

    def test_interval_backfill_between_recent_runs(self):
        self.save(mode='interval');self.tick()
        row=CampaignSchedule.objects.get()
        CampaignCollection.objects.filter(pk=row.collection_id).update(status='complete')
        # Respect the existing 60-second collection throttle.
        CampaignCollection.objects.update(created_at=timezone.now()-timedelta(minutes=2))
        self.tick()
        row.refresh_from_db()
        self.assertEqual(row.collection_kind,'backfill')
        self.assertLessEqual((row.collection.date_to-row.collection.date_from).days,6)

    def test_priority_repair_precedes_next_recent_without_discarding_open_run(self):
        self.save(mode='interval'); self.tick()
        first=CampaignSchedule.objects.get().collection_id
        CampaignSchedule.objects.update(priority_from=self.day.replace(day=1),priority_to=self.day,next_run_at=timezone.now()-timedelta(minutes=1))
        self.tick()
        self.assertEqual(CampaignSchedule.objects.get().collection_id,first)
        CampaignCollection.objects.filter(pk=first).update(status='complete',created_at=timezone.now()-timedelta(minutes=2))
        self.tick()
        row=CampaignSchedule.objects.get()
        self.assertEqual(row.collection_kind,'priority')
        self.assertEqual(row.collection.date_from,self.day.replace(day=1))
        # missing_window caps one repair at seven days; later days follow in the next run.
        self.assertEqual(row.collection.date_to,min(self.day,self.day.replace(day=1)+timedelta(days=6)))

    def test_explicit_priority_deferral_preserves_and_resumes_payload(self):
        from .campaign_schedule import defer_for_priority
        from .models import CampaignCollectionItem
        from rest_framework.exceptions import ValidationError
        self.save(mode='interval');self.tick()
        row=CampaignSchedule.objects.get(); original=row.collection
        CampaignSchedule.objects.update(priority_from=self.day.replace(day=1),priority_to=self.day)
        with self.assertRaises(ValidationError): defer_for_priority(self.connection.pk,self.ctx)
        job=self.ready(names=['NV001 - VIT - QA']); payload=job.payload
        CampaignCollectionItem.objects.filter(collection=original).update(job=job)
        CampaignCollection.objects.filter(pk=original.pk).update(status='paused',created_at=timezone.now()-timedelta(minutes=2))
        defer_for_priority(self.connection.pk,self.ctx)
        job.refresh_from_db();self.assertEqual(job.status,'held');self.assertEqual(job.payload,payload)
        self.tick();row.refresh_from_db()
        self.assertEqual(row.collection_kind,'priority');self.assertNotEqual(row.collection_id,original.pk)
        CampaignCollection.objects.filter(pk=row.collection_id).update(status='complete')
        with patch('crm_domain.campaign_schedule.missing_window',return_value=None):self.tick()
        row.refresh_from_db();job.refresh_from_db();original.refresh_from_db()
        self.assertEqual(row.collection_id,original.pk);self.assertIsNone(row.deferred_collection_id)
        self.assertEqual(original.status,'collecting');self.assertEqual(job.status,'ready');self.assertEqual(job.payload,payload)

    def test_freshness_scope_and_changes(self):
        from .models import CampaignCoverage
        params={'team':self.team,'from':str(self.day),'to':str(self.day)}
        url='/api/v1/crm/reports/freshness/'
        a=self.client.get(url,params)
        self.assertEqual(a.status_code,200)
        self.assertEqual(a.json()['version'],self.client.get(url,params).json()['version'])
        CampaignCoverage.objects.create(account=self.account,date=self.day,reset=self.job(status='complete'))
        b=self.client.get(url,params)
        self.assertNotEqual(a.json()['version'],b.json()['version'])
        self.assertEqual(b.json()['data_through'],str(self.day))
        self.assertEqual(self.client.get(url,{**params,'team':self.other_team}).status_code,403)
        self.assertNotIn('act_123',str(b.json()))

    def test_two_interval_publications_without_browser(self):
        from .models import CampaignCollectionItem, ReportPublication
        now = timezone.now()
        with patch('crm_domain.campaign_schedule.timezone.now', return_value=now):
            self.save(mode='interval'); self.tick()
        for index in range(2):
            row = CampaignSchedule.objects.get(); batch = row.collection
            job = self.ready(names=['NV001 - VIT - QA'])
            job.date_from = batch.date_from; job.date_to = batch.date_to; job.save()
            CampaignCollectionItem.objects.filter(collection=batch).update(job=job)
            batch.status = 'ready'; batch.save()
            with patch('crm_domain.campaign_schedule.timezone.now', return_value=now+timedelta(minutes=index*31+1)):
                self.tick()
            row.refresh_from_db(); batch.refresh_from_db()
            self.assertEqual(batch.status, 'complete')
            self.assertIsNotNone(row.last_success_at)
            if index == 0:
                with patch('crm_domain.campaign_schedule.timezone.now', return_value=now+timedelta(minutes=31)):
                    self.tick()
        self.assertEqual(CampaignCollection.objects.filter(status='complete').count(), 2)
        self.assertGreaterEqual(ReportPublication.objects.count(), 2)

    def test_ready_publication_uses_existing_outbox_and_no_second_snapshot(self):
        from .models import CampaignCollectionItem, CampaignDay, ReportPublication
        self.save(); CampaignSchedule.objects.update(next_run_at=timezone.now()-timedelta(minutes=1))
        self.tick()
        batch = CampaignCollection.objects.get()
        job = self.ready(names=['NV001 - QA'])
        job.date_from = batch.date_from; job.date_to = batch.date_to
        job.save()
        CampaignCollectionItem.objects.filter(collection=batch).update(job=job)
        batch.status='ready'; batch.save()
        self.tick()
        batch.refresh_from_db(); self.assertEqual(batch.status,'complete')
        self.assertTrue(ReportPublication.objects.exists())
        count = CampaignDay.objects.count()
        self.tick(); self.assertEqual(CampaignDay.objects.count(),count)


class PublicationWakeupTests(TestCase):
    def test_busy_publication_is_retried_instead_of_dropped(self):
        from .campaign_schedule import publish_scheduled_collection
        with patch('crm_domain.campaign_schedule.CampaignSchedule.objects.filter') as schedules, \
             patch('crm_domain.campaign_schedule.run_schedule', return_value=False), \
             patch.object(publish_scheduled_collection, 'retry', side_effect=RuntimeError('retry')) as retry:
            schedules.return_value.exists.return_value = True
            with self.assertRaisesRegex(RuntimeError, 'retry'):
                publish_scheduled_collection('connection', 'collection')
            retry.assert_called_once_with(countdown=2)

    def test_disabled_or_replaced_batch_does_not_retry(self):
        from .campaign_schedule import publish_scheduled_collection
        with patch('crm_domain.campaign_schedule.CampaignSchedule.objects.filter') as schedules, \
             patch('crm_domain.campaign_schedule.run_schedule') as run:
            schedules.return_value.exists.return_value = False
            publish_scheduled_collection('connection', 'collection')
            run.assert_not_called()

    def test_each_team_gets_independent_schedule_delivery(self):
        from .campaign_schedule import run_schedules
        with patch('crm_domain.campaign_schedule.CampaignSchedule.objects.filter') as schedules, \
             patch('crm_domain.campaign_schedule.run_one_schedule.delay') as deliver:
            schedules.return_value.values_list.return_value = ['a', 'b', 'c']
            run_schedules()
            self.assertEqual([c.args for c in deliver.call_args_list], [('a',), ('b',), ('c',)])
