from copy import deepcopy
from decimal import Decimal
from uuid import uuid4
from types import SimpleNamespace
from django.test import override_settings, TestCase
from .test_cpqc import CpqcTests
from .models import ProductReference, CampaignDay, WebcakeReportOrder, SheetDay
from .product_report import build_report, project
from .test_webcake_reporting import ReportSalesTests
from .sheet_metrics import summarize_report
from .product_mapping import load_catalog
from .webcake_reporting import apply_report_sales
from datetime import date
from unittest.mock import patch
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied


class ProductReportTests(TestCase):
    snapshot = CpqcTests.snapshot
    sheet = CpqcTests.sheet
    preview = CpqcTests.preview
    commit = CpqcTests.commit
    publish = CpqcTests.publish
    report = CpqcTests.report
    def setUp(self):
        CpqcTests.setUp(self)
        for e in self.ctx['employees']:
            e['job_title'] = 'Nhân sự chạy Ads'
        self.product = ProductReference.objects.create(team_uuid=self.team,name='QA',name_key='qa')
        self.publish()
        self.q = {'team':self.team,'from':'2026-10-01','to':'2026-10-31'}

    def assert_mkt_projection(self, gross, mkt):
        # 16/11/2026: Tổng hợp sản phẩm shows the same 90% sales as MKT; counts and CPQC unchanged.
        for metric in ('count', 'ad_cost'):
            self.assertEqual(gross[metric], mkt[metric])
        if gross['value'] is None:
            self.assertIsNone(mkt['value'])
        else:
            self.assertEqual(Decimal(mkt['value']), Decimal(gross['value']))

    def products(self, fresh=False, **kw):
        # The browser re-requests with X-Report-Fresh after a stale_report.
        headers = {'HTTP_X_REPORT_FRESH': '1'} if fresh else {}
        return self.client.get('/api/v1/crm/reports/products/',{**self.q,**kw},**headers)

    def test_all_totals_and_each_day_preserved_and_repeatable(self):
        before = self.report().data
        for _ in range(2):
            r = self.products()
            self.assertEqual(r.status_code,200,r.data)
            self.assert_mkt_projection(r.data['metrics'],before['metrics'])
            for gross, mkt in zip(r.data['groups']['date'], before['groups']['date']):
                self.assertEqual(gross['key'], mkt['key'])
                self.assert_mkt_projection(gross, mkt)
            unknown = next(p for p in r.data['groups']['employee_uuid'] if p['employee_uuid']=='unknown')
            self.assertEqual(Decimal(unknown['value']), Decimal('9000000'))  # 90% of 10.000.000
            # The screen response is trimmed; the historical rows stay in the report itself.
            self.assertNotIn('historical_sources', r.data)
            from .product_report import build_report
            self.assertTrue(build_report(self.q, self.ctx)['historical_sources'])
        self.assertEqual(self.report().data,before)

    def test_tab_totals_hidden_person_and_unassigned_stay_in_team(self):
        other = str(uuid4())
        self.ctx['employees'].append(dict(uuid=other,team_uuid=self.team,name='Hidden',code='TEST',job_title='Nhân sự Test'))
        self.snapshot('10',employee=other,campaign='2')
        # One complete snapshot contains both people.
        latest = CampaignDay.objects.order_by('-id').first()
        CampaignDay.objects.create(reset=latest.reset,campaign_id='1',name='NV001-VIT-QA',date='2026-10-01',spend='5',employee_uuid=self.me,team_uuid=self.team)
        self.assert_mkt_projection(self.products().data['metrics'],self.report().data['metrics'])
        self.assertNotIn(other, [p['uuid'] for p in self.products().data['ads']])
        self.assertEqual(self.products(employee=other).status_code,403)
        r = self.products(employee=self.me)
        self.assertEqual(r.status_code,200,r.data)
        self.assert_mkt_projection(r.data['team_metrics'],self.report().data['metrics'])
        self.assertLess(Decimal(r.data['metrics']['ad_cost']),Decimal(r.data['team_metrics']['ad_cost']))

    def test_api_scope_history_campaigns_and_no_customer_data(self):
        self.assertEqual(self.products(team=str(uuid4())).status_code,403)
        self.assertEqual(self.products(employee=str(uuid4())).status_code,403)
        url='/api/v1/crm/reports/products/sources/'
        r=self.client.get(url,{**self.q,'report_product':str(self.product.pk)})
        self.assertEqual(r.status_code,200,r.data)
        self.assertEqual(r.data['rows'][0]['campaign_id'],'1')
        self.assertNotIn('customer',str(r.data))
        self.assertEqual(self.client.get(url,{**self.q,'report_product':str(uuid4())}).status_code,403)
        self.assertEqual(self.client.get(url,{**self.q,'report_product':'unknown','page':0}).status_code,400)
        self.ctx['role']='ads'
        r=self.products()
        self.assertEqual(r.status_code,200,r.data)
        self.assertEqual(r.data['selected_employee'],self.me)
        self.assertEqual(r.data['team_metrics'],r.data['metrics'])

    def test_missing_day_is_null_not_zero(self):
        r=self.products().data
        self.assertTrue(all(c['value'] is None and c['ad_cost'] is None for c in r['groups']['employee_date'] if c['date']=='2026-10-31'))

    def test_leader_scope_and_denied_identity_even_with_warm_cache(self):
        self.ctx.update(role='leader',company_scope=False,teams=self.ctx['teams'][:1])
        self.assertEqual(self.products().status_code,200)
        outside=str(uuid4())
        other=ProductReference.objects.create(team_uuid=outside,name='Outside QA',name_key='outside qa')
        self.assertEqual(self.products(team=outside).status_code,403)
        url='/api/v1/crm/reports/products/sources/'
        self.assertEqual(self.client.get(url,{**self.q,'report_product':str(other.pk)}).status_code,403)
        self.assertEqual(self.client.get('/api/v1/crm/orders/',{**self.q,'report_product':str(other.pk)}).status_code,403)
        for denial in [AuthenticationFailed('Session unavailable'),PermissionDenied('Account or employment unavailable')]:
            with patch('crm_domain.identity.fetch_context',side_effect=denial):
                self.assertEqual(self.products().status_code,403)
                self.assertEqual(self.client.get(url,{**self.q,'report_product':'unknown'}).status_code,403)

    @override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
    def test_reload_reads_new_facebook_publication_before_cache_expires(self):
        from django.core.cache import cache
        cache.clear()
        before = self.products().data
        self.assertEqual(Decimal(before['metrics']['ad_cost']), Decimal('2160900'))
        self.assertEqual(self.products().data, before)
        # Simulate the worker publishing a newer snapshot for the same day.
        # No cache clear, sleep, query change or new policy is needed.
        self.snapshot('100')
        stale = self.products().data
        # Report cache on: the same viewer sees the last table first, fresh on re-request.
        self.assertTrue(stale.get('stale_report'))
        self.assertEqual(stale['metrics'], before['metrics'])
        refreshed = self.products(fresh=True)
        self.assertNotIn('stale_report', refreshed.data)
        self.assertEqual(refreshed.status_code, 200)
        self.assertEqual(refreshed['Cache-Control'], 'private, no-store')
        self.assertEqual(Decimal(refreshed.data['metrics']['ad_cost']), Decimal('2625000'))
        self.assert_mkt_projection(refreshed.data['metrics'], self.report().data['metrics'])
        self.assertEqual(refreshed.data['team_metrics']['ad_cost'], refreshed.data['metrics']['ad_cost'])
        self.assertEqual(sum(Decimal(r['ad_cost'] or 0) for r in refreshed.data['groups']['employee_uuid']), Decimal('2625000'))

    @override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
    def test_product_catalog_change_invalidates_cache(self):
        first=self.products().data
        self.product.name='QA NEW';self.product.aliases=['QA'];self.product.version=2;self.product.save()
        second=self.products().data
        self.assertEqual(first['metrics'],second['metrics'])
        self.assertIn('QA NEW',[r['name'] for r in second['groups']['employee_uuid']])

    @override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
    def test_employee_tab_reuses_team_base_but_publication_and_scope_invalidate(self):
        from django.core.cache import cache
        from .product_report import report_cpqc
        cache.clear()
        with patch('crm_domain.product_report.report_cpqc', wraps=report_cpqc) as calls:
            all_rows=self.products().data
            one=self.products(employee=self.me).data
            # Initial Team build + one employee build, not Team build twice.
            self.assertEqual(calls.call_count,2)
            self.assertEqual(all_rows['metrics'],one['team_metrics'])
            self.product.name='Changed';self.product.version+=1;self.product.save()
            self.products(employee=self.me)
            self.assertEqual(calls.call_count,4)
            self.snapshot('12')
            self.products(fresh=True,employee=self.me)
            self.assertEqual(calls.call_count,6)
            self.ctx.update(role='ads',team_read_access=False)
            restricted=self.products().data
            self.assertEqual(restricted['metrics'],restricted['team_metrics'])
            self.assertEqual(restricted['selected_employee'],self.me)
            # Restricted Ads: the scoped Team base is reused, not built a second time.
            self.assertEqual(calls.call_count,7)
        for denial in [AuthenticationFailed('Session unavailable'),PermissionDenied('Inactive')]:
            with patch('crm_domain.identity.fetch_context',side_effect=denial):
                self.assertEqual(self.products().status_code,403)


class ProductWebcakeTests(ReportSalesTests):
    def test_named_product_daily_ratio_requires_cost_coverage_and_complete_money(self):
        self.row['fields']={'radio_input_1':'Buy 1 Book "QA BOOK" = 699 PHP + 80 PHP ship'}
        self.run_rows([([self.row],1)])
        row=WebcakeReportOrder.objects.get();row.amount=Decimal('699');row.currency='PHP';row.save()
        row.source.details['normalized']={'version':'webcake-books-php-v1','shipping':'80'};row.source.save()
        team=self.c['team_uuid'];day=date(2026,11,4)
        product=ProductReference.objects.create(team_uuid=team,name='QA BOOK',name_key='qa book')
        p=dict(key=f'{team}/{self.uid}',employee_uuid=self.uid,team_uuid=team,name='QA',employee_code='LINHTX')
        base=summarize_report([dict(p,date=str(day),count=None,value=None,ad_cost='25',cost_sources_complete=True,cost_complete=False)],
            [p],[day],{team:True},'facebook_sheet')
        base=apply_report_sales(base,{},self.ctx,[day],team)
        base['product_costs']={'rows':[{'product_uuid':str(product.pk),'name':'QA BOOK','days':[{'date':str(day),'ad_cost':'25'}]}]}
        result=project(base,team,[day],load_catalog(team))
        self.assertTrue(result['groups']['employee_date'][0]['ratio_applicable'])  # Matching source amounts and coverage are available.
        self.assertEqual(result['metrics'],base['metrics'])
        base['groups']['employee_date'][0]['cost_sources_complete']=False
        self.assertFalse(project(base,team,[day],load_catalog(team))['groups']['employee_date'][0]['ratio_applicable'])
        base['groups']['employee_date'][0]['cost_sources_complete']=True
        row.source.details['normalized']['shipping']=None;row.source.save()
        base['groups']['employee_date'][0]['value']='278202';base['groups']['date'][0]['value']='278202';base['metrics']['value']='278202'
        self.assertFalse(project(base,team,[day],load_catalog(team))['groups']['employee_date'][0]['ratio_applicable'])

    def test_combo_unknown_single_book_php_and_overlap(self):
        self.row['fields']={'radio_input_1':'Buy 1 Book "QA BOOK" = 699 PHP + 80 PHP ship'}
        self.run_rows([([self.row],1)])
        row=WebcakeReportOrder.objects.get();row.amount=Decimal('699');row.currency='PHP';row.save()
        row.source.details['normalized']={'version':'webcake-books-php-v1','shipping':'80'}
        row.source.save()
        team=self.c['team_uuid'];day=date(2026,11,4)
        product=ProductReference.objects.create(team_uuid=team,name='QA BOOK',name_key='qa book')
        p=dict(key=f'{team}/{self.uid}',employee_uuid=self.uid,team_uuid=team,name='QA',employee_code='LINHTX')
        base=summarize_report([dict(p,date=str(day),count=None,value=None,ad_cost=None)],[p],[day],{team:True},'facebook_sheet')
        base=apply_report_sales(base,{},self.ctx,[day],team);base['product_costs']={'rows':[]}
        before=deepcopy(base)
        for _ in range(2):
            r=project(base,team,[day],load_catalog(team))
            self.assertEqual(r['metrics']['count'],1)
            self.assertEqual(Decimal(r['metrics']['value']),310042)
            self.assertEqual(r['groups']['employee_uuid'][0]['employee_uuid'],str(product.pk))
        self.assertEqual(base,before)
        row.source.details['fields']={'radio_input_1':'Buy Combo 2 Books = 1199 PHP + Freeship'};row.source.save()
        r=project(base,team,[day],load_catalog(team))
        self.assertEqual(r['groups']['employee_uuid'][0]['employee_uuid'],'unknown')
        self.assertEqual(r['metrics'],base['metrics'])
        # Stored historical cell wins overlap; accepted webhook is not added again.
        base['groups']['employee_date'][0].update(sales_origin='sheet',value='999',count=9)
        base['groups']['date'][0].update(value='999',count=9)
        base['metrics'].update(value='999',count=9)
        r=project(base,team,[day],load_catalog(team))
        self.assertEqual(r['groups']['employee_uuid'][0]['count'],9)
        self.assertEqual(r['groups']['employee_uuid'][0]['value'],'999')


class ProductSalesDisplayTests(TestCase):
    def test_every_value_cell_is_ninety_percent_once(self):
        from crm_domain.mkt_sales_display import project_products
        cell = lambda v: {'count': 2, 'value': v, 'ad_cost': '50'}
        report = {'metrics': cell('1000'), 'team_metrics': cell('2000'), 'historical_sources': [cell('300')],
                  'groups': {'employee_uuid': [cell('100')], 'employee_date': [cell('100'), cell(None)], 'date': [cell('0')]}}
        out = project_products(report)
        self.assertEqual(Decimal(out['metrics']['value']), Decimal('900'))
        self.assertEqual(Decimal(out['team_metrics']['value']), Decimal('1800'))
        self.assertEqual(Decimal(out['historical_sources'][0]['value']), Decimal('270'))
        self.assertEqual(Decimal(out['groups']['employee_uuid'][0]['value']), Decimal('90'))
        self.assertIsNone(out['groups']['employee_date'][1]['value'])
        self.assertEqual(Decimal(out['groups']['date'][0]['value']), Decimal('0'))
        self.assertEqual(out['metrics']['count'], 2); self.assertEqual(out['metrics']['ad_cost'], '50')
        self.assertEqual(report['metrics']['value'], '1000')  # source untouched
        self.assertEqual(project_products(out), out)  # never scaled twice
