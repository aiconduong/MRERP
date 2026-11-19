import json
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
import meta
import server
from meta import MetaError

REV = 'a' * 64
TOKEN = 'FAKE-ONLY-SOURCE-INFO-TOKEN'
TARGET = '/v1/legacy/source-info?revision=' + REV


class SourceInfoTests(unittest.TestCase):
    def setUp(self):
        self.stack = []
        for target, kwargs in [('meta.datetime', {}), ('server.token_value', {'return_value': TOKEN}),
                               ('server.revision', {'return_value': REV}), ('server.MetaClient', {})]:
            p = patch(target, **kwargs); value = p.start(); self.addCleanup(p.stop); self.stack.append(value)
        self.stack[0].now.return_value = datetime(2026, 11, 14, tzinfo=timezone.utc)
        self.client = self.stack[3].return_value
        self.client.metrics = {'requests': 4}
        self.client.granted = ['ads_read', 'business_management']
        self.client.get.side_effect = lambda path, params: {'me': {'id': '122129416923024771', 'name': 'EDU'},
                                                            'app': {'id': '1287450093312214', 'name': 'MRE CRM Reader'}}[path]
        self.system_users = [{'id': '122129416923024771'}]
        self.accounts = [
            {'id': 'act_2500020573817652', 'name': 'MR - EDU 110', 'currency': 'USD', 'account_status': 1, 'timezone_name': 'Asia/Ho_Chi_Minh',
             'business': {'id': '1029384756', 'name': 'MR ECOM BM'}, 'secret': TOKEN},
            {'id': 'act_1831646914848749', 'name': 'MR - EDU 115', 'currency': 'USD', 'account_status': 2, 'timezone_name': 'America/Los_Angeles'}]
        self.client.pages.side_effect = lambda path, params: iter(self.system_users if path.endswith('/system_users') else self.accounts)

    def test_describes_identity_app_permissions_and_accounts_without_token(self):
        result = server.dispatch(TARGET)
        self.assertEqual(result['identity'], {'id': '122129416923024771', 'name': 'EDU', 'kind': 'system_user'})
        self.assertEqual(result['app'], {'id': '1287450093312214', 'name': 'MRE CRM Reader'})
        self.assertEqual(result['permissions'], ['ads_read', 'business_management'])
        self.assertEqual([a['id'] for a in result['accounts']], ['act_2500020573817652', 'act_1831646914848749'])
        self.assertEqual(result['accounts'][0]['business'], {'id': '1029384756', 'name': 'MR ECOM BM'})
        self.assertIsNone(result['accounts'][1]['business'])
        self.assertEqual(result['accounts'][1]['timezone_name'], 'America/Los_Angeles')
        self.assertNotIn(TOKEN, json.dumps(result))
        self.assertNotIn('secret', json.dumps(result))
        self.client.verify_read_only.assert_called_once()
        self.assertEqual([c.args for c in self.client.pages.call_args_list],
                         [('me/adaccounts', {'fields': 'id,name,account_status,currency,timezone_name,business{id,name}'}),
                          ('1029384756/system_users', {'fields': 'id'})])

    def test_read_only_token_without_business_access_still_lists_accounts(self):
        # Meta refuses business{} for a token with ads_read only (error 100 -> invalid_data).
        def pages(path, params):
            if 'business' in params['fields']:
                raise MetaError('invalid_data')
            return iter([{k: v for k, v in a.items() if k != 'business'} for a in self.accounts])
        self.client.pages.side_effect = pages
        result = server.dispatch(TARGET)
        self.assertEqual([a['id'] for a in result['accounts']], ['act_2500020573817652', 'act_1831646914848749'])
        self.assertTrue(all(a['business'] is None for a in result['accounts']))
        self.assertIsNone(result['identity']['kind'])  # no Business Manager to look in

    def test_identity_kind_user_or_unknown(self):
        self.system_users = [{'id': '999'}]
        self.assertEqual(server.dispatch(TARGET)['identity']['kind'], 'user')
        def denied(path, params):
            if path.endswith('/system_users'): raise MetaError('permission')
            return iter(self.accounts)
        self.client.pages.side_effect = denied
        self.assertIsNone(server.dispatch(TARGET)['identity']['kind'])

    def test_token_reflected_or_malformed_rows_rejected(self):
        for bad in [{'id': 'act_1', 'name': TOKEN, 'currency': 'USD', 'account_status': 1},
                    {'id': '1', 'name': 'x', 'currency': 'USD', 'account_status': 1},
                    {'id': 'act_1', 'name': 'x', 'currency': 'USD', 'account_status': '1'}]:
            self.accounts = [bad]
            with self.subTest(bad=bad), self.assertRaises(MetaError):
                server.dispatch(TARGET)

    def test_missing_permission_never_reads_identity(self):
        self.client.verify_read_only.side_effect = MetaError('permission')
        with self.assertRaises(MetaError):
            server.dispatch(TARGET)
        self.client.get.assert_not_called()

    def test_revision_change_rejected(self):
        self.stack[2].side_effect = [REV, 'b' * 64]
        with self.assertRaises(MetaError) as exc:
            server.dispatch(TARGET)
        self.assertEqual(exc.exception.code, 'revision')

    def test_query_expansion_rejected(self):
        for target in ['/v1/legacy/source-info', TARGET + '&fields=email', TARGET + '&account=act_1']:
            with self.subTest(target=target), self.assertRaises(MetaError):
                server.dispatch(target)


class IdentityPathTests(unittest.TestCase):
    def test_me_and_app_only_with_id_name(self):
        client = meta.MetaClient(token='fake'); client._read_verified = True
        for path, params in [('me', {'fields': 'id,name,email'}), ('app', {'fields': 'id,name,secret'}),
                             ('me', {'fields': 'id,name', 'limit': 1}), ('me/accounts', {'fields': 'id,name'})]:
            with self.subTest(path=path, params=params), self.assertRaises(MetaError):
                client.get(path, params)
