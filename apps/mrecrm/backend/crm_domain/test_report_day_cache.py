from datetime import date
from unittest.mock import patch
from django.core.cache import cache
from django.test import TestCase, override_settings
from .test_cpqc import CpqcTests
from .cpqc import converted
from .employee_cpqc import scoped_rows


@override_settings(CACHES={'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'}})
class DailyReportCacheTests(TestCase):
    setUp = CpqcTests.setUp
    snapshot = CpqcTests.snapshot
    sheet = CpqcTests.sheet
    preview = CpqcTests.preview
    commit = CpqcTests.commit
    publish = CpqcTests.publish

    def prepare(self):
        cache.clear()
        self.snapshot('3.123456', day='2026-10-02')
        self.publish()

    def conversion(self):
        return converted(self.team, date(2026, 10, 1), date(2026, 10, 3), self.ctx['employees'])

    def ledger(self, **extra):
        response = self.client.get('/api/v1/crm/campaigns/cost-details/',
            {'team': self.team, 'from': '2026-10-01', 'to': '2026-10-03', **extra})
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def test_only_changed_day_is_converted_and_ledger_matches_uncached(self):
        self.prepare()
        with override_settings(CRM_REPORT_CACHE_ENABLED=False):
            expected = self.conversion()
            expected_ledger = self.ledger()
        with override_settings(CRM_REPORT_CACHE_ENABLED=True):
            self.assertEqual(self.conversion(), expected)
            self.assertEqual(self.ledger(), expected_ledger)
            self.snapshot('22.089', day='2026-10-02')
            with patch('crm_domain.employee_cpqc.scoped_rows', wraps=scoped_rows) as reads:
                changed = self.conversion()
                changed_ledger = self.ledger()
                self.assertTrue(reads.call_count)
                self.assertEqual({(c.args[2], c.args[3]) for c in reads.call_args_list},
                                 {(date(2026, 10, 2), date(2026, 10, 2))})
        with override_settings(CRM_REPORT_CACHE_ENABLED=False):
            self.assertEqual(changed, self.conversion())
            self.assertEqual(changed_ledger, self.ledger())
        self.assertEqual(changed[0][(self.me, '2026-10-01')], expected[0][(self.me, '2026-10-01')])

    def test_policy_change_for_one_day_preserves_other_day_cache(self):
        self.prepare()
        with override_settings(CRM_REPORT_CACHE_ENABLED=True):
            self.conversion()
            self.publish(**{'from': '2026-10-02', 'to': '2026-10-02',
                'rules': {**self.data['rules'], 'accounts': [{'account_id': 'act_123', 'currency': 'USD', 'rate': '27000'}]}})
            with patch('crm_domain.employee_cpqc.scoped_rows', wraps=scoped_rows) as reads:
                actual = self.conversion()
                self.assertEqual({c.args[2] for c in reads.call_args_list}, {date(2026, 10, 2)})
        with override_settings(CRM_REPORT_CACHE_ENABLED=False):
            self.assertEqual(actual, self.conversion())

    def test_fragment_cache_failure_keeps_filters_detail_and_money(self):
        self.prepare()
        with override_settings(CRM_REPORT_CACHE_ENABLED=False):
            expected = self.ledger(employee=self.me)
        with override_settings(CRM_REPORT_CACHE_ENABLED=True), patch('crm_domain.snapshot_cache.cache.get', side_effect=ConnectionError):
            self.assertEqual(self.ledger(employee=self.me), expected)
            detail = self.ledger(employee=self.me, row=expected['results'][0]['key'], signature=expected['source_signature'])
            self.assertEqual(detail['count'], 1)

    def test_roster_labels_do_not_recompute_money_but_uuid_scope_does(self):
        self.prepare()
        with override_settings(CRM_REPORT_CACHE_ENABLED=True):
            expected = self.conversion()
            for ref in self.ctx['employees']:
                ref['job_title'] = 'Changed position'
                ref['name'] = 'Changed label'
            with patch('crm_domain.employee_cpqc.scoped_rows', side_effect=AssertionError('unnecessary rebuild')):
                self.assertEqual(self.conversion(), expected)
            reduced = converted(self.team, date(2026,10,1), date(2026,10,3), [])
            self.assertFalse(reduced[0])
