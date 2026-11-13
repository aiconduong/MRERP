import json
import tempfile
import uuid
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace
from datetime import timedelta
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.exceptions import PermissionDenied
from .models import WebcakeSourceOrder, WebcakeSyncState, Order, SheetDay
from .webcake_sync import sync_once, SyncError


class WebcakePullTests(TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.c = dict(enabled=True, token='synthetic-token-'*8, organization_id='123456',
                      actor_uuid=str(uuid.uuid4()), team_uuid=str(uuid.uuid4()), test_source_ids=[])
        self.path = Path(self.tmp.name)/'config.json'
        self.path.write_text(json.dumps(self.c))
        setting = override_settings(WEBCAKE_SYNC_CONFIG=str(self.path)); setting.enable(); self.addCleanup(setting.disable)
        self.auth = patch('crm_domain.webcake_sync.automation_context', return_value={
            'role':'ceo', 'teams':[{'uuid':self.c['team_uuid']}]})
        self.auth_mock = self.auth.start(); self.addCleanup(self.auth.stop)
        self.row = dict(id=str(uuid.uuid4()), organization_id=self.c['organization_id'], display_id=1,
            inserted_at='2026-10-17T04:33:24', updated_at='2026-10-17T04:33:24',
            total_price=10000, currency=None, full_name='Synthetic QA', phone_number='0900000001',
            page={'name':'Synthetic landing'}, fields={'test':'value'}, arbitrary_secret='not-retained')

    def run_rows(self, pages):
        with patch('crm_domain.webcake_sync.fetch_page', side_effect=pages):
            return sync_once(force=True)

    def test_history_pagination_updates_dedup_and_isolation(self):
        other = {**self.row, 'id': str(uuid.uuid4()), 'inserted_at':'2026-11-04T02:00:00'}
        self.c['test_source_ids'] = [self.row['id']]; self.path.write_text(json.dumps(self.c))
        self.assertEqual(self.run_rows([([self.row],2),([other],2)])['state'], 'ready')
        self.assertEqual(self.run_rows([([self.row,other],2)])['state'], 'ready')
        self.assertEqual(WebcakeSourceOrder.objects.count(),2)
        updated = {**self.row, 'updated_at':'2026-11-05T02:00:00','total_price':20000}
        self.run_rows([([updated,other],2)])
        item=WebcakeSourceOrder.objects.get(source_id=self.row['id'])
        self.assertEqual(item.amount,20000); self.assertTrue(item.known_test)
        self.assertEqual(item.currency,''); self.assertEqual(item.source_created_at.hour,4)
        self.assertNotIn('arbitrary_secret',item.details)
        self.assertEqual(Order.objects.count(),0); self.assertEqual(SheetDay.objects.count(),0)

    def test_failed_later_page_keeps_snapshot_and_retry_does_not_duplicate(self):
        self.run_rows([([self.row],1)])
        updated={**self.row,'total_price':99999}
        result=self.run_rows([([updated],2),SyncError('upstream_unavailable')])
        self.assertEqual(result['state'],'retry_wait')
        self.assertEqual(WebcakeSourceOrder.objects.get().amount,10000)
        self.assertIsNotNone(WebcakeSyncState.objects.get().next_run_at)

    def test_duplicate_page_and_changed_total_fail_closed(self):
        for pages in [ [([self.row],2),([self.row],2)], [([self.row],2),([],3)]]:
            self.assertEqual(self.run_rows(pages)['state'],'retry_wait')
            self.assertEqual(WebcakeSourceOrder.objects.count(),0)

    def test_auth_failure_latches_until_configuration_changes(self):
        self.assertEqual(self.run_rows([SyncError('auth_required')])['state'],'auth_required')
        with patch('crm_domain.webcake_sync.fetch_page') as fetch:
            self.assertEqual(sync_once(force=True)['state'],'auth_required'); fetch.assert_not_called()
        self.c['token']='renewed-synthetic-'*8; self.path.write_text(json.dumps(self.c))
        self.assertEqual(self.run_rows([([self.row],1)])['state'],'ready')

    def test_revoked_permission_and_wrong_org_do_not_write(self):
        self.auth_mock.side_effect=PermissionDenied()
        with patch('crm_domain.webcake_sync.fetch_page') as fetch:
            sync_once(force=True); fetch.assert_not_called()
        self.auth_mock.side_effect=None
        self.run_rows([([{**self.row,'organization_id':str(uuid.uuid4())}],1)])
        self.assertEqual(WebcakeSourceOrder.objects.count(),0)

    def test_permission_rechecked_before_commit(self):
        self.auth_mock.side_effect=[{'role':'ceo','teams':[{'uuid':self.c['team_uuid']}]},PermissionDenied()]
        self.run_rows([([self.row],1)])
        self.assertEqual(WebcakeSourceOrder.objects.count(),0)

    def test_invalid_date_amount_and_empty_success(self):
        for changes in [{'inserted_at':'bad'},{'total_price':'NaN'},{'total_price':'1.1234567'}]:
            self.assertEqual(self.run_rows([([{**self.row,**changes}],1)])['state'],'retry_wait')
        self.assertEqual(self.run_rows([([],0)])['state'],'ready')
        self.assertEqual(WebcakeSourceOrder.objects.count(),0)

    def test_result_ceo_only_and_redacted(self):
        self.run_rows([([self.row],1)])
        client=APIClient()
        for role in ['ceo','leader','ads','accountant']:
            client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token={'role':role})
            r=client.get('/api/v1/crm/webcake-sync/result/')
            self.assertEqual(r.status_code,200 if role=='ceo' else 403)
            self.assertNotIn('0900000001',str(r.data)); self.assertNotIn('Synthetic QA',str(r.data))
            self.assertNotIn(self.c['token'],str(r.data))
        client=APIClient()
        self.assertIn(client.get('/api/v1/crm/webcake-sync/result/').status_code,[401,403])

    def test_interval_skip_and_stale_data_never_overwrite(self):
        self.run_rows([([self.row],1)])
        with patch('crm_domain.webcake_sync.fetch_page') as fetch:
            self.assertEqual(sync_once()['state'],'waiting');fetch.assert_not_called()
        self.run_rows([([{**self.row,'updated_at':'2026-10-01T00:00:00','total_price':1}],1)])
        self.assertEqual(WebcakeSourceOrder.objects.get().amount,10000)

    def test_invalid_employee_session_is_denied(self):
        client=APIClient()
        with patch('crm_domain.identity.fetch_context',side_effect=PermissionDenied('inactive employment')):
            self.assertEqual(client.get('/api/v1/crm/webcake-sync/result/').status_code,403)

    def test_http_adapter_fixed_origin_and_auth_failure(self):
        from urllib.error import HTTPError
        from .webcake_sync import fetch_page
        with patch('crm_domain.webcake_sync.build_opener') as opener:
            opener.return_value.open.side_effect=HTTPError('redacted',401,'unauthorized',{},None)
            with self.assertRaisesRegex(SyncError,'auth_required'):
                fetch_page(self.c,1,timezone.now())
            req=opener.return_value.open.call_args.args[0]
            self.assertTrue(req.full_url.startswith('https://api.webcake.io/api/v1/form_data/all?'))
            self.assertNotIn(self.c['token'],req.full_url)
            self.assertEqual(req.get_header('Authorization'),'Bearer '+self.c['token'])
