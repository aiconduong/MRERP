from datetime import timedelta
from types import SimpleNamespace
from django.test import TestCase
from django.utils import timezone
from .test_campaigns import CampaignTests
from .models import CampaignCollection, CampaignCollectionItem, CampaignAccount
from .report_freshness import latest_team_publication


class PublicationTimestampTests(TestCase):
    setUp = CampaignTests.setUp
    job = CampaignTests.job

    def batch(self, **changes):
        values = dict(connection=self.connection, actor_uuid=self.me,
            revision=self.connection.revision, source_revision=self.connection.source_revision,
            date_from=self.day, date_to=self.day, status='complete')
        values.update(changes)
        batch = CampaignCollection.objects.create(**values)
        CampaignCollectionItem.objects.create(collection=batch, account=self.account,
            date_to=self.day, job=self.job(status='complete'))
        return batch

    def latest(self, stamp=None):
        return latest_team_publication(self.team, [self.day], SimpleNamespace(last_success_at=stamp))

    def test_manual_completion_newer_than_schedule_is_visible(self):
        batch = self.batch()
        self.assertEqual(self.latest(batch.updated_at-timedelta(hours=1)), batch.updated_at)
        self.assertEqual(self.latest(), batch.updated_at)
        later = batch.updated_at+timedelta(hours=1)
        self.assertEqual(self.latest(later), later)

    def test_ready_or_employee_or_old_revision_does_not_claim_team_success(self):
        for changes in ({'status':'ready'}, {'telemetry':{'kind':'employee_day'}},
                        {'revision':99}, {'source_revision':'old'}, {'selective':True},
                        {'date_from':self.day-timedelta(days=2), 'date_to':self.day-timedelta(days=1)}):
            with self.subTest(changes=changes):
                batch = self.batch(**changes)
                self.assertIsNone(self.latest())
                batch.delete()

    def test_partial_account_or_incomplete_job_does_not_claim_team_success(self):
        batch = self.batch()
        extra = CampaignAccount.objects.create(connection=self.connection, account_id='act_extra',
            name='Extra', currency='USD', timezone='Asia/Shanghai')
        self.assertIsNone(self.latest())
        extra.delete()
        job = batch.items.get().job
        job.status='ready'; job.save(update_fields=['status'])
        self.assertIsNone(self.latest())

    def test_endpoint_remains_scoped_and_does_not_expose_source_details(self):
        batch = self.batch()
        params={'team':self.team,'from':str(self.day),'to':str(self.day)}
        response=self.client.get('/api/v1/crm/reports/freshness/', params)
        self.assertEqual(response.status_code,200)
        self.assertIsNotNone(response.json()['published_at'])
        self.assertNotIn('act_123',str(response.json()))
        self.assertNotIn(str(batch.pk),str(response.json()))
        self.assertEqual(self.client.get('/api/v1/crm/reports/freshness/',
            {**params,'team':self.other_team}).status_code,403)
