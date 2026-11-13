from datetime import date, datetime, timezone as tz, timedelta
from unittest.mock import patch
from django.test import TestCase,SimpleTestCase
from .current_month import allowed,stop_closed,bounds
from .test_campaigns import CampaignTests
from .models import CampaignCollection,CampaignCollectionItem,CampaignCoverage,CampaignDay,CampaignSchedule
from .campaigns import collect_campaigns

class BoundaryTests(SimpleTestCase):
    def test_calendar_boundaries(self):
        for now,good,bad in [('2027-01-01T00:00:00+00:00','2027-01-01','2026-12-31'),('2028-02-29T10:00:00+00:00','2028-02-29','2028-01-31'),('2026-10-31T17:00:00+00:00','2026-11-01','2026-10-31')]:
            clock=datetime.fromisoformat(now)
            self.assertTrue(allowed(good,good,clock));self.assertFalse(allowed(bad,bad,clock));self.assertFalse(allowed(bad,good,clock))

class StopTests(TestCase):
    setUp=CampaignTests.setUp
    job=CampaignTests.job
    def test_stop_is_idempotent_preserves_published(self):
        first,today=bounds();old=first-timedelta(days=1);self.day=old
        saved=self.job(status='complete')
        CampaignCoverage.objects.create(account=self.account,date=old,reset=saved)
        job=self.job(status='running')
        batch=CampaignCollection.objects.create(connection=self.connection,actor_uuid=self.me,revision=1,date_from=old,date_to=old,status='deferred')
        CampaignCollectionItem.objects.create(collection=batch,account=self.account,date_to=old,job=job)
        schedule=CampaignSchedule.objects.create(connection=self.connection,actor_uuid=self.me,enabled=True,deferred_collection=batch,priority_from=old,priority_to=old)
        self.assertEqual(stop_closed(),{'collections':1,'jobs':1})
        self.assertEqual(stop_closed(),{'collections':0,'jobs':0})
        saved.refresh_from_db();job.refresh_from_db();schedule.refresh_from_db()
        self.assertEqual(saved.status,'complete');self.assertEqual(job.error_code,'period_closed')
        self.assertEqual(CampaignCoverage.objects.get().reset_id,saved.pk)
        self.assertIsNone(schedule.deferred_collection_id);self.assertIsNone(schedule.priority_from)
        with patch('crm_domain.campaigns.MetaClient') as reader:
            collect_campaigns(str(job.pk));reader.assert_not_called()
    def test_old_create_rejected_but_get_allowed(self):
        old=bounds()[0]-timedelta(days=1)
        result=self.client.post('/api/v1/crm/campaigns/collections/',{'team':self.team,'from':str(old),'to':str(old)},format='json')
        self.assertEqual(result.status_code,400);self.assertEqual(str(result.data['code']),'period_closed')
        result=self.client.get('/api/v1/crm/campaigns/report/',{'team':self.team,'from':str(old),'to':str(old)})
        self.assertEqual(result.status_code,200)

    def test_old_resume_and_publish_rejected(self):
        old=bounds()[0]-timedelta(days=1)
        for state,action in [('paused','resume'),('ready','publish')]:
            batch=CampaignCollection.objects.create(connection=self.connection,actor_uuid=self.me,revision=1,date_from=old,date_to=old,status=state)
            response=self.client.post(f'/api/v1/crm/campaigns/collections/{batch.pk}/action/',{'action':action},format='json')
            self.assertEqual(response.status_code,400);self.assertEqual(str(response.data['code']),'period_closed')
            stop_closed()

    def test_standalone_and_cross_month_jobs_stop(self):
        first,today=bounds();old=first-timedelta(days=1);self.day=old
        jobs=[]
        for state in ['queued','running','ready','held']:
            jobs.append(self.job(status=state));self.assertEqual(stop_closed()['jobs'],1)
        batch=CampaignCollection.objects.create(connection=self.connection,actor_uuid=self.me,revision=1,date_from=old,date_to=today,status='collecting')
        self.assertEqual(stop_closed(),{'collections':1,'jobs':0})
        for job in jobs:
            job.refresh_from_db();self.assertEqual(job.error_code,'period_closed')
        batch.refresh_from_db();self.assertEqual(batch.status,'cancelled')

    def test_rollover_before_commit_rolls_back_publication(self):
        from .campaigns import publish_ready
        from rest_framework.exceptions import ValidationError
        self.day=bounds()[1]
        job=CampaignTests.ready(self)
        now=datetime.now(tz.utc)
        first=bounds()[0]
        next_month=(first.replace(day=28)+timedelta(days=4)).replace(day=1)
        rollover=datetime.combine(next_month,datetime.min.time(),tz.utc)
        with patch('django.utils.timezone.now',return_value=now) as clock:
            with patch('crm_domain.report_publication.record_publication',side_effect=lambda *a: setattr(clock,'return_value',rollover)):
                with self.assertRaises(ValidationError):publish_ready(job,self.ctx)
        job.refresh_from_db();self.assertEqual(job.status,'ready')
        self.assertFalse(CampaignDay.objects.exists());self.assertFalse(CampaignCoverage.objects.exists())
