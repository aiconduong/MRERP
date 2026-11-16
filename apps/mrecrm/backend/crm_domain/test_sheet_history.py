from copy import deepcopy
from decimal import Decimal
from uuid import uuid4
from unittest.mock import patch
from django.test import TestCase, override_settings
from rest_framework.exceptions import PermissionDenied, ValidationError
from .test_cpqc import CpqcTests
from .sheet_history import prepare, publish
from .sheet_metrics import baseline, dates
from .models import SheetDay, CampaignDay, Order, WebcakeReportOrder, ProductReference
from .product_report import build_report
from .services import Conflict


class SheetHistoryTests(TestCase):
    snapshot = CpqcTests.snapshot
    sheet = CpqcTests.sheet
    preview = CpqcTests.preview
    commit = CpqcTests.commit
    report = CpqcTests.report

    def setUp(self):
        CpqcTests.setUp(self)
        self.ctx['employees'][0]['job_title'] = 'Nhân sự chạy Ads'
        CpqcTests.publish(self)
        self.payload = {'team_uuid': self.team, 'period': ['2026-10-01', '2026-10-02'],
            'source': 'https://example.invalid/approved-sheet', 'sheet_sales_factor': '0.9',
            'cells': [], 'cost_details': []}
        for day, value, cost, count in [('2026-10-01', '1000', '100.5', 2), ('2026-10-02', '2000', '200', 1)]:
            self.payload['cells'].append({'date': day, 'employee_code': 'NV001', 'value': value,
                'ad_cost': cost, 'count': count, 'products': [{'name': 'QA Book', 'value': value, 'count': count}]})
            self.payload['cost_details'].append({'date': day, 'employee_code': 'NV001', 'product': 'QA Book',
                'ad_cost': cost, 'account_name': 'QA', 'rate': '1', 'spend': cost, 'note': 'source', 'source_row': 2})
        self.period = dates(*self.payload['period'])

    def save_history(self):
        return publish(self.payload, self.ctx, expected_baseline=baseline(self.team, self.period), reason='Approved historical source')

    def test_atomic_idempotent_history_preserves_sources_and_later_live_totals(self):
        original = list(CampaignDay.objects.values())
        self.snapshot('10', day='2026-10-03')
        first = self.save_history()
        self.assertEqual(self.save_history().pk, first.pk)
        self.assertEqual(list(CampaignDay.objects.filter(pk__in=[r['id'] for r in original]).values()), original)
        self.assertFalse(Order.objects.exists())
        self.assertFalse(WebcakeReportOrder.objects.exists())
        report = self.report().data
        self.assertEqual(Decimal(report['metrics']['ad_cost']), Decimal('262800.5'))
        self.assertEqual(Decimal(report['metrics']['value']), Decimal('2700'))
        self.assertEqual(report['metrics']['count'], 3)
        # Facebook may change both a covered historical date and a later live day.
        self.snapshot('900', day='2026-10-01')
        self.snapshot('20', day='2026-10-03')
        after = self.report().data
        self.assertEqual(Decimal(after['metrics']['ad_cost']), Decimal('525300.5'))
        self.assertEqual(Decimal(after['metrics']['value']), Decimal('2700'))
        self.assertEqual(Decimal(next(r for r in after['groups']['date'] if r['key']=='2026-10-01')['ad_cost']), Decimal('100.5'))
        self.assertEqual(Decimal(after['metrics']['ad_cost']), sum(Decimal(r['ad_cost']) for r in after['groups']['date'] if r['ad_cost'] is not None))

    def test_products_and_employee_filter_keep_exact_totals(self):
        self.save_history()
        q = {'team':self.team,'from':'2026-10-01','to':'2026-10-02'}
        product = build_report(q, self.ctx)
        mkt = self.report(**{'from': q['from'], 'to': q['to']}).data
        # 16/11/2026: Tổng hợp sản phẩm shows the same 90% sales as MKT (ADR-0075 update).
        self.assertEqual(Decimal(mkt['metrics']['value']), Decimal(product['metrics']['value']))
        self.assertEqual(product['metrics']['count'], mkt['metrics']['count'])
        self.assertEqual(product['metrics']['ad_cost'], mkt['metrics']['ad_cost'])
        row = next(p for p in product['groups']['employee_uuid'] if p['name']=='QA Book')
        self.assertEqual(Decimal(row['value']), Decimal('2700'))  # 90% of 3000
        self.assertEqual(row['count'], 3)
        self.assertEqual(Decimal(row['ad_cost']), Decimal('300.5'))
        self.assertEqual(build_report({**q,'employee':self.me},self.ctx)['metrics'], product['metrics'])

    def test_ninety_percent_once_and_no_gross_auxiliary_leak(self):
        self.save_history()
        self.ctx['mkt_sales_gross'] = False
        response = self.report().data
        self.assertEqual(Decimal(response['metrics']['value']), Decimal('2700'))
        self.assertNotIn('history_value', str(response))
        self.assertNotIn('history_products', str(response))
        self.assertNotIn('account_name', str(response))
        self.assertEqual(Decimal(SheetDay.objects.get(team_uuid=self.team,date='2026-10-01').people[0]['value']), Decimal('1000'))

    def test_scope_validation_and_optimistic_conflict(self):
        for change in [{'role':'ads'}, {'teams':[]}]:
            with self.assertRaises(PermissionDenied):prepare(self.payload,{**self.ctx,**change})
        wrong=deepcopy(self.payload);wrong['cells'][0]['employee_code']='UNMAPPED'
        with self.assertRaises(ValidationError):prepare(wrong,self.ctx)
        wrong=deepcopy(self.payload);wrong['cells'][0]['value']='900'
        with self.assertRaises(ValidationError):prepare(wrong,self.ctx)
        with self.assertRaises(Conflict):publish(self.payload,self.ctx,expected_baseline={},reason='stale preview')
        self.save_history()
        self.assertEqual(self.report(team=str(uuid4())).status_code,403)
        self.ctx['role']='ads';self.ctx['team_read_access']=False
        response=self.report().data
        self.assertTrue(all(p['employee_uuid']==self.me for p in response['groups']['employee_uuid']))

    @override_settings(CRM_REPORT_CACHE_ENABLED=True)
    def test_publication_invalidates_warm_cache(self):
        before=self.report().data
        self.save_history()
        after=self.report().data
        self.assertNotEqual(before['metrics'],after['metrics'])
        self.assertEqual(Decimal(after['metrics']['value']), Decimal('2700'))

    def test_trace_does_not_show_overlapping_facebook_campaigns(self):
        self.save_history()
        response=self.client.get('/api/v1/crm/cpqc/trace/',{'team':self.team,'employee':self.me,'date':'2026-10-01'})
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(response.data['source'],'sheet_history')
        self.assertFalse(response.data['can_refresh'])
        self.assertEqual(response.data['rows'],[])
        self.assertEqual(Decimal(response.data['calculation']['ad_cost']),Decimal('100.5'))

    def test_confirmed_legacy_alias_is_scoped_and_audited(self):
        for r in self.payload['cells'] + self.payload['cost_details']:
            r['employee_code'] = 'LEGACY'
        self.payload['confirmed_employee_mappings'] = [
            {'code':'LEGACY','employee_uuid':self.me,'reason':'Owner confirmed legacy employee code'}]
        self.assertEqual(len(prepare(self.payload,self.ctx)),2)
        wrong=deepcopy(self.payload)
        wrong['confirmed_employee_mappings'][0]['employee_uuid']=str(uuid4())
        with self.assertRaises(ValidationError):prepare(wrong,self.ctx)
        batch=self.save_history()
        self.assertEqual(batch.result['confirmed_employee_mappings'],self.payload['confirmed_employee_mappings'])

    def test_employee_product_day_without_sales_remains_confirmed_zero(self):
        self.payload['cells'][1].update(value='0',count=0,products=[])
        self.save_history()
        q={'team':self.team,'from':'2026-10-01','to':'2026-10-02','employee':self.me}
        product=build_report(q,self.ctx)
        row=next(r for r in product['groups']['date'] if r['key']=='2026-10-02')
        self.assertEqual(row['count'],0)
        self.assertEqual(Decimal(row['value']),Decimal(0))
        self.assertEqual(Decimal(row['ad_cost']),Decimal(200))
        self.assertEqual(Decimal(product['metrics']['value']),Decimal(900))  # 90% of 1000
