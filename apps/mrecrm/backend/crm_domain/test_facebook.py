from datetime import timedelta
from decimal import Decimal
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from django.test import TestCase, TransactionTestCase
from django.db import connection, connections
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import tempfile
from pathlib import Path
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.exceptions import AuthenticationFailed
from .tests import context
from .models import FacebookAccount, FacebookFetch, FacebookRow, AdCost
from .facebook import collect_facebook, expire_fetches
from .facebook_client import MetaClient, MetaError


class FacebookBridgeTests(TestCase):
    def test_bridge_rejects_missing_session_and_erp_denial(self):
        client = APIClient()
        self.assertEqual(client.get('/api/v1/crm/facebook/status/').status_code, 403)
        client.cookies['sessionid'] = 'qa-session'
        for reason in ['missing CRM grant', 'locked', 'inactive employment', 'CSRF missing']:
            with patch('crm_domain.identity.build_opener') as opener:
                opener.return_value.open.side_effect = HTTPError('fixed', 403, reason, {}, BytesIO())
                self.assertEqual(client.post('/api/v1/crm/facebook/accounts/refresh/').status_code, 403)
                self.assertEqual(opener.return_value.open.call_args.args[0].get_method(), 'POST')

    def test_csrf_header_forwarded_and_role_not_taken_from_browser(self):
        import json
        client = APIClient(); client.cookies['sessionid'] = 'qa-session'; client.cookies['csrftoken'] = 'qa-csrf'
        ctx = context(); ctx['role'] = 'ads'
        with patch('crm_domain.identity.build_opener') as opener:
            opener.return_value.open.return_value.__enter__.return_value.read.return_value = json.dumps(ctx).encode()
            response = client.post('/api/v1/crm/facebook/accounts/refresh/', {'role': 'ceo'}, HTTP_X_CSRFTOKEN='qa-csrf')
            self.assertEqual(response.status_code, 403)
            self.assertEqual(opener.return_value.open.call_args.args[0].get_header('X-csrftoken'), 'qa-csrf')


class FacebookConcurrencyTests(TransactionTestCase):
    def test_simultaneous_ceo_clicks_dispatch_once(self):
        if connection.vendor != 'postgresql':
            self.skipTest('PostgreSQL row locks required')
        FacebookAccount.objects.create(id='act_123', name='QA', currency='VND', timezone='Asia/Ho_Chi_Minh')
        barrier = Barrier(2)
        day = str(timezone.now().date() - timedelta(days=1))
        def post(_):
            connections.close_all()
            try:
                barrier.wait(timeout=10)
                response = APIClient().post('/api/v1/crm/facebook/fetches/', {'account_id': 'act_123', 'from': day, 'to': day}, format='json')
                return response.status_code, response.json()['uuid']
            finally:
                connections.close_all()
        with patch('crm_domain.identity.fetch_context', return_value=context()), patch('crm_domain.reader_client.MetaClient.verify_read_only', return_value={'revision':'a'*64}), patch('crm_domain.facebook.collect_facebook.apply_async') as dispatch:
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(post, range(2)))
            self.assertEqual(results[0], results[1]); self.assertEqual(results[0][0], 202)
            self.assertEqual(dispatch.call_count, 1); self.assertEqual(FacebookFetch.objects.count(), 1)


class FacebookTests(TestCase):
    def setUp(self):
        self.ctx = context()
        self.client = APIClient()
        self.identity = patch('crm_domain.identity.fetch_context', side_effect=lambda r: self.ctx)
        self.identity.start(); self.addCleanup(self.identity.stop)
        self.account = FacebookAccount.objects.create(id='act_123', name='Tài khoản QA', currency='USD', timezone='Asia/Shanghai')
        self.day = timezone.now().date() - timedelta(days=3)

    def job(self):
        return FacebookFetch.objects.create(account=self.account, account_name=self.account.name, currency=self.account.currency, timezone=self.account.timezone, date_from=self.day, date_to=self.day, actor_uuid=self.ctx['employee_uuid'])

    def test_token_endpoint_retired_without_read_or_write(self):
        with patch('crm_domain.facebook.MetaClient') as reader:
            response=self.client.post('/api/v1/crm/facebook/token/',{'token':'never-log-me'},format='json')
            self.assertEqual(response.status_code,410);self.assertNotIn('never-log-me',str(response.json()))
            reader.assert_not_called()
        for role in ['accountant','leader','ads']:
            self.ctx['role']=role
            self.assertEqual(self.client.post('/api/v1/crm/facebook/token/',{},format='json').status_code,403)

    def row(self, **updates):
        return {'account_id': '123', 'campaign_id': '456', 'campaign_name': 'QA campaign', 'date_start': str(self.day), 'date_stop': str(self.day), 'spend': '12.34', 'account_currency': 'USD', **updates}

    def execute(self, job, rows):
        with patch('crm_domain.facebook.MetaClient') as client:
            client.return_value.get.return_value = {'id': self.account.pk, 'currency': self.account.currency, 'timezone_name': self.account.timezone}
            client.return_value.pages.return_value = rows
            collect_facebook(str(job.pk))
        job.refresh_from_db()

    def test_empty_success_and_no_business_cost(self):
        job = self.job(); self.execute(job, [])
        self.assertEqual(job.status, 'complete'); self.assertEqual(job.total, 0)
        self.assertEqual(FacebookRow.objects.count(), 0); self.assertEqual(AdCost.objects.count(), 0)
        data = self.client.get(f'/api/v1/crm/facebook/fetches/{job.pk}/').json()
        self.assertEqual(data['total'], '0.000000'); self.assertEqual(data['currency'], 'USD')

    def test_decimal_duplicate_retry(self):
        job = self.job(); self.execute(job, [self.row(), self.row()])
        self.assertEqual(job.total, Decimal('12.34')); self.assertEqual(job.row_count, 1)
        self.execute(job, [self.row()]); self.assertEqual(FacebookRow.objects.count(), 1)

    def test_error_midstream_never_publishes_partial(self):
        def stream():
            yield self.row()
            raise MetaError('network')
        job = self.job(); self.execute(job, stream())
        self.assertEqual(job.status, 'failed'); self.assertIsNone(job.total)
        self.assertEqual(FacebookRow.objects.count(), 0)
        self.assertEqual(self.client.get(f'/api/v1/crm/facebook/fetches/{job.pk}/rows/').status_code, 409)

    def test_malformed_currency_money_date_and_conflicting_duplicate(self):
        for rows in [[self.row(spend='NaN')], [self.row(spend='-1')], [self.row(account_currency='VND')], [self.row(date_stop='bad')], [self.row(), self.row(spend='13')]]:
            job = self.job(); self.execute(job, rows)
            self.assertEqual(job.status, 'failed'); self.assertEqual(job.error_code, 'invalid_data')

    def test_vnd_zero_row_is_distinct_from_empty(self):
        self.account.currency='VND'; self.account.save()
        job=self.job(); self.execute(job, [self.row(spend='0', account_currency='VND')])
        self.assertEqual(job.status,'complete');self.assertEqual(job.row_count,1);self.assertEqual(job.total,0)

    def test_old_snapshot_preserved_on_new_failure(self):
        old = self.job(); self.execute(old,[self.row()])
        new = self.job(); self.execute(new,[self.row(spend='invalid')])
        old.refresh_from_db();self.assertEqual(old.total,Decimal('12.34'));self.assertEqual(old.rows.count(),1)

    def test_metadata_change_fails(self):
        job = self.job()
        with patch('crm_domain.facebook.MetaClient') as client:
            client.return_value.get.return_value={'id':'act_123','currency':'VND','timezone_name':'Asia/Shanghai'}
            collect_facebook(str(job.pk))
        job.refresh_from_db(); self.assertEqual(job.error_code,'invalid_data')

    def test_reader_unavailable_no_fallback(self):
        job=self.job()
        with patch('crm_domain.facebook.MetaClient',side_effect=MetaError('network')):
            collect_facebook(str(job.pk))
        job.refresh_from_db();self.assertEqual(job.status,'failed');self.assertEqual(job.error_code,'network');self.assertFalse(job.rows.exists())

    def test_all_non_ceo_roles_denied_even_known_uuid(self):
        job = self.job()
        for role in ['accountant','leader','ads']:
            self.ctx['role']=role
            for endpoint in ['status/','accounts/','fetches/',f'fetches/{job.pk}/',f'fetches/{job.pk}/rows/']:
                self.assertEqual(self.client.get('/api/v1/crm/facebook/'+endpoint).status_code,403)
            for endpoint in ['accounts/refresh/','fetches/']:
                self.assertEqual(self.client.post('/api/v1/crm/facebook/'+endpoint,{},format='json').status_code,403)

    def test_invalid_identity_rejected(self):
        with patch('crm_domain.identity.fetch_context',side_effect=AuthenticationFailed('blocked')):
            self.assertIn(self.client.get('/api/v1/crm/facebook/status/').status_code,[401,403])
            self.assertIn(self.client.post('/api/v1/crm/facebook/accounts/refresh/').status_code,[401,403])

    @patch('crm_domain.facebook.collect_facebook.apply_async')
    @patch('crm_domain.reader_client.MetaClient.verify_read_only',return_value={'revision':'a'*64})
    def test_create_and_repeat_enqueue_only_id(self, token, dispatch):
        body={'account_id':'act_123','from':str(self.day),'to':str(self.day)}
        first=self.client.post('/api/v1/crm/facebook/fetches/',body,format='json')
        second=self.client.post('/api/v1/crm/facebook/fetches/',body,format='json')
        self.assertEqual(first.status_code,202);self.assertEqual(first.json()['uuid'],second.json()['uuid'])
        dispatch.assert_called_once_with(args=[first.json()['uuid']],retry=False)
        self.assertNotIn('fake-test-secret',str(first.json()))

    @patch('crm_domain.reader_client.MetaClient.verify_read_only',return_value={'revision':'a'*64})
    def test_date_and_unavailable_account(self, token):
        for body in [{'account_id':'act_123','from':'bad','to':str(self.day)}, {'account_id':'act_123','from':str(self.day-timedelta(days=31)),'to':str(self.day)}]:
            self.assertEqual(self.client.post('/api/v1/crm/facebook/fetches/',body,format='json').status_code,400)
        self.assertEqual(self.client.post('/api/v1/crm/facebook/fetches/',{'account_id':'act_999','from':str(self.day),'to':str(self.day)},format='json').status_code,404)

    @patch('crm_domain.reader_client.MetaClient.verify_read_only',return_value={'revision':'a'*64})
    @patch('crm_domain.facebook.collect_facebook.apply_async',side_effect=RuntimeError('sensitive'))
    def test_broker_failure_redacted(self, dispatch, token):
        response=self.client.post('/api/v1/crm/facebook/fetches/',{'account_id':'act_123','from':str(self.day),'to':str(self.day)},format='json')
        self.assertEqual(response.json()['error_code'],'queue');self.assertNotIn('sensitive',str(response.json()))

    def test_worker_death_and_deadline(self):
        job=self.job();FacebookFetch.objects.filter(pk=job.pk).update(status='running',created_at=timezone.now()-timedelta(minutes=11))
        expire_fetches();job.refresh_from_db();self.assertEqual(job.status,'failed');self.assertEqual(job.error_code,'timeout')
        self.execute(job,[self.row()]);self.assertEqual(job.rows.count(),0)

    def test_refresh_atomic_and_available_accounts(self):
        with patch('crm_domain.facebook.MetaClient') as client:
            client.return_value.pages.return_value=[{'id':'act_456','name':'QA','currency':'VND','timezone_name':'Asia/Ho_Chi_Minh'}]
            r=self.client.post('/api/v1/crm/facebook/accounts/refresh/')
            self.assertEqual(r.status_code,200);self.assertEqual(r.json()['results'][0]['id'],'act_456')
            client.return_value.pages.side_effect=MetaError('permission')
            self.assertEqual(self.client.post('/api/v1/crm/facebook/accounts/refresh/').status_code,502)
        self.assertEqual(FacebookAccount.objects.filter(available=True).count(),1)


class ReaderClientTests(TestCase):
    def test_fixed_operations_and_cursor_loop(self):
        client=MetaClient()
        with patch.object(client,'call',side_effect=[{'data':[1],'cursor':'a'},{'data':[2],'cursor':None}]) as call:
            self.assertEqual(list(client.pages('me/adaccounts',{'fields':'id,name,currency,timezone_name'})),[1,2])
            self.assertEqual(call.call_args.args,('accounts',{'cursor':'a'}))
        with patch.object(client,'call',return_value={'data':[],'cursor':'a'}):
            with self.assertRaises(MetaError):list(client.pages('me/adaccounts',{'fields':'id,name,currency,timezone_name'}))
        for path in ['https://evil.test','me/permissions','act_1/ads']:
            with self.assertRaises(MetaError):list(client.pages(path,{}))

    def test_no_credentials_or_fallback_transport(self):
        with patch('crm_domain.reader_client.ssl.create_default_context'),patch('crm_domain.reader_client.build_opener') as opener:
            opener.return_value.open.return_value.__enter__.return_value.read.return_value=b'{"configured":true,"revision":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'
            MetaClient().verify_read_only()
            req=opener.return_value.open.call_args.args[0]
            self.assertEqual(req.method,'GET');self.assertTrue(req.full_url.startswith('https://facebook-reader:8443/v1/legacy/status'))
            self.assertIsNone(req.get_header('Authorization'))
            opener.return_value.open.side_effect=URLError('sensitive')
            with self.assertRaises(MetaError) as error:MetaClient().verify_read_only()
            self.assertNotIn('sensitive',str(error.exception))

    def test_changed_revision_fails(self):
        with patch('crm_domain.reader_client.ssl.create_default_context'),patch('crm_domain.reader_client.build_opener') as opener:
            opener.return_value.open.return_value.__enter__.return_value.read.return_value=b'{"revision":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}'
            with self.assertRaises(MetaError) as error:MetaClient(expected_revision='a'*64).verify_read_only()
            self.assertEqual(error.exception.code,'revision')
