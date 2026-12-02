from types import SimpleNamespace
from unittest.mock import patch
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.response import Response
from .report_cache import cached_report


@override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
class ReportCacheTests(TestCase):
    def setUp(self):
        cache.clear()
        self.calls = 0
        rates = patch('crm_domain.models.SalesExchangeRate.objects.filter')
        rates.start().return_value.order_by.return_value.values_list.return_value = []
        self.addCleanup(rates.stop)

    def request(self, actor='one', teams=('a',), expanded=True):
        return SimpleNamespace(auth={'role':'viewer', 'employee_uuid':actor, 'team_read_access':expanded,
                                     'teams':[{'uuid':t} for t in teams]}, get_full_path=lambda:'/report?day=1')

    def reader(self):
        @cached_report
        def read(view, request):
            self.calls += 1
            return Response({'teams':request.auth['teams']})
        return read

    def test_same_scope_shared_but_changed_scope_not_shared(self):
        read = self.reader()
        first = read(None, self.request())
        same = read(None, self.request(actor='two'))
        self.assertEqual(first.data, same.data)
        self.assertEqual(self.calls, 1)
        changed = read(None, self.request(teams=('b',)))
        self.assertEqual(self.calls, 2)
        self.assertNotEqual(first.data, changed.data)

    def test_legacy_own_scope_never_shared_between_people(self):
        read = self.reader()
        read(None, self.request(expanded=False))
        read(None, self.request(actor='two', expanded=False))
        self.assertEqual(self.calls, 2)

    def test_admin_and_ceo_display_claim_never_share_cached_response(self):
        for admin_first in (True, False):
            cache.clear();self.calls=0
            @cached_report
            def read(view, request):
                self.calls+=1
                return Response({'gross':request.auth.get('mkt_sales_gross') is True})
            first=self.request();first.auth['mkt_sales_gross']=admin_first
            second=self.request();second.auth['mkt_sales_gross']=not admin_first
            self.assertEqual(read(None,first).data,{'gross':admin_first})
            self.assertEqual(read(None,second).data,{'gross':not admin_first})
            self.assertEqual(read(None,first).data,{'gross':admin_first})
            self.assertEqual(self.calls,2)

    def test_cache_error_falls_back_to_scoped_reader(self):
        read = self.reader()
        with patch('crm_domain.report_cache.cache.get', side_effect=ConnectionError):
            result = read(None, self.request())
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.calls, 1)

    def test_errors_not_cached(self):
        @cached_report
        def denied(view, request):
            self.calls += 1
            return Response({'detail':'denied'}, status=403)
        # Avoid waiting on the anti-stampede lease in this failure-only test.
        with patch('crm_domain.report_cache.cache.add', return_value=True):
            for _ in range(2): self.assertEqual(denied(None,self.request()).status_code,403)
        self.assertEqual(self.calls,2)

    def test_oversized_response_is_not_kept_in_cache(self):
        @cached_report
        def large(view, request):
            self.calls += 1
            return Response({'data':'x' * (513 * 1024)})
        with patch('crm_domain.report_cache.cache.add',return_value=True):
            large(None,self.request());large(None,self.request())
        self.assertEqual(self.calls,2)

    def test_explicit_size_budget_can_cache_product_table(self):
        @cached_report(max_bytes=2 * 1024 * 1024)
        def large(view, request):
            self.calls += 1
            return Response({'data':'x' * (600 * 1024)})
        large(None,self.request());large(None,self.request())
        self.assertEqual(self.calls,1)

    def test_product_catalog_change_invalidates_only_product_view(self):
        from uuid import uuid4
        from .models import ProductReference
        team=str(uuid4())
        request=self.request(teams=(team,))
        request.query_params={'view':'product_day','team':team}
        read=self.reader()
        read(None,request);read(None,request)
        self.assertEqual(self.calls,1)
        product=ProductReference.objects.create(team_uuid=team,name='ALPHA',name_key='alpha')
        read(None,request)
        self.assertEqual(self.calls,2)
        product.aliases=['FIRST BOOK'];product.version+=1;product.save()
        read(None,request)
        self.assertEqual(self.calls,3)
        request.query_params={'view':'employee_day','team':team}
        request.get_full_path=lambda:'/report?view=employee_day'
        read(None,request)
        product.aliases=[];product.version+=1;product.save()
        read(None,request)
        self.assertEqual(self.calls,4)

    def test_product_parser_version_bypasses_old_cache_without_source_mutation(self):
        from uuid import uuid4
        team=str(uuid4());request=self.request(teams=(team,))
        request.query_params={'view':'product_day','team':team}
        read=self.reader()
        with patch('crm_domain.product_mapping.VERSION','old-parser'):
            read(None,request);read(None,request)
        self.assertEqual(self.calls,1)
        with patch('crm_domain.product_mapping.VERSION','new-parser'):
            read(None,request)
        self.assertEqual(self.calls,2)


@override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
class StaleReportTests(ReportCacheTests):
    """The product table may show the same viewer's last report while a fresh one builds."""
    def stale_reader(self, **options):
        @cached_report(**options)
        def read(view, request):
            self.calls += 1
            return Response({'call': self.calls, 'gross': request.auth.get('mkt_sales_gross') is True})
        return read

    def fresh_expired(self):
        # Simulate new data: the data-fingerprinted entry no longer matches.
        original = cache.get
        return patch('crm_domain.report_cache.cache.get',
                     side_effect=lambda key, *a: None if key.startswith('published-report:v2:') else original(key, *a))

    def test_same_scope_gets_last_report_then_fresh_header_rebuilds(self):
        read = self.stale_reader(stale_ttl=600)
        self.assertEqual(read(None, self.request()).data, {'call': 1, 'gross': False})
        with self.fresh_expired():
            stale = read(None, self.request())
            self.assertEqual(stale.data, {'call': 1, 'gross': False, 'stale_report': True})
            self.assertEqual(self.calls, 1)
            fresh_request = self.request(); fresh_request.headers = {'X-Report-Fresh': '1'}
            with patch('crm_domain.report_cache.cache.add', return_value=True):
                self.assertEqual(read(None, fresh_request).data, {'call': 2, 'gross': False})
            self.assertEqual(read(None, self.request()).data, {'call': 2, 'gross': False, 'stale_report': True})

    def test_stale_report_never_crosses_authorization_scope(self):
        read = self.stale_reader(stale_ttl=600)
        admin = self.request(); admin.auth['mkt_sales_gross'] = True
        read(None, admin)
        with self.fresh_expired(), patch('crm_domain.report_cache.cache.add', return_value=True):
            self.assertNotIn('stale_report', read(None, self.request()).data)          # 90% viewer
            self.assertNotIn('stale_report', read(None, self.request(teams=('b',))).data)
            self.assertNotIn('stale_report', read(None, self.request(actor='two', expanded=False)).data)
        self.assertEqual(self.calls, 4)

    def test_opt_in_stale_only_for_clients_that_ask(self):
        read = self.stale_reader(stale_ttl=600, stale_opt_in=True)
        read(None, self.request())
        with self.fresh_expired(), patch('crm_domain.report_cache.cache.add', return_value=True):
            self.assertNotIn('stale_report', read(None, self.request()).data)  # e.g. market report, warmer
            asking = self.request(); asking.headers = {'X-Report-Stale': '1'}
            self.assertEqual(read(None, asking).data.get('stale_report'), True)
        self.assertEqual(self.calls, 2)

    def test_default_reports_keep_no_stale_fallback(self):
        read = self.stale_reader()
        read(None, self.request())
        with self.fresh_expired(), patch('crm_domain.report_cache.cache.add', return_value=True):
            self.assertNotIn('stale_report', read(None, self.request()).data)
        self.assertEqual(self.calls, 2)
