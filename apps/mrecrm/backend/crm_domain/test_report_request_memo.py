"""26/11/2026 ("Làm tiếp", rebuild after a new order): one product tab read builds two cache keys (the tab and the
shared Team base) and loaded the Team catalog five times. Inside one report read (one database snapshot) those
read-only lookups now run once; a later read still sees every change."""
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4
from django.core.cache import cache
from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.response import Response
from .models import ProductReference, WebcakeReportBinding, WebcakeReportOrder, WebcakeSourceOrder
from .product_mapping import load_catalog
from .report_cache import cached_report
from .report_snapshot import report_snapshot


class CatalogMemoTests(TestCase):
    def setUp(self):
        self.team = str(uuid4())
        ProductReference.objects.create(team_uuid=self.team, name='ALPHA', name_key='alpha')

    def test_one_report_read_loads_the_catalog_once(self):
        with report_snapshot():
            with CaptureQueriesContext(connection) as queries:
                first, second = load_catalog(self.team), load_catalog(self.team)
        self.assertIs(first, second)
        self.assertEqual(sum('productreference' in q['sql'] for q in queries.captured_queries), 1)

    def test_teams_never_share_and_a_new_product_shows_in_the_next_read(self):
        other = str(uuid4())
        with report_snapshot():
            self.assertEqual([p['name'] for p in load_catalog(self.team)], ['ALPHA'])
            self.assertEqual(load_catalog(other), [])
        ProductReference.objects.create(team_uuid=self.team, name='BETA', name_key='beta')
        with report_snapshot():
            self.assertEqual(sorted(p['name'] for p in load_catalog(self.team)), ['ALPHA', 'BETA'])
        self.assertEqual(len(load_catalog(self.team)), 2)  # outside a report read nothing is remembered

    def test_a_failed_read_keeps_nothing_and_a_new_alias_shows_next_time(self):
        """A long-running worker process (gunicorn, report-warmer) never keeps an old catalog, even after an error."""
        with self.assertRaises(RuntimeError), report_snapshot():
            load_catalog(self.team)
            raise RuntimeError('report failed midway')
        product = ProductReference.objects.get(team_uuid=self.team)
        product.aliases = ['FIRST BOOK']
        product.version += 1
        product.save()
        with report_snapshot():
            self.assertEqual(load_catalog(self.team)[0]['aliases'], ['ALPHA', 'FIRST BOOK'])


@override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'}})
class NestedKeyMemoTests(TestCase):
    def setUp(self):
        cache.clear()
        now, self.day = timezone.now(), date(2026, 11, 20)
        self.team = str(uuid4())
        self.binding = WebcakeReportBinding.objects.create(organization_id='o', page_id=uuid4(), employee_uuid=uuid4(),
            team_uuid=self.team, employee_code='A', date_from=self.day, new_orders_from=now, price_mode='source', currency='PHP')
        self.add_order('1')
        self.calls = []

    def add_order(self, name, amount='799'):
        now = timezone.now()
        source = WebcakeSourceOrder.objects.create(organization_id='o', source_id=uuid4(), source_created_at=now,
            source_updated_at=now, last_seen_at=now, details={'normalized': {'version': 3, 'shipping': '80'}})
        return WebcakeReportOrder.objects.create(source=source, binding=self.binding, date=self.day, state='accepted',
            reason='', amount=Decimal(amount), currency='PHP', business_hash=name)

    def request(self, path, params):
        ctx = {'role': 'ceo', 'employee_uuid': 'e1', 'team_read_access': True, 'teams': [{'uuid': self.team}],
               'employees': []}
        return SimpleNamespace(auth=ctx, query_params=params, path=path, headers={},
                               get_full_path=lambda: path + '?x')

    def reader(self):
        """The product endpoint shape: the tab's cached read builds the shared Team base inside it."""
        @cached_report(ttl=600, shared=True)
        def base(_view, request):
            self.calls.append('base')
            return Response({'orders': WebcakeReportOrder.objects.count()})

        @cached_report(ttl=600, shared=True)
        def tab(_view, request):
            self.calls.append('tab')
            inner = self.request('/api/v1/crm/reports/products/_team_base/', {**request.query_params, 'view': 'product_day'})
            return Response({'base': base(None, inner).data, 'employee': request.query_params.get('employee')})
        return tab

    def params(self, **extra):
        return {'team': self.team, 'from': '2026-11-20', 'to': '2026-11-20', 'report_source': 'facebook_sheet', **extra}

    def test_the_sales_rows_are_fingerprinted_once_per_tab_read(self):
        read = self.reader()
        with CaptureQueriesContext(connection) as queries:
            read(None, self.request('/api/v1/crm/reports/products/', self.params()))
        order_reads = [q for q in queries.captured_queries
                       if 'webcakereportorder' in q['sql'] and '"revision"' in q['sql']]
        self.assertEqual(len(order_reads), 1)
        self.assertEqual(self.calls, ['tab', 'base'])

    def test_a_new_order_still_rebuilds_both_the_tab_and_the_base(self):
        read = self.reader()
        first = read(None, self.request('/api/v1/crm/reports/products/', self.params()))
        again = read(None, self.request('/api/v1/crm/reports/products/', self.params()))
        self.assertEqual((first.data, again.data, self.calls), (again.data, first.data, ['tab', 'base']))
        self.add_order('2')
        fresh = read(None, self.request('/api/v1/crm/reports/products/', self.params()))
        self.assertEqual(fresh.data['base'], {'orders': 2})
        self.assertEqual(self.calls, ['tab', 'base', 'tab', 'base'])
        changed = WebcakeReportOrder.objects.get(business_hash='1')
        WebcakeReportOrder.objects.filter(pk=changed.pk).update(amount=Decimal('1'))
        read(None, self.request('/api/v1/crm/reports/products/', self.params()))
        self.assertEqual(len(self.calls), 6)

    def test_another_period_in_the_same_read_is_not_reused(self):
        @cached_report(ttl=600, shared=True)
        def base(_view, request):
            self.calls.append(request.query_params['from'])
            return Response({'n': len(self.calls)})
        with report_snapshot():
            base(None, self.request('/api/v1/crm/reports/products/_team_base/', self.params()))
            base(None, self.request('/api/v1/crm/reports/products/_team_base/', self.params(**{'from': '2026-11-19'})))
            base(None, self.request('/api/v1/crm/reports/products/_team_base/', self.params()))
        self.assertEqual(self.calls, ['2026-11-20', '2026-11-19'])
