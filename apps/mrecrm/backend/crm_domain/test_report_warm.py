"""ADR-0081: shared Team-reader report cache and the warmer never cross a viewer's scope."""
from copy import deepcopy
from unittest.mock import patch
from django.core.cache import cache
from django.test import TestCase, override_settings
from . import test_cpqc, test_product_report

CpqcTests = test_cpqc.CpqcTests.__dict__
Product = test_product_report.ProductReportTests.__dict__

CACHED = dict(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'}})


@override_settings(**CACHED)
class SharedReportCacheTests(TestCase):
    snapshot = CpqcTests['snapshot']
    sheet = CpqcTests['sheet']
    preview = CpqcTests['preview']
    commit = CpqcTests['commit']
    publish = CpqcTests['publish']
    report = CpqcTests['report']
    setUp_products = Product['setUp']
    products = Product['products']

    def setUp(self):
        self.setUp_products()
        self.ctx['team_read_access'] = True
        cache.clear()

    def builds(self):
        from .product_report import report_cpqc
        return patch('crm_domain.product_report.report_cpqc', wraps=report_cpqc)

    def as_viewer(self, **changes):
        viewer = deepcopy(self.ctx)
        viewer.update(changes)
        return viewer

    def test_team_readers_with_the_same_scope_share_one_result(self):
        with self.builds() as calls:
            first = self.products().data
            built = calls.call_count
            # Same Team scope, different viewer identity and UI tab parameter.
            self.ctx.update(self.as_viewer(role='leader', employee_uuid=self.me, write_teams=[], can_read_contacts=False))
            second = self.products(tab='products').data
            self.assertEqual(calls.call_count, built)
        self.assertEqual(first, second)

    def test_restricted_ads_never_read_the_team_result(self):
        self.products()
        with self.builds() as calls:
            self.ctx.update(role='ads', team_read_access=False)
            restricted = self.products().data
            self.assertGreater(calls.call_count, 0)
        self.assertEqual(restricted['selected_employee'], self.me)

    def test_a_different_roster_or_history_window_is_a_different_key(self):
        self.products()
        with self.builds() as calls:
            self.ctx['performance_employees'] = [*self.ctx.get('performance_employees', self.ctx['employees']),
                                                 {**self.ctx['employees'][0], 'uuid': '00000000-0000-4000-8000-000000000099', 'code': 'QA-X'}]
            self.products()
            self.assertGreater(calls.call_count, 0)

    def test_team_outside_scope_is_refused_before_any_cached_result(self):
        self.products()
        self.ctx['teams'] = [t for t in self.ctx['teams'] if t['uuid'] != self.team]
        self.assertEqual(self.products().status_code, 403)

    def test_new_published_data_changes_the_key(self):
        self.products()
        with self.builds() as calls:
            self.snapshot('12')
            self.products(fresh=True)
            self.assertGreater(calls.call_count, 0)

    def test_warmer_rebuilds_viewed_pages_after_data_changes(self):
        from .report_warm import warm_once, TARGETS_KEY
        self.products()
        self.assertTrue(cache.get(TARGETS_KEY))
        self.snapshot('12')
        self.assertGreaterEqual(warm_once(), 1)
        with self.builds() as calls:
            warm = self.products(fresh=True)
            self.assertEqual(warm.status_code, 200)
            self.assertEqual(calls.call_count, 0)
        # Nothing changed since: the warmer does no work.
        self.assertEqual(warm_once(), 0)

    def test_warmer_drops_a_scope_that_is_no_longer_authorized(self):
        from .report_warm import warm_once, TARGETS_KEY
        self.products()
        targets = cache.get(TARGETS_KEY)
        for target in targets.values():
            ctx = cache.get('report-warm:ctx:' + target['ctx'])
            ctx['teams'] = []
            cache.set('report-warm:ctx:' + target['ctx'], ctx)
        self.snapshot('12')
        self.assertEqual(warm_once(), 0)
