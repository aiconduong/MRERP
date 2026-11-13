from copy import deepcopy
from datetime import date, datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch
from django.test import SimpleTestCase
from .report_ratios import daily_ratio_available, daily_total_available, confirmed_zero_total
from .sheet_metrics import summarize_report
from .cpqc import finalized_day

class ReconciledRatiosTests(SimpleTestCase):
    full = dict(ad_cost='30', value='100', count=1, sales_reconciled=True,
                cost_sources_complete=True, cost_window_complete=True, ratio_scope='configured_sources')

    def test_missing_or_mismatched_scope_never_shows_ratio(self):
        self.assertTrue(daily_ratio_available(self.full))
        for flags in ({'cost_sources_complete':False},{'sales_partial':True},
                      {'sales_overlap_pending':True},{'ratio_scope_mismatch':True}):
            self.assertFalse(daily_ratio_available({**self.full,**flags}))
        for value in (None,'NaN','Infinity','-1','unknown'):
            for field in ('value','ad_cost'):
                self.assertFalse(daily_ratio_available({**self.full,field:value}))

    def test_confirmed_zero_does_not_overwrite_money(self):
        for value in ('0',None):
            r={**self.full,'value':value,'sales_confirmed_zero':True}
            before=deepcopy(r)
            self.assertTrue(daily_ratio_available(r))
            self.assertTrue(confirmed_zero_total([r]))
            self.assertEqual(r,before)
        self.assertFalse(daily_ratio_available({**self.full,'value':None}))
        self.assertTrue(daily_ratio_available({**self.full,'value':'0','sales_reconciled':False}))

    @patch('crm_domain.report_ratios.timezone.now',return_value=datetime(2026,11,11,8,tzinfo=timezone.utc))
    def test_period_requires_every_elapsed_day_future_empty_is_ignored(self,_):
        person=dict(key='ads',employee_uuid='ads',team_uuid='team')
        rows=[dict(person,**self.full,date='2026-11-10'),
              dict(person,**{**self.full,'value':'900','ad_cost':'90','count':9},date='2026-11-11'),
              dict(person,date='2026-11-12',count=None,value=None,ad_cost=None)]
        before=deepcopy(rows)
        result=summarize_report(rows,[person],[date(2026,11,d) for d in (10,11,12)],{'team':True},'facebook_sheet')
        for r in (result['metrics'],result['groups']['employee_uuid'][0],result['groups']['team_uuid'][0]):
            self.assertTrue(r['ratio_applicable'])
            self.assertEqual((r['value'],r['ad_cost'],r['count']),('1000','120',10))
        self.assertEqual(rows,before)
        rows[0]['sales_partial']=True
        self.assertFalse(daily_total_available(rows))
        self.assertTrue(daily_total_available([before[0],dict(date='2026-11-09',value=None,ad_cost=None,count=None)]))
        self.assertFalse(daily_total_available([]))

    def test_hidden_cost_is_not_dropped_to_make_team_ratio_valid(self):
        rows=[dict(self.full,key='a',team_uuid='t',employee_uuid='a',date='2026-11-10'),
              dict(key='hidden',team_uuid='t',employee_uuid=None,date='2026-11-10',ad_cost='10',value=None,count=None)]
        r=summarize_report(rows,[],[date(2026,11,10)],{'t':True},'facebook_sheet')['metrics']
        self.assertEqual((r['ad_cost'],r['value'],r['count']),('40','100',1))
        self.assertTrue(r['ratio_applicable'])

    def test_intraday_and_source_timezone_do_not_block(self):
        day=date(2026,11,10)
        acc=SimpleNamespace(timezone='Asia/Ho_Chi_Minh')
        reset=SimpleNamespace(fetched_at=datetime(2026,11,10,17,tzinfo=timezone.utc))
        self.assertTrue(finalized_day(reset,acc,day))
        reset.fetched_at=datetime(2026,11,10,16,59,tzinfo=timezone.utc)
        self.assertTrue(finalized_day(reset,acc,day))
        reset.fetched_at=datetime(2026,11,11,17,tzinfo=timezone.utc)
        self.assertTrue(finalized_day(reset,SimpleNamespace(timezone='Asia/Manila'),day))
        self.assertTrue(finalized_day(reset,SimpleNamespace(timezone='invalid'),day))

    def test_observed_scope_does_not_require_history_reader_or_midnight(self):
        row={**self.full,'sales_reconciled':False,'cost_window_complete':False}
        before=deepcopy(row)
        self.assertTrue(daily_ratio_available(row))
        self.assertTrue(daily_total_available([row]))
        self.assertEqual(row,before)
        self.assertFalse(daily_total_available([row,{**row,'value':None}]))

    def test_period_and_daily_team_totals_use_displayed_sums(self):
        rows=[dict(self.full,key='a',team_uuid='t',employee_uuid='a',date='2026-11-10',sales_partial=True),
              dict(key='hidden',team_uuid='t',employee_uuid=None,date='2026-11-10',ad_cost='10',value=None,count=None)]
        original=deepcopy(rows)
        result=summarize_report(rows,[],[date(2026,11,10)],{'t':True},'facebook_sheet')
        for r in [result['metrics'],*result['groups']['date'],*result['groups']['team_uuid']]:
            self.assertTrue(r['ratio_applicable'])
            self.assertEqual((r['ad_cost'],r['value']),('40','100'))
        self.assertEqual(rows,original)

    def test_aggregate_zero_is_numeric_and_missing_is_not_fabricated(self):
        from .report_ratios import aggregate_ratio_available
        for cost,sales in [('0','100'),('30','0'),('0.000001','10000000')]:
            self.assertTrue(aggregate_ratio_available(dict(ad_cost=cost,value=sales)))
        self.assertFalse(aggregate_ratio_available(dict(ad_cost='30',value=None)))
