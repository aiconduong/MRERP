import json
import time
import unittest
from datetime import datetime, timezone
from unittest.mock import patch, Mock
import server
from meta import MetaError

REV = 'a' * 64
TOKEN = 'FAKE-ONLY-COST-GROUP-TOKEN'
TARGET = '/v1/legacy/cost-group?accounts=act_1,act_2&from=2026-11-12&to=2026-11-12&revision=' + REV


class CostGroupTests(unittest.TestCase):
    def setUp(self):
        self.stack = []
        for target, kwargs in [('meta.datetime', {}), ('server.token_value', {'return_value': TOKEN}),
                               ('server.revision', {'return_value': REV}), ('server.MetaClient', {})]:
            p = patch(target, **kwargs); value = p.start(); self.addCleanup(p.stop); self.stack.append(value)
        self.stack[0].now.return_value = datetime(2026, 11, 13, tzinfo=timezone.utc)
        self.client = self.stack[3].return_value
        self.client.deadline = time.monotonic() + 500
        self.client.metrics = {'requests': 6, 'permission_requests': 2}
        self.client.get.side_effect = self.read

    def read(self, path, params):
        account = path.split('/')[0]
        if '/' not in path:
            return {'id': account[4:], 'name': 'QA', 'currency': 'USD', 'timezone_name': 'UTC', 'secret': TOKEN}
        row = {'account_id': account[4:], 'campaign_id': '9', 'campaign_name': 'QA',
               'date_start': '2026-11-12', 'date_stop': '2026-11-12', 'spend': '1.123456', 'account_currency': 'USD', 'secret': TOKEN}
        return {'data': [row]}

    def test_exact_fields_and_fresh_checks_at_both_ends(self):
        result = server.dispatch(TARGET)
        self.assertTrue(result['complete'])
        self.assertEqual(self.client.verify_read_only.call_count, 2)
        self.assertEqual(self.client.get.call_count, 4)
        self.assertNotIn(TOKEN, json.dumps(result))
        self.assertEqual(result['accounts']['act_1']['data'][0]['spend'], '1.123456')
        for call in self.client.get.call_args_list:
            self.assertNotIn('actions', call.args[1]['fields'])

    def test_paging_does_not_repeat_metadata_and_never_follows_next_url(self):
        def read(path, params):
            raw = self.read(path, params)
            if path == 'act_1/insights' and 'after' not in params:
                raw['paging'] = {'next': 'https://evil.test', 'cursors': {'after': 'opaque'}}
            return raw
        self.client.get.side_effect = read
        result = server.dispatch(TARGET)
        self.assertEqual(result['accounts']['act_1']['pages'], 2)
        self.assertEqual(len(result['accounts']['act_1']['data']), 2)
        self.assertEqual(self.client.get.call_count, 5)
        self.assertEqual(sum(c.args[0] == 'act_1' for c in self.client.get.call_args_list), 1)

    def test_missing_initial_permission_never_reads_data(self):
        self.client.verify_read_only.side_effect = MetaError('permission')
        with self.assertRaises(MetaError): server.dispatch(TARGET)
        self.client.get.assert_not_called()

    def test_revoked_final_permission_rejects_entire_group(self):
        self.client.verify_read_only.side_effect = [None, MetaError('permission')]
        with self.assertRaises(MetaError): server.dispatch(TARGET)

    def test_revision_change_rejects_group(self):
        self.stack[2].side_effect = [REV, REV, 'b' * 64]
        with self.assertRaises(MetaError) as exc: server.dispatch(TARGET)
        self.assertEqual(exc.exception.code, 'revision')

    def test_partial_page_and_duplicate_cursor_never_return_partial_account(self):
        def read(path, params):
            raw = self.read(path, params)
            if path == 'act_1/insights':
                raw['paging'] = {'next': 'ignored', 'cursors': {'after': 'same'}}
            return raw
        self.client.get.side_effect = read
        result = server.dispatch(TARGET)
        self.assertEqual(result['accounts']['act_1'], {'error': 'invalid_data'})
        self.assertEqual(len(result['accounts']['act_2']['data']), 1)

    def test_currency_or_account_mismatch_isolated_without_partial_rows(self):
        for field, value in [('account_currency', 'PHP'), ('account_id', '3')]:
            def read(path, params):
                raw = self.read(path, params)
                if path == 'act_1/insights': raw['data'][0][field] = value
                return raw
            self.client.get.side_effect = read
            self.assertEqual(server.dispatch(TARGET)['accounts']['act_1'], {'error': 'invalid_data'})

    def test_cooldown_and_timeout_are_not_swallowed(self):
        for code in ['rate_limit', 'timeout', 'token', 'permission']:
            self.client.get.side_effect = MetaError(code, 900)
            with self.assertRaises(MetaError) as exc: server.dispatch(TARGET)
            self.assertEqual(exc.exception.code, code)
            self.assertEqual(exc.exception.retry_after, 900)

    def test_group_size_budget_retries_singly_instead_of_skipping_valid_account(self):
        with patch('cost_group.MAX_RESULT_BYTES',1),self.assertRaises(MetaError) as exc:
            server.dispatch(TARGET)
        self.assertEqual(exc.exception.code,'timeout')

    def test_closed_period_and_query_expansion_rejected_before_source(self):
        for target in [TARGET + '&fields=actions', TARGET + '&metric=website_registration',
                       TARGET + '&cursor=abc', TARGET + '&method=POST',
                       TARGET.replace('act_1,act_2', 'act_1,act_1'),
                       TARGET.replace('act_1,act_2', 'act_1,act_2,act_3,act_4'),
                       TARGET.replace('2026-11-12', '2026-10-12')]:
            with self.subTest(target=target), self.assertRaises(MetaError): server.dispatch(target)
        self.client.get.assert_not_called()
