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
        for code in ['rate_limit', 'timeout', 'token']:
            self.client.get.side_effect = MetaError(code, 900)
            with self.assertRaises(MetaError) as exc: server.dispatch(TARGET)
            self.assertEqual(exc.exception.code, code)
            self.assertEqual(exc.exception.retry_after, 900)

    def test_one_account_without_permission_is_isolated(self):
        # ADR-0080: a 403 on one account must not block the other accounts of the group.
        def read(path, params):
            if path.startswith('act_1'): raise MetaError('permission')
            return self.read(path, params)
        self.client.get.side_effect = read
        result = server.dispatch(TARGET)
        self.assertEqual(result['accounts']['act_1'], {'error': 'permission'})
        self.assertIn('data', result['accounts']['act_2'])
        self.client.verify_read_only.assert_called()

    def test_token_wide_permission_loss_still_fails_the_group(self):
        self.client.verify_read_only.side_effect = [None, MetaError('permission')]
        with self.assertRaises(MetaError) as exc: server.dispatch(TARGET)
        self.assertEqual(exc.exception.code, 'permission')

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


class CostRunTests(unittest.TestCase):
    """ADR-0078: ads_read and account metadata once per scheduled run."""
    def setUp(self):
        import cost_run
        self.cost_run = cost_run
        cost_run._RUNS.clear()
        self.addCleanup(cost_run._RUNS.clear)
        self.stack = []
        for target, kwargs in [('meta.datetime', {}), ('server.token_value', {'return_value': TOKEN}),
                               ('server.revision', {'return_value': REV}), ('server.MetaClient', {})]:
            p = patch(target, **kwargs); value = p.start(); self.addCleanup(p.stop); self.stack.append(value)
        self.stack[0].now.return_value = datetime(2026, 11, 13, tzinfo=timezone.utc)
        self.client = self.stack[3].return_value
        self.client.deadline = time.monotonic() + 500
        self.client.metrics = {'requests': 2, 'permission_requests': 1}
        self.client.pages.return_value = iter([
            {'id': 'act_1', 'name': 'QA1', 'currency': 'USD', 'timezone_name': 'UTC', 'secret': TOKEN},
            {'id': 'act_2', 'name': 'QA2', 'currency': 'USD', 'timezone_name': 'UTC'}])
        self.client.get.side_effect = CostGroupTests.read.__get__(self)

    def begin(self):
        return server.dispatch('/v1/legacy/cost-run?revision=' + REV)

    def test_run_verifies_once_and_lists_metadata_without_secret(self):
        result = self.begin()
        self.assertRegex(result['run'], r'^[a-f0-9]{32}$')
        self.assertEqual(result['accounts'], 2)
        self.assertEqual(self.client.verify_read_only.call_count, 1)
        self.client.pages.assert_called_once_with('me/adaccounts', {'fields': 'id,name,currency,timezone_name'})
        self.assertNotIn(TOKEN, json.dumps(result))
        self.assertNotIn(TOKEN, json.dumps(self.cost_run._RUNS))

    def test_group_in_run_reads_only_insights(self):
        run = self.begin()['run']
        self.client.reset_mock()
        result = server.dispatch(TARGET + '&run=' + run)
        self.assertTrue(result['complete'])
        self.client.verify_read_only.assert_not_called()
        self.assertEqual([c.args[0] for c in self.client.get.call_args_list], ['act_1/insights', 'act_2/insights'])
        self.assertEqual(result['accounts']['act_2']['account']['name'], 'QA2')
        self.assertTrue(self.client._read_verified)

    def test_account_missing_from_listing_keeps_metadata_get(self):
        self.client.pages.return_value = iter([{'id': 'act_1', 'name': 'QA1', 'currency': 'USD', 'timezone_name': 'UTC'}])
        run = self.begin()['run']
        self.client.reset_mock()
        server.dispatch(TARGET + '&run=' + run)
        self.assertEqual([c.args[0] for c in self.client.get.call_args_list], ['act_1/insights', 'act_2', 'act_2/insights'])

    def test_unknown_expired_or_other_revision_run_never_reads(self):
        run = self.begin()['run']
        self.client.reset_mock()
        for target, change in [('f' * 32, None), (run, 'expire'), (run, 'revision')]:
            if change == 'expire': self.cost_run._RUNS[run]['expires'] = 0
            if change == 'revision':
                run = self.begin()['run']; self.cost_run._RUNS[run]['revision'] = 'b' * 64; target = run
                self.client.reset_mock()
            with self.subTest(change=change), self.assertRaises(MetaError) as exc:
                server.dispatch(TARGET + '&run=' + target)
            self.assertEqual(exc.exception.code, 'run')
        self.client.get.assert_not_called()

    def test_revision_change_mid_run_still_rejects_group(self):
        run = self.begin()['run']
        self.stack[2].side_effect = [REV, REV, 'b' * 64]
        with self.assertRaises(MetaError) as exc: server.dispatch(TARGET + '&run=' + run)
        self.assertEqual(exc.exception.code, 'revision')

    def test_malformed_listing_or_query_rejected(self):
        self.client.pages.return_value = iter([{'id': '1', 'name': 'x', 'currency': 'USD', 'timezone_name': 'UTC'}])
        with self.assertRaises(MetaError): self.begin()
        self.assertFalse(self.cost_run._RUNS)
        for target in ['/v1/legacy/cost-run', '/v1/legacy/cost-run?revision=' + REV + '&accounts=act_1',
                       TARGET + '&run=xyz', TARGET + '&run=' + 'A' * 32]:
            with self.subTest(target=target), self.assertRaises(MetaError): server.dispatch(target)

    def test_run_store_is_bounded(self):
        for _ in range(self.cost_run.MAX_RUNS + 3):
            self.client.pages.return_value = iter([])
            self.begin()
        self.assertEqual(len(self.cost_run._RUNS), self.cost_run.MAX_RUNS)

    def test_closed_period_still_rejected_with_run(self):
        run = self.begin()['run']
        self.client.reset_mock()
        with self.assertRaises(MetaError) as exc:
            server.dispatch(TARGET.replace('2026-11-12', '2026-10-12') + '&run=' + run)
        self.assertEqual(exc.exception.code, 'period_closed')
        self.client.get.assert_not_called()

    def test_concurrent_runs_are_isolated_and_bounded(self):
        import threading
        ids, errors = [], []
        def worker():
            try:
                ids.append(self.cost_run.begin(self.client, TOKEN, REV)['run'])
            except Exception as exc:  # pragma: no cover - surfaced below
                errors.append(exc)
        self.client.pages.side_effect = lambda *a: iter([{'id': 'act_1', 'name': 'x', 'currency': 'USD', 'timezone_name': 'UTC'}])
        threads = [threading.Thread(target=worker) for _ in range(20)]
        for t in threads: t.start()
        for t in threads: t.join()
        self.assertFalse(errors)
        self.assertEqual(len(set(ids)), 20)
        self.assertLessEqual(len(self.cost_run._RUNS), self.cost_run.MAX_RUNS)

    def test_run_lookup_rejects_other_revision(self):
        run = self.begin()['run']
        with self.assertRaises(MetaError) as exc:
            self.cost_run.lookup(run, 'b' * 64)
        self.assertEqual(exc.exception.code, 'run')
