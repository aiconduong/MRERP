from datetime import timedelta
from unittest.mock import patch
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.db import transaction
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from people_domain.models import Employee
from .models import RankingSnapshot, RankingSyncState
from .ranking_sync import ingest_changes, sync_rankings


def ads(month='2026-10'):
    return {mode: {'month': month, 'source': 'facebook_sheet', 'sort': mode, 'results': []} for mode in ['profit', 'ratio']}


class SyncTests(TestCase):
    def setUp(self):
        self.state = RankingSyncState.objects.create(pk=1)

    def test_coalesces_events_without_replaying_cursor(self):
        with transaction.atomic():
            ingest_changes(self.state, {'cursor': 2, 'events': [{'id': 1, 'month': '2026-10'}, {'id': 2, 'month': '2026-10'}]})
        row = RankingSnapshot.objects.get(); self.assertEqual(row.generation, 1)
        with transaction.atomic():
            ingest_changes(self.state, {'cursor': 2, 'events': []})
        row.refresh_from_db(); self.assertEqual(row.generation, 1)
        with self.assertRaises(ValueError), transaction.atomic():
            ingest_changes(self.state, {'cursor': 1, 'events': [{'id': 1, 'month': '2026-10'}]})

    def run_sync(self, fail_ads=False, fail_test=False, event=True):
        def reader(payload):
            if payload['action'] == 'changes':
                return {'cursor': 1 if event else payload['after'], 'events': [{'id': 1, 'month': '2026-10'}] if event else []}
            if fail_ads: raise OSError('fixture outage')
            return ads()
        with patch('rewards_domain.ranking_sync.crm_read', side_effect=reader), patch('rewards_domain.ranking_sync.company_references', return_value={}), patch('rewards_domain.ranking_sync.kanban_config', return_value={}), patch('rewards_domain.ranking_sync.fetch_projection', side_effect=OSError() if fail_test else None, return_value={}), patch('rewards_domain.ranking_sync.aggregate', return_value={'results': [], 'total_wins': 3}):
            sync_rankings()

    def test_failure_keeps_previous_snapshot_other_board_updates_retry_recovers(self):
        row = RankingSnapshot.objects.create(month='2026-10', ads_data={'old': True}, test_data={'old': True})
        self.run_sync(fail_test=True)
        row.refresh_from_db()
        self.assertEqual(row.ads_generation, row.generation)
        self.assertEqual(row.test_data, {'old': True}); self.assertTrue(row.test_failed)
        self.assertIsNotNone(row.test_retry_at)
        row.test_retry_at = timezone.now() - timedelta(seconds=1); row.save()
        self.run_sync(event=False)
        row.refresh_from_db(); self.assertEqual(row.test_generation, row.generation)
        self.assertEqual(row.test_data['total_wins'], 3); self.assertFalse(row.test_failed)
        self.state.refresh_from_db(); self.assertIsNone(self.state.lease_until)

    def test_ads_outage_does_not_block_test(self):
        self.run_sync(fail_ads=True)
        row = RankingSnapshot.objects.get()
        self.assertTrue(row.ads_failed); self.assertEqual(row.test_generation, row.generation)

    def test_active_lease_and_backoff_avoid_duplicate_fetch(self):
        self.state.lease_until = timezone.now() + timedelta(seconds=60); self.state.save()
        with patch('rewards_domain.ranking_sync.crm_read') as reader:
            sync_rankings(); reader.assert_not_called()
        self.state.lease_until = None; self.state.save()
        RankingSnapshot.objects.create(month='2026-10', ads_retry_at=timezone.now()+timedelta(minutes=2), test_retry_at=timezone.now()+timedelta(minutes=2))
        with patch('rewards_domain.ranking_sync.crm_read', return_value={'events': [], 'cursor': 0}) as reader:
            sync_rankings(); self.assertEqual(reader.call_count, 1)

    def test_cursor_failure_keeps_snapshot_and_retries_pending_source(self):
        row = RankingSnapshot.objects.create(month='2026-10', ads_generation=1, ads_data=ads(), test_retry_at=timezone.now()+timedelta(minutes=2))
        with patch('rewards_domain.ranking_sync.crm_read', side_effect=OSError()): sync_rankings()
        self.state.refresh_from_db(); self.assertTrue(self.state.error)
        row.refresh_from_db(); self.assertEqual(row.ads_data, ads())


@override_settings(RANKING_SYNC_ENABLED=True)
class SnapshotAccessTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command('seed_demo', password='Test-only-1234!', verbosity=0)

    def setUp(self):
        self.person = Employee.objects.get(employee_code='STF01')
        self.client = APIClient()
        self.url = '/api/v1/rewards/ranking-snapshot/?month=2026-10&kind=ads'
        RankingSnapshot.objects.create(month='2026-10', ads_generation=1, ads_data=ads())

    def test_allowed_projection_without_crm_grant_and_no_mutation(self):
        self.client.force_authenticate(self.person.identity_user)
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(set(response.data), {'data', 'updated_at', 'revision', 'pending', 'stale'})
        self.assertEqual(response.data['data'], {**ads()['profit'], 'sort': 'revenue'})
        self.assertEqual(self.client.post(self.url).status_code, 405)
        self.assertEqual(self.client.get(self.url.replace('2026-10', '2026-99')).status_code, 400)
        self.assertIsNone(self.client.get(self.url.replace('2026-10', '2026-09')).data['data'])

    def test_inactive_terminated_and_missing_capability_denied(self):
        user = self.person.identity_user
        for mode in ['inactive', 'terminated', 'no_capability']:
            user.is_active = mode != 'inactive'; user.save()
            self.person.employment_status = 'terminated' if mode == 'terminated' else 'official'; self.person.save()
            if mode == 'no_capability': user.groups.clear()
            self.client.force_authenticate(get_user_model().objects.get(pk=user.pk))
            self.assertEqual(self.client.get(self.url).status_code, 403, mode)


    @override_settings(RANKING_SYNC_ENABLED=False)
    def test_snapshot_is_not_served_while_sync_is_off(self):
        # User 04/12/2026 "cập nhật data bảng xếp hạng": with the sync off a stored snapshot only ages (prod kept
        # 1-9/11 and "Đang đồng bộ…" for weeks), so the board reads CRM live like Bảng tin's Top doanh số.
        RankingSnapshot.objects.filter(month='2026-10').update(generation=5)
        self.client.force_authenticate(self.person.identity_user)
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {'data': None, 'updated_at': None, 'revision': 0, 'pending': False, 'stale': False})
        self.client.force_authenticate(None)
        self.assertIn(self.client.get(self.url).status_code, (401, 403))


class RevenueProjectionTests(TestCase):
    def test_old_snapshot_is_ranked_by_revenue_without_changing_stored_data(self):
        from copy import deepcopy
        from .ranking_sync import revenue_projection
        payload = {'sort': 'profit', 'results': [
            {'employee_uuid': 'b', 'employee_code': 'B', 'sales': '90', 'rank': 1},
            {'employee_uuid': 'a', 'employee_code': 'A', 'sales': '100', 'rank': None},
            {'employee_uuid': 'c', 'employee_code': 'C', 'sales': '100', 'rank': 2},
            {'employee_uuid': 'd', 'employee_code': 'D', 'sales': None, 'rank': None},
            {'employee_uuid': 'e', 'employee_code': 'E', 'sales': '0', 'rank': 3},
        ]}
        before = deepcopy(payload)
        result = revenue_projection(payload)
        self.assertEqual(result['sort'], 'revenue')
        self.assertEqual([r['employee_code'] for r in result['results']], ['A', 'C', 'B', 'E', 'D'])
        self.assertEqual([r['rank'] for r in result['results']], [1, 1, 2, 3, None])
        self.assertEqual(payload, before)
