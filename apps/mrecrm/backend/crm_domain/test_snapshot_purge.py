"""ADR-0082: only CPQC snapshot rows a publication points at are kept; numbers never change."""
from datetime import date, timedelta
from django.test import TestCase
from django.utils import timezone
from . import test_cpqc
from .models import (Audit, CampaignAccount, CampaignCollection, CampaignCollectionItem, CampaignCoverage, CampaignDay,
                     CampaignReset, EmployeeCampaignCoverage)
from .snapshot_purge import purge_after_publication, purge_superseded

Cpqc = test_cpqc.CpqcTests.__dict__
DAY = date(2026, 10, 1)
OLD = timezone.now() - timedelta(hours=3)


class SnapshotPurgeTests(TestCase):
    setUp_cpqc = Cpqc['setUp']
    snapshot = Cpqc['snapshot']
    report = Cpqc['report']
    sheet = Cpqc['sheet']
    preview = Cpqc['preview']
    commit = Cpqc['commit']
    publish = Cpqc['publish']

    def setUp(self):
        self.setUp_cpqc()

    def fetch(self, spend, account=None, days=(DAY,), finished=OLD, cover=True, employee=None):
        account = account or self.account
        job = CampaignReset.objects.create(account=account, revision=1, actor_uuid=self.me, date_from=days[0], date_to=days[-1],
                                           currency=account.currency, timezone=account.timezone, status='complete',
                                           fetched_at=finished, finished_at=finished)
        for day in days:
            CampaignDay.objects.create(reset=job, campaign_id='1', name='NV001 - VIT - QA', source_status='ACTIVE', date=day,
                                       spend=spend, employee_uuid=employee or self.me, team_uuid=self.team, employee_code='NV001', basis='initial')
            if cover:
                CampaignCoverage.objects.update_or_create(account=account, date=day, defaults={'reset': job})
        return job

    def rows(self, job):
        return CampaignDay.objects.filter(reset=job).count()

    def test_superseded_rows_go_and_the_report_is_unchanged(self):
        self.publish()
        first, second = self.fetch('10'), self.fetch('82.32')
        before = self.report().data
        self.assertEqual(purge_superseded(), 1)
        self.assertEqual((self.rows(first), self.rows(second)), (0, 1))
        self.assertTrue(CampaignReset.objects.filter(pk=first.pk).exists())  # the run record stays
        self.assertEqual(self.report().data['metrics'], before['metrics'])
        self.assertEqual(purge_superseded(), 0)  # repeatable

    def test_a_snapshot_still_used_for_one_day_keeps_that_day(self):
        nextday = DAY + timedelta(days=1)
        span = self.fetch('5', days=(DAY, nextday))
        self.fetch('7', days=(nextday,))
        purge_superseded()
        self.assertEqual(list(CampaignDay.objects.filter(reset=span).values_list('date', flat=True)), [DAY])

    def test_recent_unfinished_or_open_snapshots_are_kept(self):
        recent = self.fetch('1', finished=timezone.now(), cover=False)
        running = self.fetch('2', cover=False)
        CampaignReset.objects.filter(pk=running.pk).update(status='ready')
        collected = self.fetch('3', cover=False)
        batch = CampaignCollection.objects.create(connection=self.account.connection, actor_uuid=self.me, revision=1,
                                                  source_revision='a' * 64, date_from=DAY, date_to=DAY, status='paused')
        CampaignCollectionItem.objects.create(collection=batch, account=self.account, date_from=DAY, date_to=DAY, job=collected)
        self.fetch('4')
        purge_superseded()
        self.assertEqual([self.rows(j) for j in (recent, running, collected)], [1, 1, 1])

    def test_employee_overlay_and_identity_repair_original_are_kept(self):
        overlay = self.fetch('6', cover=False)
        EmployeeCampaignCoverage.objects.create(account=self.account, date=DAY, employee_uuid=self.me, reset=overlay)
        original = self.fetch('8', cover=False)
        Audit.objects.create(actor_uuid=self.me, action='campaign.source_code_restore', kind='campaign',
                             object_uuid=original.pk, before={'snapshot': str(original.pk)}, after={})
        self.fetch('9')
        purge_superseded()
        self.assertEqual((self.rows(overlay), self.rows(original)), (1, 1))

    def test_after_publication_only_that_account_and_day_are_cleaned(self):
        other = CampaignAccount.objects.create(connection=self.account.connection, account_id='act_998877', name='Other',
                                               currency=self.account.currency, timezone=self.account.timezone, available=True)
        mine_old, other_old = self.fetch('1'), self.fetch('1', account=other)
        self.fetch('2'), self.fetch('2', account=other)
        purge_after_publication(self.account.pk, [DAY])
        self.assertEqual((self.rows(mine_old), self.rows(other_old)), (0, 1))

    def test_restricted_ads_still_see_their_published_account(self):
        from .campaigns import accounts_in_scope
        self.fetch('1')
        self.fetch('2')
        purge_superseded()
        ctx = {**self.ctx, 'role': 'ads', 'team_read_access': False}
        self.assertIn(self.account.pk, set(accounts_in_scope(ctx, self.team).values_list('pk', flat=True)))
