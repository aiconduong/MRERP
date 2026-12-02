"""Google Ads reader tests on a fake Google transport (ADR-0091). No network."""
import base64
import json
import os
import secrets
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

TMP = tempfile.TemporaryDirectory()
os.environ['GOOGLE_KEY_DIR'] = str(Path(TMP.name) / 'keys')
(Path(TMP.name) / 'rev.key').write_bytes(secrets.token_bytes(32))
os.environ['GOOGLE_REVISION_KEY'] = str(Path(TMP.name) / 'rev.key')

from cryptography.hazmat.primitives import hashes, serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import padding, rsa  # noqa: E402
from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # noqa: E402

import gads  # noqa: E402
import server  # noqa: E402

PEM = rsa.generate_private_key(public_exponent=65537, key_size=2048).private_bytes(
    serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
EMAIL = 'crm-reader@mre-crm.iam.gserviceaccount.com'
KEY = {'type': 'service_account', 'project_id': 'mre-crm', 'private_key_id': 'a' * 40, 'private_key': PEM,
       'client_email': EMAIL, 'client_id': '1', 'token_uri': 'https://evil.example/token'}
SOURCE = 'gteam-0123456789ab'
ACTOR = '11111111-1111-4111-8111-111111111111'


class FakeGoogle:
    def __init__(self, role='READ_ONLY'):
        self.role, self.calls, self.fail, self.logins = role, [], {}, []

    def __call__(self, method, url, headers, body, timeout):
        self.calls.append((method, url, headers, body))
        if url == gads.TOKEN_URL:
            assert b'assertion=' in body and method == 'POST'
            claims = json.loads(base64.urlsafe_b64decode(body.split(b'assertion=')[1].split(b'.')[1] + b'=='))
            self.scopes = getattr(self, 'scopes', []) + [claims['scope']]
            return 200, {}, json.dumps({'access_token': 'ya29.fake', 'expires_in': 3600}).encode()
        if url.startswith(gads.SHEETS_HOST):  # ADR-0119
            assert method == 'GET' and body is None and headers['Authorization'] == 'Bearer ya29.fake'
            if 'APIOFF' in url:
                return 403, {}, json.dumps({'error': {'code': 403, 'status': 'PERMISSION_DENIED', 'details': [{'reason': 'SERVICE_DISABLED'}]}}).encode()
            if 'NOSHARE' in url:
                return 403, {}, b'{"error":{"status":"PERMISSION_DENIED"}}'
            if '/values/' in url:
                assert "%27Data%20g%E1%BB%91c%27%21A1%3AQ20000" in url, url
                return 200, {}, json.dumps({'values': [['2026-12-01 05:09:13', 'Khach', '639000110050'], []]}).encode()
            return 200, {}, json.dumps({'properties': {'title': 'T12 EDU'}, 'sheets': [
                {'properties': {'sheetId': 7, 'title': 'Khác'}}, {'properties': {'sheetId': 0, 'title': 'Data gốc'}}]}).encode()
        assert url.startswith(gads.API_HOST + '/' + gads.API_VERSION + '/customers/') and url.endswith('/googleAds:search')
        login = headers['login-customer-id']
        assert login in {'1234567890', '5555555555', '7777777777'} and headers['Authorization'] == 'Bearer ya29.fake'
        self.logins.append(login)
        query = json.loads(body)['query']
        if 'mutate' in url.lower():
            raise AssertionError('mutate')
        if query in self.fail:
            return self.fail[query]
        if 'customer_user_access' in query:
            if login == '7777777777':  # an MCC that never added the service account's email
                return 200, {}, json.dumps({'results': [{'customerUserAccess': {'emailAddress': 'someone@else.com', 'accessRole': 'ADMIN'}}]}).encode()
            return 200, {}, json.dumps({'results': [{'customerUserAccess': {'emailAddress': EMAIL, 'accessRole': self.role}}]}).encode()
        if 'FROM customer_client' in query and login == '5555555555':
            return 200, {}, json.dumps({'results': [
                {'customerClient': {'id': '5555555555', 'descriptiveName': 'MCC Two', 'currencyCode': 'USD', 'timeZone': 'Asia/Manila', 'manager': True, 'status': 'ENABLED', 'level': 0}},
                {'customerClient': {'id': '3333333333', 'descriptiveName': 'THUONGPH B1', 'currencyCode': 'USD', 'timeZone': 'Asia/Manila', 'manager': False, 'status': 'ENABLED', 'level': 1}}]}).encode()
        if 'FROM customer_client' in query:
            return 200, {}, json.dumps({'results': [
                {'customerClient': {'id': '1234567890', 'descriptiveName': 'MCC Team', 'currencyCode': 'PHP', 'timeZone': 'Asia/Manila', 'manager': True, 'status': 'ENABLED', 'level': 0}},
                {'customerClient': {'id': '2222222222', 'descriptiveName': 'PH Search 01', 'currencyCode': 'PHP', 'timeZone': 'Asia/Manila', 'manager': False, 'status': 'ENABLED', 'level': 1}}]}).encode()
        if query.startswith('SELECT customer.id'):
            customer = url.split('/customers/')[1].split('/')[0]
            return 200, {}, json.dumps({'results': [{'customer': {'id': customer, 'descriptiveName': 'PH Search 01', 'currencyCode': 'PHP', 'timeZone': 'Asia/Manila'}}]}).encode()
        if 'FROM campaign' in query:
            if 'pageToken' not in json.loads(body):
                return 200, {}, json.dumps({'results': [{'campaign': {'id': '9', 'name': 'LINHTX-VIT-SERUM', 'status': 'ENABLED'}, 'segments': {'date': '2026-11-01'}, 'metrics': {'costMicros': '12500000'}}], 'nextPageToken': 'p2'}).encode()
            return 200, {}, json.dumps({'results': [{'campaign': {'id': '9', 'name': 'LINHTX-VIT-SERUM', 'status': 'ENABLED'}, 'segments': {'date': '2026-11-02'}, 'metrics': {'costMicros': '0'}}]}).encode()
        return 400, {}, b'{}'


def store(record=None):
    gads.KEY_DIR.mkdir(parents=True, exist_ok=True)
    (gads.KEY_DIR / SOURCE).write_text(gads.canonical(gads.parse_record(record or {'mcc': '1234567890', 'key': KEY})))


def envelope(config, payload_key, mcc='123-456-7890'):
    challenge = config.challenge(ACTOR, SOURCE)
    public = serialization.load_der_public_key(base64.b64decode(challenge['public_key']))
    aes, iv = secrets.token_bytes(32), secrets.token_bytes(12)
    payload = json.dumps({'key': payload_key, 'mcc': mcc, 'revision': challenge['revision'], 'source': SOURCE, 'actor': ACTOR}).encode()
    encode = lambda b: base64.b64encode(b).decode()
    return {'nonce': challenge['nonce'], 'iv': encode(iv),
            'key': encode(public.encrypt(aes, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))),
            'ciphertext': encode(AESGCM(aes).encrypt(iv, payload, challenge['nonce'].encode()))}


class ReaderTests(unittest.TestCase):
    def setUp(self):
        for p in gads.KEY_DIR.glob('*') if gads.KEY_DIR.exists() else []:
            p.unlink()
        self.google = FakeGoogle()
        server.TRANSPORT['send'] = self.google

    def test_key_fields_kept_and_token_uri_never_used(self):
        record = gads.parse_record({'mcc': '1234567890', 'key': KEY})
        self.assertEqual(set(record['key']), {'type', 'client_email', 'private_key_id', 'private_key'})
        store()
        server.dispatch(f'/v1/{SOURCE}/status')
        self.assertTrue(all('evil' not in c[1] for c in self.google.calls))

    def test_routes_are_a_fixed_list(self):
        store()
        bad = [f'/v1/{SOURCE}/mutate', f'/v1/{SOURCE}/costs?account=1&from=2026-11-01&to=2026-11-02',
               f'/v1/{SOURCE}/costs?account=2222222222&from=2026-10-01&to=2026-11-15',
               f'/v1/{SOURCE}/accounts?query=SELECT', '/v1/legacy/status', f'/v1/{SOURCE}/status?revision=x',
               f'/v1/{SOURCE}/costs?account=2222222222&account=2&from=2026-11-01&to=2026-11-02',
               f'//evil/v1/{SOURCE}/status', f'/v1/{SOURCE}%2Fstatus']
        for target in bad:
            with self.subTest(target=target), self.assertRaises(gads.GoogleError):
                server.dispatch(target)

    def test_accounts_and_costs_read_only_paged_and_no_secret(self):
        store()
        accounts = server.dispatch(f'/v1/{SOURCE}/accounts')
        self.assertEqual([a['customer_id'] for a in accounts['data']], ['1234567890', '2222222222'])
        end = date.today()
        costs = server.dispatch(f'/v1/{SOURCE}/costs?account=2222222222&from={end - timedelta(days=3)}&to={end}')
        self.assertEqual([(r['date'], r['cost_micros']) for r in costs['data']], [('2026-11-01', '12500000'), ('2026-11-02', '0')])
        self.assertEqual(costs['account']['currency'], 'PHP')
        blob = json.dumps([accounts, costs])
        self.assertNotIn('PRIVATE KEY', blob)
        self.assertNotIn('ya29', blob)
        self.assertTrue(all(c[0] == 'POST' and (c[1] == gads.TOKEN_URL or c[1].endswith('googleAds:search')) for c in self.google.calls))

    def test_cost_of_an_account_outside_the_mcc_is_refused(self):
        store()
        end = date.today()
        with self.assertRaises(gads.GoogleError) as caught:
            server.dispatch(f'/v1/{SOURCE}/costs?account=3333333333&from={end}&to={end}')
        self.assertEqual(caught.exception.code, 'permission')

    def test_only_read_only_role_is_accepted(self):
        store()
        for role, code in [('ADMIN', 'not_read_only'), ('STANDARD', 'not_read_only'), (None, 'permission')]:
            self.google.role = role
            if role is None:
                self.google.fail[gads.Q_ACCESS] = (200, {}, b'{"results": []}')
            with self.subTest(role=role), self.assertRaises(gads.GoogleError) as caught:
                server.dispatch(f'/v1/{SOURCE}/status')
            self.assertEqual(caught.exception.code, code)

    def test_revision_mismatch_and_missing_key(self):
        with self.assertRaises(gads.GoogleError) as caught:
            server.dispatch(f'/v1/{SOURCE}/status')
        self.assertEqual(caught.exception.code, 'not_configured')
        store()
        with self.assertRaises(gads.GoogleError) as caught:
            server.dispatch(f'/v1/{SOURCE}/status?revision={"0" * 64}')
        self.assertEqual(caught.exception.code, 'revision')

    def test_quota_and_unapproved_project_are_reported(self):
        store()
        self.google.fail[gads.Q_ACCESS] = (403, {}, json.dumps({'error': {'status': 'PERMISSION_DENIED', 'details': [{'errors': [{'errorCode': {'authorizationError': 'CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION'}}]}]}}).encode())
        with self.assertRaises(gads.GoogleError) as caught:
            server.dispatch(f'/v1/{SOURCE}/status')
        self.assertEqual(caught.exception.code, 'not_approved')

    def test_service_account_not_added_to_mcc_is_an_access_problem_not_a_bad_key(self):
        # Real Google reply when the key signs in but its email was never added to the MCC.
        store()
        self.google.fail[gads.Q_ACCESS] = (401, {}, json.dumps({'error': {'code': 401, 'status': 'UNAUTHENTICATED', 'details': [{'errors': [{'errorCode': {'authenticationError': 'NOT_ADS_USER'}}]}]}}).encode())
        with self.assertRaises(gads.GoogleError) as caught:
            server.dispatch(f'/v1/{SOURCE}/status')
        self.assertEqual(caught.exception.code, 'permission')
        self.assertEqual(gads.classify(401, {'error': {'status': 'UNAUTHENTICATED'}}), 'token')  # a truly bad credential stays 'token'

    def test_one_key_reads_any_mcc_that_granted_it_read_only(self):
        # ADR-0096: several MCCs per Team share the one key; the MCC comes with each read.
        store()
        status = server.dispatch(f'/v1/{SOURCE}/status?mcc=5555555555')
        self.assertEqual((status['mcc'], status['identity']), ('5555555555', EMAIL))
        accounts = server.dispatch(f'/v1/{SOURCE}/accounts?mcc=5555555555')['data']
        self.assertEqual([a['customer_id'] for a in accounts if not a['manager']], ['3333333333'])
        self.google.logins.clear()
        server.dispatch(f'/v1/{SOURCE}/costs?mcc=5555555555&account=3333333333&from=2026-11-01&to=2026-11-02')
        self.assertEqual(set(self.google.logins), {'5555555555'})
        with self.assertRaises(gads.GoogleError) as caught:  # an account of the first MCC is not under the second
            server.dispatch(f'/v1/{SOURCE}/costs?mcc=5555555555&account=2222222222&from=2026-11-01&to=2026-11-02')
        self.assertEqual(caught.exception.code, 'permission')
        with self.assertRaises(gads.GoogleError) as caught:  # an MCC that never added the email
            server.dispatch(f'/v1/{SOURCE}/status?mcc=7777777777')
        self.assertEqual(caught.exception.code, 'permission')
        self.assertEqual(server.dispatch(f'/v1/{SOURCE}/status')['mcc'], '1234567890')  # no mcc: the one saved with the key
        for bad in ['mcc=12345', 'mcc=abcdefghij']:
            with self.assertRaises(gads.GoogleError):
                server.dispatch(f'/v1/{SOURCE}/status?{bad}')

    def test_rotate_keeps_previous_and_restore_swaps(self):
        config = server.Configuration()
        first = config.rotate(ACTOR, envelope(config, json.dumps(KEY)), SOURCE)
        self.assertEqual((first['configured'], first['mcc'], first['identity']), (True, '1234567890', EMAIL))
        self.assertNotIn('PRIVATE', json.dumps(first))
        config.rotated.clear()
        other = dict(KEY, private_key_id='b' * 40)
        second = config.rotate(ACTOR, envelope(config, json.dumps(other)), SOURCE)
        self.assertTrue(second['previous']['configured'])
        self.assertNotEqual(first['revision'], second['revision'])
        config.rotated.clear()
        back = config.restore(ACTOR, SOURCE)
        self.assertEqual(back['revision'], first['revision'])
        self.assertEqual(back['previous']['revision'], second['revision'])
        self.assertEqual(oct((gads.KEY_DIR / SOURCE).stat().st_mode & 0o777)[-3:], '600' if os.name != 'nt' else oct((gads.KEY_DIR / SOURCE).stat().st_mode & 0o777)[-3:])
        removed = config.remove(ACTOR, SOURCE)
        self.assertFalse(removed['configured'] or removed['previous']['configured'])

    def test_rotate_refuses_bad_key_wrong_role_and_replay(self):
        config = server.Configuration()
        with self.assertRaises(gads.GoogleError):
            config.rotate(ACTOR, envelope(config, json.dumps(dict(KEY, type='authorized_user'))), SOURCE)
        with self.assertRaises(gads.GoogleError):
            config.rotate(ACTOR, envelope(config, json.dumps(KEY), mcc='12345'), SOURCE)
        self.google.role = 'ADMIN'
        sealed = envelope(config, json.dumps(KEY))
        with self.assertRaises(gads.GoogleError) as caught:
            config.rotate(ACTOR, sealed, SOURCE)
        self.assertEqual(caught.exception.code, 'not_read_only')
        self.assertFalse((gads.KEY_DIR / SOURCE).exists())
        with self.assertRaises(gads.GoogleError) as caught:
            config.rotate(ACTOR, sealed, SOURCE)  # a nonce is single-use
        self.assertEqual(caught.exception.code, 'revision')

    def test_configuration_dispatch_shapes(self):
        config = server.Configuration()
        for target, body in [('/configuration/status', {'actor': ACTOR}), ('/configuration/status', {'actor': 'x', 'source': SOURCE}),
                             ('/configuration/status', {'actor': ACTOR, 'source': 'legacy'}), ('/configuration/run', {'actor': ACTOR, 'source': SOURCE})]:
            with self.subTest(target=target, body=body), self.assertRaises(gads.GoogleError):
                config.dispatch(target, body)
        self.assertFalse(config.dispatch('/configuration/status', {'actor': ACTOR, 'source': SOURCE})['configured'])


if __name__ == '__main__':
    unittest.main()


class SheetTests(unittest.TestCase):
    """ADR-0119 (user 01/12/2026): the company order Sheet is read with the Team's service account, read-only."""
    ID = '1dSvudM6wxB7I5IcKQElebYa4TQE7De39hWU2JkgBbA8'

    def setUp(self):
        for p in gads.KEY_DIR.glob('*') if gads.KEY_DIR.exists() else []:
            p.unlink()
        self.google = FakeGoogle()
        server.TRANSPORT['send'] = self.google
        store()

    def test_reads_one_tab_by_gid_with_the_read_only_scope_and_no_ads_call(self):
        result = server.dispatch(f'/v1/{SOURCE}/sheet?id={self.ID}&gid=0')
        self.assertEqual((result['title'], result['tab']), ('T12 EDU', 'Data gốc'))
        self.assertEqual(result['rows'], [['2026-12-01 05:09:13', 'Khach', '639000110050'], []])
        self.assertEqual(self.google.scopes, [gads.SHEETS_SCOPE])
        self.assertFalse(any('googleads' in c[1] for c in self.google.calls))
        self.assertNotIn('ya29', json.dumps(result))

    def test_bad_ids_and_missing_tab_are_refused(self):
        for target in [f'/v1/{SOURCE}/sheet?id=short&gid=0', f'/v1/{SOURCE}/sheet?id={self.ID}&gid=x',
                       f'/v1/{SOURCE}/sheet?id={self.ID}', f'/v1/{SOURCE}/sheet?id={self.ID}/values&gid=0']:
            with self.subTest(target=target), self.assertRaises(gads.GoogleError):
                server.dispatch(target)
        with self.assertRaises(gads.GoogleError) as e:
            server.dispatch(f'/v1/{SOURCE}/sheet?id={self.ID}&gid=99')
        self.assertEqual(e.exception.code, 'sheet_not_found')

    def test_a_sheet_not_shared_with_the_service_account_says_so(self):
        with self.assertRaises(gads.GoogleError) as e:
            server.dispatch(f'/v1/{SOURCE}/sheet?id={"NOSHARE" + "x" * 20}&gid=0')
        self.assertEqual(e.exception.code, 'sheet_permission')

    def test_sheets_api_turned_off_says_so_not_share_it(self):
        # 02/12/2026: the Sheet was shared but the key's Cloud project had the Sheets API off.
        with self.assertRaises(gads.GoogleError) as e:
            server.dispatch(f'/v1/{SOURCE}/sheet?id={"APIOFF" + "x" * 20}&gid=0')
        self.assertEqual(e.exception.code, 'sheet_api_disabled')

    def test_sheet_transport_is_get_only(self):
        from unittest.mock import patch
        with patch('gads.build_opener', side_effect=AssertionError('network')):
            for method, body in [('POST', b'{}'), ('PUT', b'{}'), ('GET', b'x')]:
                with self.subTest(method=method), self.assertRaises(gads.GoogleError):
                    gads.https_transport(method, gads.SHEETS_HOST + self.ID + '/values:batchUpdate', {}, body, 5)
            # ADR-0115: even a GET goes only to the Sheet itself or one values range.
            for url in [gads.SHEETS_HOST + self.ID + '/values:batchGet?x=1', gads.SHEETS_HOST + self.ID + '/values/A1:append?x=1',
                        gads.SHEETS_HOST + self.ID + ':getByDataFilter?x=1', 'https://www.googleapis.com/drive/v3/files?x=1',
                        gads.SHEETS_HOST + 'short?x=1']:
                with self.subTest(url=url), self.assertRaises(gads.GoogleError):
                    gads.https_transport('GET', url, {}, None, 5)


class ReadOnlyTransportTests(unittest.TestCase):
    """ADR-0115: only googleAds:search and the token exchange can leave the reader; never a mutate."""

    def test_mutate_and_other_methods_are_refused_before_any_network(self):
        from unittest.mock import patch
        base = f'{gads.API_HOST}/{gads.API_VERSION}/customers/1234567890'
        with patch('gads.build_opener', side_effect=AssertionError('network')):
            for method, url in [('POST', base + '/campaigns:mutate'), ('POST', base + '/googleAds:mutate'),
                                ('POST', base + '/campaignBudgets:mutate'), ('GET', base + '/googleAds:search'),
                                ('DELETE', base + '/googleAds:search'), ('POST', base + '/offlineUserDataJobs:create')]:
                with self.subTest(method=method, url=url), self.assertRaises(gads.GoogleError):
                    gads.https_transport(method, url, {}, b'{}', 5)
