"""ADR-0107 (26/11): CRM reads the orders of every page of the Team's Webcake workspace."""
import os
import tempfile
from copy import deepcopy
from unittest.mock import patch
from uuid import uuid4
from datetime import timedelta

from django.test import TestCase, override_settings
from django.utils import timezone

from . import test_webcake_teams as fixtures
from . import webcake_history as history
from . import webcake_sweep as sweep
from .models import (Audit, WebcakeConnectedPage, WebcakeEmployeeConnection, WebcakeHistoryRun,
                     WebcakeWebhookInbox, WebcakeWorkspaceSweep)
from .webcake_sync import SyncError

TOKEN = 'synthetic-sweep-read-key-' * 3
REAL = '102285'


class SweepTests(TestCase):
    send = fixtures.TeamReceiverTests.send
    post = fixtures.TeamReceiverTests.post
    setUpBase = fixtures.TeamReceiverTests.setUpBase

    def setUp(self):
        fixtures.TeamReceiverTests.setUp(self)
        self.addCleanup(patch.stopall)
        self.keys = tempfile.TemporaryDirectory(); self.addCleanup(self.keys.cleanup)
        o = override_settings(WEBCAKE_SWEEP_KEYS_DIR=self.keys.name); o.enable(); self.addCleanup(o.disable)
        patch('crm_domain.webcake_history.context', return_value=self.ctx).start()
        patch.dict(os.environ, {'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}).start()
        policy = deepcopy(self.anchor.policy); policy['team_receiver'] = True
        self.receiver = WebcakeEmployeeConnection.objects.create(key_digest='r' * 64, organization_id=self.anchor.organization_id,
                                                                 team_uuid=self.team, employee_uuid=None, policy=policy)
        self.url = self.base + 'sweep/'
        self.pages = {}      # page_id -> total_submissions
        self.orders = {}     # page_id -> rows
        self.calls = []
        self.no_access = False
        patch('crm_domain.webcake_history._get', side_effect=self.fake).start()

    # Fake Webcake ---------------------------------------------------------------------------------------
    def fake(self, url, query, c):
        self.calls.append(url)
        assert c['webcake_org_id'] == REAL and c['token'] == TOKEN
        if url == history.PAGES_ENDPOINT:
            data = [{'id': p, 'name': 'P', 'total_submissions': n} for p, n in self.pages.items()]
            return {'success': True, 'pages': {'data': data, 'total_entries': len(data)}}
        # 01/12/2026: one page's orders come from form_data/all filtered by page_id (pages/page/{id}/form_data now
        # returns the page itself).
        assert url == history.ORDERS_ENDPOINT, url
        pid = query['page_id']
        rows = [] if self.no_access else self.orders.get(pid, [])
        start = (query['page'] - 1) * 25
        return {'success': True, 'form_data': {'data': deepcopy(rows[start:start + 25]), 'total_entries': len(rows)}}

    def order(self, page_id, display, code='QA_A'):
        now = (timezone.now() - timedelta(minutes=40)).isoformat()
        return {'id': str(uuid4()), 'organization_id': REAL, 'display_id': display, 'page': {'name': 'Trang mới'},
                'inserted_at': now, 'updated_at': now, 'status': 0, 'is_draft': False, 'total_price': 1199,
                'shipping_fee': 0, 'currency': 'PHP', 'full_name': 'QA Khách', 'phone_number': '0917' + str(display).zfill(6),
                'location': f'https://shop.example/{page_id}', 'fields': {'radio': {'ads': code, 'pick': 'Buy Combo 2 Books = 1199 PHP + Freeship'}}}

    def configure(self, **extra):
        body = {'team_uuid': self.team, 'webcake_org_id': REAL, 'token': TOKEN, 'enabled': True, **extra}
        return self.client.put(self.url, body, format='json')

    def run_once(self):
        """Scheduler + worker until the automatic run finishes."""
        sweep.auto_sweep()
        for _ in range(60):
            if not history.process_history():
                if not sweep.auto_sweep():
                    break
        return WebcakeHistoryRun.objects.order_by('-created_at').first()

    # Tests ----------------------------------------------------------------------------------------------
    def test_key_is_saved_privately_never_returned_and_only_leaders_of_the_team_write(self):
        r = self.configure(); self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data['key_hint'], r.data['webcake_org_id'], r.data['enabled']), (TOKEN[-4:], REAL, True))
        self.assertNotIn(TOKEN, str(r.data)); self.assertNotIn(TOKEN, str(self.client.get(self.url, {'team': self.team}).data))
        self.assertNotIn(TOKEN, str(list(WebcakeWorkspaceSweep.objects.values())))
        self.assertNotIn(TOKEN, str(list(Audit.objects.values())))
        self.assertEqual(sweep.read_key(self.team), TOKEN)
        # Without a new key the old one is kept; a bad key is refused.
        self.assertEqual(self.client.put(self.url, {'team_uuid': self.team, 'webcake_org_id': REAL, 'enabled': False}, format='json').status_code, 200)
        self.assertEqual(sweep.read_key(self.team), TOKEN)
        self.assertEqual(self.configure(token='short').status_code, 400)
        self.assertEqual(self.configure(webcake_org_id='bad id!').status_code, 400)
        # Another Team, and a role without connection rights.
        self.assertEqual(self.configure(team_uuid=str(uuid4())).status_code, 403)
        self.ctx['role'] = 'ads'
        self.assertEqual(self.configure().status_code, 403)

    def test_history_credential_uses_real_workspace_and_keeps_the_crm_namespace(self):
        self.configure()
        c = history.history_config(self.team)
        self.assertEqual((c['webcake_org_id'], c['organization_id'], c['mode']), (REAL, self.anchor.organization_id, 'pages'))

    def test_new_page_joins_team_key_and_unchanged_pages_are_not_read_again(self):
        new_page = str(uuid4())
        self.pages = {new_page: 1, str(uuid4()): 0}
        self.orders = {new_page: [self.order(new_page, 9001)]}
        self.configure()
        run = self.run_once()
        self.assertEqual(run.state, 'done', run.error_code)
        page = WebcakeConnectedPage.objects.get(pk=new_page)
        self.assertEqual(page.connection_id, self.receiver.pk)  # Team key, not a personal connection
        receipt = WebcakeWebhookInbox.objects.get(page_id=new_page, display_id='9001')
        self.assertEqual(receipt.organization_id, self.anchor.organization_id)
        self.assertEqual(receipt.last_trace_id, 'history-' + str(run.pk))
        self.assertIsNotNone(receipt.next_attempt_at)  # normal webhook rules decide next
        row = WebcakeWorkspaceSweep.objects.get(pk=self.team)
        self.assertEqual((row.pages_seen, row.orders_added, row.last_error), (2, 1, ''))
        # Next round: nothing changed on Webcake -> only the page list is read.
        self.calls.clear()
        with patch('crm_domain.webcake_sweep.EVERY', sweep.EVERY * 0):
            self.assertTrue(sweep.auto_sweep())  # 10 minutes later: one new automatic run
        run = self.run_once()
        self.assertEqual(run.state, 'done', run.error_code)
        self.assertEqual(self.calls, [history.PAGES_ENDPOINT])
        self.assertEqual(WebcakeHistoryRun.objects.count(), 2)
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 1)

    def test_order_already_received_by_webhook_is_not_counted_twice(self):
        self.payload['fields']['radio']['ads'] = 'QA_A'
        r = self.send(self.shared); self.assertEqual(r.status_code, 202, r.data)
        got = WebcakeWebhookInbox.objects.get()
        row = self.order(self.page_id, int(got.display_id)); row['id'] = str(uuid4())
        self.pages = {self.page_id: 1}; self.orders = {self.page_id: [row]}
        self.configure()
        run = self.run_once()
        self.assertEqual(run.state, 'done', run.error_code)
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 1)
        self.assertIn(run.results[0]['reason'], {'existing', 'existing_pending'})

    def test_a_key_that_sees_pages_but_no_order_stops_and_says_so(self):
        """01/12/2026 (prod): the saved key listed 33 pages and read 0 orders, even of pages that sent webhooks."""
        self.payload['fields']['radio']['ads'] = 'QA_A'
        r = self.send(self.shared); self.assertEqual(r.status_code, 202, r.data)
        WebcakeWebhookInbox.objects.update(received_at=timezone.now() - timedelta(minutes=45))
        self.pages = {self.page_id: 5}; self.no_access = True
        self.configure()
        run = self.run_once()
        self.assertEqual((run.state, run.error_code), ('failed', 'no_order_access'))
        status = self.client.get(self.url, {'team': self.team}).data
        self.assertEqual((status['state'], status['last_error']), ('error', 'no_order_access'))

    def test_a_quiet_day_is_not_a_key_problem(self):
        self.pages = {str(uuid4()): 3}; self.no_access = True
        self.configure()
        run = self.run_once()
        self.assertEqual(run.state, 'done', run.error_code)

    def test_expired_key_stops_and_says_so(self):
        self.configure()
        patch('crm_domain.webcake_history._get', side_effect=SyncError('auth_required')).start()
        run = self.run_once()
        self.assertEqual((run.state, run.error_code), ('failed', 'auth_required'))
        self.assertEqual(self.client.get(self.url, {'team': self.team}).data['state'], 'key_expired')

    def test_unexpected_answer_stops_without_guessing(self):
        p = str(uuid4()); self.pages = {p: 3}
        self.configure()
        patch('crm_domain.webcake_history.fetch_page', side_effect=SyncError('invalid_response')).start()
        run = self.run_once()
        self.assertEqual((run.state, run.error_code), ('failed', 'invalid_response'))
        self.assertFalse(WebcakeWebhookInbox.objects.exists())

    def test_switch_off_means_no_automatic_read(self):
        self.configure(enabled=False)
        self.assertFalse(sweep.auto_sweep())
        self.assertFalse(WebcakeHistoryRun.objects.exists())

    # 26/11 review by the backup session --------------------------------------------------------------
    def test_emergency_switch_stops_every_automatic_read(self):
        self.configure()
        with patch.dict(os.environ, {'WEBCAKE_SWEEP_DISABLED': '1'}):
            self.assertFalse(sweep.auto_sweep())
        self.assertFalse(WebcakeHistoryRun.objects.exists())

    def test_key_that_sees_no_page_is_an_error_not_an_empty_day(self):
        self.pages = {}
        self.configure()
        run = self.run_once()
        self.assertEqual((run.state, run.error_code), ('failed', 'no_pages_visible'))
        self.assertEqual(WebcakeWorkspaceSweep.objects.get(pk=self.team).last_error, 'no_pages_visible')

    def test_unseen_page_of_another_team_or_unknown_code_is_never_taken(self):
        page = str(uuid4())
        self.pages = {page: 2}
        self.orders = {page: [self.order(page, 9101, code='SOMEONE_ELSE'), self.order(page, 9102, code='')]}
        self.configure()
        run = self.run_once()
        self.assertEqual(run.state, 'done', run.error_code)
        self.assertFalse(WebcakeConnectedPage.objects.filter(pk=page).exists())
        self.assertFalse(WebcakeWebhookInbox.objects.filter(page_id=page).exists())
        self.assertEqual({r['reason'] for r in run.results}, {'page_unmapped'})

    def test_automatic_read_skips_orders_before_the_team_start(self):
        page = str(uuid4())
        old = self.order(page, 9201); old['inserted_at'] = old['updated_at'] = (timezone.now() - timedelta(minutes=70)).isoformat()
        self.pages = {page: 2}; self.orders = {page: [old, self.order(page, 9202)]}
        binding = self.receiver.policy['report_binding']
        binding['new_orders_from'] = (timezone.now() - timedelta(minutes=60)).isoformat()
        self.receiver.save(update_fields=['policy'])
        self.configure()
        run = self.run_once()
        self.assertEqual(run.state, 'done', run.error_code)
        reasons = {r['display_id']: r['reason'] for r in run.results}
        self.assertEqual(reasons['9201'], 'before_reporting_start')
        self.assertTrue(WebcakeWebhookInbox.objects.filter(page_id=page, display_id='9202').exists())
        self.assertFalse(WebcakeWebhookInbox.objects.filter(page_id=page, display_id='9201').exists())

    def test_order_younger_than_30_minutes_is_left_to_the_webhook(self):
        page = str(uuid4()); fresh = self.order(page, 9301)
        fresh['inserted_at'] = fresh['updated_at'] = (timezone.now() - timedelta(minutes=10)).isoformat()
        self.pages = {page: 1}; self.orders = {page: [fresh]}
        self.configure()
        run = self.run_once()
        self.assertEqual(run.results[0]['reason'], 'outside_period')
        self.assertFalse(WebcakeWebhookInbox.objects.exists())
