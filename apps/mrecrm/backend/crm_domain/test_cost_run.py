"""ADR-0078: run-scoped ads_read/metadata and audit quiet window before slots."""
import os
from datetime import datetime, timedelta
from unittest.mock import patch
from django.test import TestCase
from django.utils import timezone
from . import cost_group
from .campaign_collection import step
from .models import CampaignCollection, CampaignCollectionItem, CampaignReset, CampaignSchedule
from .reader_client import MetaError
from .selective_sync import LOCAL, audit_quiet_until, build_batch
from . import test_cost_group as base

RUN = 'c' * 32
ON = {'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '1'}


class CostRunTests(TestCase):
    group = base.CostGroupTests.group
    response = base.CostGroupTests.response

    def setUp(self):
        base.CostGroupTests.setUp(self)
        cost_group._RUNS.clear()
        self.addCleanup(cost_group._RUNS.clear)
        self.calls = []

    def reader(self, operation, query):
        self.calls.append((operation, dict(query)))
        if operation == 'cost-run':
            return {'revision': 'a' * 64, 'run': RUN, 'accounts': 3, 'expires_in': 1800}
        self.assertEqual(query.get('run'), RUN)
        return self.response(operation, {k: v for k, v in query.items() if k != 'run'})

    def run_step(self, batch, reader=None, env=ON):
        with patch.dict(os.environ, env), patch('crm_domain.reader_client.MetaClient.call', side_effect=reader or self.reader):
            result = step(batch)
        batch.refresh_from_db()
        return result

    def test_run_begins_once_and_group_carries_run(self):
        batch = self.group()
        self.assertTrue(self.run_step(batch))
        self.assertEqual([c[0] for c in self.calls], ['cost-run', 'cost-group'])
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(), 3)
        for job in CampaignReset.objects.all():
            self.assertEqual(job.payload['spend'], {f'9:{self.day}': '12.345678'})

    def test_run_is_reused_inside_one_collection_only(self):
        from .models import CampaignAccount
        batch = self.group()
        for number in ['126', '127', '128']:
            account = CampaignAccount.objects.create(connection=self.connection, account_id='act_' + number,
                name='QA ' + number, currency='USD', timezone=self.account.timezone)
            CampaignCollectionItem.objects.create(collection=batch, account=account, date_to=self.day)
        self.run_step(batch); self.run_step(batch)
        self.assertEqual([c[0] for c in self.calls], ['cost-run', 'cost-group', 'cost-group'])
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(), 6)
        # A different collection never inherits that verification.
        CampaignReset.objects.update(status='complete')
        accounts = [i.account for i in batch.items.order_by('pk')][:3]
        batch.delete()
        other = CampaignCollection.objects.create(connection=self.connection, actor_uuid=self.me,
            revision=self.connection.revision, source_revision='a' * 64, date_from=self.day, date_to=self.day,
            selective=True, telemetry={'kind': 'slot'})
        for account in accounts:
            CampaignCollectionItem.objects.create(collection=other, account=account, date_to=self.day)
        self.run_step(other)
        self.assertEqual([c[0] for c in self.calls].count('cost-run'), 2)

    def test_expired_or_restarted_reader_run_begins_one_new_run(self):
        batch = self.group()
        cost_group._RUNS[('a' * 64, str(batch.pk))] = ('d' * 32, 10 ** 12)
        def reader(operation, query):
            if operation == 'cost-group' and query.get('run') == 'd' * 32:
                self.calls.append((operation, dict(query)))
                raise MetaError('run')
            return self.reader(operation, query)
        self.run_step(batch, reader)
        self.assertEqual([c[0] for c in self.calls], ['cost-group', 'cost-run', 'cost-group'])
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(), 3)

    def test_repeated_run_loss_is_retryable_then_uses_legacy_path(self):
        batch = self.group()
        def reader(operation, query):
            self.calls.append((operation, dict(query)))
            if operation == 'cost-run':
                return {'revision': 'a' * 64, 'run': RUN, 'accounts': 3, 'expires_in': 1800}
            raise MetaError('run')
        self.run_step(batch, reader)
        self.assertEqual([c[0] for c in self.calls], ['cost-run', 'cost-group', 'cost-run', 'cost-group'])
        self.assertNotEqual(batch.status, 'blocked')
        self.assertEqual(CampaignReset.objects.filter(status='failed', error_code='run').count(), 3)
        with patch.dict(os.environ, ON), patch('crm_domain.campaign_collection.collect_campaigns') as single,                 patch('crm_domain.cost_group.collect_cost_group') as grouped:
            CampaignCollection.objects.filter(pk=batch.pk).update(retry_at=None)
            step(batch)
        single.assert_called_once(); grouped.assert_not_called()

    def test_old_reader_group_falls_back_to_adr0077_read(self):
        batch = self.group()
        def reader(operation, query):
            self.calls.append(operation)
            if operation == 'cost-run':
                raise MetaError('invalid_data')
            self.assertNotIn('run', query)
            return self.response(operation, query)
        self.run_step(batch, reader)
        self.assertEqual(self.calls, ['cost-run', 'cost-group'])
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(), 3)

    def test_old_reader_lone_account_falls_back_to_legacy_single_read(self):
        batch = self.group()
        CampaignCollectionItem.objects.filter(collection=batch).exclude(account=self.account).delete()
        with patch('crm_domain.campaigns.collect_campaigns') as single:
            self.run_step(batch, MetaError('invalid_data'))
        single.assert_called_once()
        self.assertNotEqual(batch.status, 'blocked')

    def test_failed_run_start_never_reads_and_keeps_fatal_handling(self):
        batch = self.group()
        self.run_step(batch, MetaError('permission'))
        self.assertEqual(batch.status, 'blocked')
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(), 0)

    def test_malformed_run_reply_rejected(self):
        batch = self.group()
        def reader(operation, query):
            if operation == 'cost-run':
                return {'run': 'not-hex', 'expires_in': 1800}
            raise AssertionError('group must not be read')
        self.run_step(batch, reader)
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(), 0)

    def test_lone_account_uses_run_instead_of_legacy_path(self):
        batch = self.group()
        CampaignCollectionItem.objects.filter(collection=batch).exclude(account=self.account).delete()
        with patch('crm_domain.campaign_collection.collect_campaigns') as single:
            self.run_step(batch)
        single.assert_not_called()
        self.assertEqual([c[0] for c in self.calls], ['cost-run', 'cost-group'])

    def test_flag_off_keeps_adr0077_group_without_run(self):
        batch = self.group()
        def reader(operation, query):
            self.calls.append(operation)
            self.assertNotIn('run', query)
            return self.response(operation, query)
        self.run_step(batch, reader, env={'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '0'})
        self.assertEqual(self.calls, ['cost-group'])

    def test_audit_yields_inside_quiet_window_only_with_flag(self):
        batch = self.group(kind='daily_audit')
        CampaignSchedule.objects.create(connection=self.connection, actor_uuid=self.me, enabled=True,
            mode='selective', next_run_at=timezone.now() + timedelta(minutes=20))
        self.assertIsNone(self.run_step(batch))
        self.assertEqual(self.calls, [])
        self.assertFalse(CampaignReset.objects.exists())
        with patch('crm_domain.campaign_collection.collect_campaigns'), patch('crm_domain.cost_group.collect_cost_group') as grouped:
            self.run_step(batch, env={'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '0'})
        grouped.assert_called_once()

    def test_quiet_window_bounds(self):
        now = timezone.now()
        with patch.dict(os.environ, {'FACEBOOK_CPQC_RUN_READ': '0'}):
            self.assertEqual(audit_quiet_until(now), now)
        for value, minutes in [('30', 30), ('0', 0), ('999', 120), ('bad', 30)]:
            with self.subTest(value=value), patch.dict(os.environ, {'FACEBOOK_CPQC_RUN_READ': '1', 'FACEBOOK_AUDIT_QUIET_MINUTES': value}):
                self.assertEqual(audit_quiet_until(now), now + timedelta(minutes=minutes))

    def test_no_new_audit_batch_close_to_slot(self):
        now = datetime(2026, 11, 3, 12, 40, tzinfo=LOCAL)
        row = CampaignSchedule.objects.create(connection=self.connection, actor_uuid=self.me, enabled=True,
            mode='selective', next_run_at=datetime(2026, 11, 3, 13, tzinfo=LOCAL))
        with patch.dict(os.environ, ON), patch('crm_domain.campaign_collection.dispatch'):
            self.assertIsNone(build_batch(row, self.ctx, now))
        self.assertFalse(CampaignCollection.objects.exists())
        with patch.dict(os.environ, ON), patch('crm_domain.campaign_collection.dispatch'):
            batch = build_batch(row, self.ctx, now - timedelta(minutes=40))
        self.assertIn(batch.telemetry['kind'], {'daily_audit', 'history_audit'})
