import tempfile
import json
from pathlib import Path
from datetime import timedelta
from unittest.mock import patch
from urllib.error import HTTPError
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from .tests import context
from .models import Audit, WebcakeTestReceipt, Order, SheetDay
from .webcake_test import process_receipt, process_webcake_receipts


class WebcakeTestTests(TestCase):
    def setUp(self):
        self.ctx = context('leader')
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.config = {'enabled': True, 'token': 'a'*48, 'page_id': 'qa-page', 'location': 'https://www.webcake.me/preview/qa-page',
            'employee_uuid': self.ctx['employee_uuid'], 'actor_uuid': self.ctx['employee_uuid'], 'team_uuid': self.ctx['team_uuid'],
            'employee_code': 'QAADS', 'currency': 'VND', 'amount': '350000',
            'verified_form_contract': {'event': 'form_completed', 'accepted_statuses': ['synthetic-new', 'synthetic-confirmed'], 'version': 'qa-only'}}
        self.path = Path(self.tmp.name)/'config.json'
        self.write_config()
        override = override_settings(WEBCAKE_TEST_CONFIG=str(self.path));override.enable();self.addCleanup(override.disable)
        self.client = APIClient();self.client.credentials(HTTP_AUTHORIZATION='Bearer '+self.config['token'])
        self.patch = patch('crm_domain.webcake_test.automation_context', return_value=self.ctx)
        self.bridge = self.patch.start();self.addCleanup(self.patch.stop)
        self.payload = {'display_id': 3, 'inserted_at': timezone.now().isoformat(), 'location': self.config['location'],
                        'status': 'synthetic-new', 'full_name': 'Synthetic QA', 'phone_number': '0900000001'}

    def write_config(self):
        self.path.write_text(json.dumps(self.config))

    def send(self, **overrides):
        return self.client.post('/api/v1/crm/webcake-test/receive/', {**self.payload, **overrides}, format='json')

    def process(self):
        return process_receipt(WebcakeTestReceipt.objects.get().pk, force=True)

    def test_durable_receive_then_accept_fixed_price(self):
        r = self.send(amount='1', employee_uuid='attacker', arbitrary={'unused': True})
        self.assertEqual(r.status_code, 201)
        self.assertTrue(r.data['received'])
        self.assertEqual(r.data['state'], 'pending')
        self.bridge.assert_not_called()
        row = self.process()
        self.assertEqual(row.state, 'accepted')
        self.assertEqual(row.amount, 350000)
        self.assertEqual(str(row.employee_uuid), self.ctx['employee_uuid'])
        self.assertEqual(Order.objects.count(), 0)
        self.assertEqual(SheetDay.objects.count(), 0)

    def test_numeric_string_retry_and_unused_fields(self):
        self.send(email='')
        self.process()
        for email in (None, 'synthetic@example.test'):
            r = self.send(display_id='3', email=email)
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r.data['duplicate'])
        self.assertEqual(WebcakeTestReceipt.objects.count(), 1)
        row = WebcakeTestReceipt.objects.get()
        self.assertEqual(row.receive_count, 3)
        self.assertEqual(row.state, 'accepted')
        self.assertEqual(row.amount, 350000)
        for invalid in (True, -1, 2.5, {'value': 3}):
            self.assertEqual(self.send(display_id=invalid).status_code, 400)

    def test_unknown_status_retained_and_reprocessed_after_contract_verified(self):
        self.send(status='synthetic-unverified')
        row = self.process()
        self.assertEqual(row.reason, 'unknown_source_status')
        self.assertIsNone(row.next_attempt_at)
        self.assertEqual(row.source_status, 'synthetic-unverified')
        self.config['verified_form_contract']['accepted_statuses'].append('synthetic-unverified')
        self.write_config()
        self.assertEqual(self.process().state, 'accepted')

    def test_no_verified_contract_never_guesses_completed(self):
        self.config.pop('verified_form_contract');self.write_config()
        self.send(status='completed')
        self.assertEqual(self.process().reason, 'unknown_source_status')

    def test_draft_excluded(self):
        self.send(status='Draft form')
        self.assertEqual(self.process().state, 'excluded')

    def test_status_update_is_not_business_conflict(self):
        self.send(status='synthetic-unverified')
        self.process()
        r = self.send(status='synthetic-confirmed')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.process().state, 'accepted')
        self.assertEqual(WebcakeTestReceipt.objects.count(), 1)

    def test_conflict_does_not_overwrite_accepted_money(self):
        self.send();self.process()
        r = self.send(full_name='Different customer')
        self.assertEqual(r.data['reason'], 'content_conflict')
        row = self.process()
        self.assertEqual(row.state, 'accepted')
        self.assertEqual(row.amount, 350000)
        self.assertEqual(WebcakeTestReceipt.objects.count(), 1)

    def test_phone_duplicate_goes_to_review(self):
        self.send();self.process()
        self.send(display_id=4)
        row = process_receipt(WebcakeTestReceipt.objects.get(source_id='4').pk, force=True)
        self.assertEqual(row.reason, 'suspected_duplicate')
        self.assertEqual(row.state, 'pending')

    def test_bridge_down_does_not_lose_receipt_bounded_retry_then_recovery(self):
        self.bridge.side_effect = OSError()
        self.assertEqual(self.send().status_code, 201)
        row = self.process()
        self.assertEqual(row.reason, 'erp_unavailable')
        self.assertIsNotNone(row.next_attempt_at)
        # Identical incoming retries cannot reset attempts / bypass backoff.
        self.send()
        self.assertEqual(WebcakeTestReceipt.objects.get().attempts, 1)
        for _ in range(4):
            row = self.process()
        self.assertEqual(row.reason, 'retry_exhausted')
        self.assertIsNone(row.next_attempt_at)
        self.bridge.side_effect = None
        self.assertEqual(self.process().state, 'accepted')

    def test_worker_recovers_durable_pending(self):
        self.send()
        process_webcake_receipts()
        self.assertEqual(WebcakeTestReceipt.objects.get().state, 'accepted')
        process_webcake_receipts()
        self.assertEqual(WebcakeTestReceipt.objects.count(), 1)

    def test_permission_denial_is_not_transient(self):
        self.send()
        self.bridge.side_effect = HTTPError('http://synthetic.invalid', 403, 'denied', {}, None)
        row = self.process()
        self.assertEqual(row.reason, 'permission_denied')
        self.assertIsNone(row.next_attempt_at)
        self.bridge.side_effect = None
        self.ctx['employees'] = []
        self.assertEqual(self.process().reason, 'permission_denied')

    def test_auth_page_dates_validation(self):
        self.client.credentials();self.assertEqual(self.send().status_code, 401)
        self.client.credentials(HTTP_AUTHORIZATION='Bearer wrong');self.assertEqual(self.send().status_code, 401)
        self.client.credentials(HTTP_AUTHORIZATION='Bearer '+self.config['token'])
        self.assertEqual(self.send(location='https://evil.test/qa-page').status_code, 400)
        self.assertEqual(self.send(inserted_at='garbage').status_code, 400)
        self.assertEqual(self.send(inserted_at=(timezone.now()-timedelta(days=8)).isoformat()).status_code, 400)
        self.assertEqual(WebcakeTestReceipt.objects.count(), 0)

    def test_legacy_requires_exact_retry_to_recover_evidence(self):
        self.send()
        row = WebcakeTestReceipt.objects.get()
        row.business_hash='';row.source_status='';row.evidence={};row.reason='legacy_evidence_missing'
        row.save()
        self.assertEqual(self.process().reason, 'legacy_evidence_missing')
        self.send()
        self.assertEqual(self.process().state, 'accepted')
        self.assertEqual(WebcakeTestReceipt.objects.count(), 1)

    def test_result_redaction_scope_and_reprocess_permissions(self):
        self.send()
        row = WebcakeTestReceipt.objects.get()
        endpoint = f'/api/v1/crm/webcake-test/receipts/{row.pk}/reprocess/'
        with patch('crm_domain.identity.fetch_context', return_value=self.ctx):
            self.assertEqual(self.client.post(endpoint, {}, format='json').status_code, 200)
            r = self.client.get('/api/v1/crm/webcake-test/result/')
            self.assertEqual(r.status_code, 200)
            self.assertEqual(float(r.data['sales']), 350000)
            self.assertNotIn('phone', str(r.data));self.assertNotIn('Synthetic QA', str(r.data))
            for role in ('ads', 'accountant'):
                self.ctx['role']=role
                self.assertEqual(self.client.post(endpoint, {}, format='json').status_code, 403)
            self.ctx['role']='ads'
            self.assertEqual(self.client.get('/api/v1/crm/webcake-test/result/').status_code, 403)
            self.ctx['role']='leader';self.ctx['teams']=[]
            self.assertEqual(self.client.post(endpoint, {}, format='json').status_code, 403)
            self.assertEqual(self.client.get('/api/v1/crm/webcake-test/result/').status_code, 403)
        self.assertNotIn('0900000001', str(list(Audit.objects.values('after'))))

    def test_order_count_is_unique_accepted_orders_not_delivery_count(self):
        self.send()
        self.process()
        for _ in range(3):
            self.send()
        self.send(display_id=4, phone_number='0900000002')
        process_receipt(WebcakeTestReceipt.objects.get(source_id='4').pk, force=True)
        self.send(display_id=5, phone_number='0900000003', status='draft')
        process_receipt(WebcakeTestReceipt.objects.get(source_id='5').pk, force=True)
        self.send(display_id=6, phone_number='0900000004', status='unknown')
        process_receipt(WebcakeTestReceipt.objects.get(source_id='6').pk, force=True)
        with patch('crm_domain.identity.fetch_context', return_value=self.ctx):
            response=self.client.get('/api/v1/crm/webcake-test/result/?page=2')
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.data['order_count'],2)
        self.assertEqual(float(response.data['sales']),700000)
        self.assertEqual(response.data['days'][0]['order_count'],2)
        self.assertEqual(response.data['count'],4)
        self.assertEqual(response.data['receipts'],[])

    def test_invalid_trace_is_replaced(self):
        r = self.client.post('/api/v1/crm/webcake-test/receive/', self.payload, format='json', HTTP_X_REQUEST_ID='bad secret value')
        self.assertNotEqual(r.data['trace_id'], 'bad secret value')
        self.assertEqual(r['X-Request-ID'], r.data['trace_id'])

    def test_webhook_token_rotation_does_not_change_identity(self):
        self.send(); self.process()
        self.config['token'] = 'b'*48
        self.write_config()
        self.client.credentials(HTTP_AUTHORIZATION='Bearer '+self.config['token'])
        response = self.send()
        self.assertTrue(response.data['duplicate'])
        self.assertEqual(response.data['state'], 'accepted')
        self.assertEqual(response.data['reason'], 'form_completed')
        self.assertEqual(WebcakeTestReceipt.objects.count(), 1)
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from django.db import connection, connections
from django.test import TransactionTestCase
from .models import WriteLock


class WebcakeConcurrencyTests(TransactionTestCase):
    setUp = WebcakeTestTests.setUp
    write_config = WebcakeTestTests.write_config

    def test_simultaneous_delivery_and_processing_count_once(self):
        if connection.vendor != 'postgresql':
            self.skipTest('Row-lock race test requires PostgreSQL')
        WriteLock.objects.get_or_create(pk=2)
        barrier = Barrier(4)
        def deliver(_):
            client = APIClient()
            client.credentials(HTTP_AUTHORIZATION='Bearer '+self.config['token'])
            try:
                barrier.wait(timeout=10)
                response = client.post('/api/v1/crm/webcake-test/receive/', self.payload, format='json')
                return response.status_code
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=4) as pool:
            statuses = list(pool.map(deliver, range(4)))
        self.assertEqual(sorted(statuses), [200, 200, 200, 201])
        self.assertEqual(WebcakeTestReceipt.objects.count(), 1)
        row = WebcakeTestReceipt.objects.get()
        self.assertEqual(row.receive_count, 4)
        def process(_):
            try:
                return process_receipt(row.pk, force=True).state
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(list(pool.map(process, range(4))), ['accepted']*4)
        self.assertEqual(WebcakeTestReceipt.objects.get().amount, 350000)
        self.assertEqual(Audit.objects.filter(action='webcake_test.processed', after__state='accepted').count(), 1)
