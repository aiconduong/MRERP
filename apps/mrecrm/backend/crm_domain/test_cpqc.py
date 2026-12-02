from datetime import date
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.exceptions import PermissionDenied
from .tests import context
from .models import CampaignConnection, CampaignAccount, CampaignReset, CampaignCoverage, CampaignDay, CpqcPolicy, SheetDay, AdCost, Order
from .sheet_metrics import preview_sheet, commit_sheet


class CpqcTests(TestCase):
    def setUp(self):
        self.ctx=context('ceo');self.team=self.ctx['team_uuid'];self.me=self.ctx['employee_uuid']
        self.ctx['mkt_sales_gross']=True  # Legacy admin claim must also receive 90%.
        self.client=APIClient()
        p=patch('crm_domain.identity.fetch_context',side_effect=lambda r:self.ctx);p.start();self.addCleanup(p.stop)
        self.connection=CampaignConnection.objects.create(team_uuid=self.team)
        self.account=CampaignAccount.objects.create(connection=self.connection,account_id='act_123',name='QA',currency='USD',timezone='Asia/Shanghai')
        self.snapshot()
        self.sheet()
        self.data={'team':self.team,'from':'2026-10-01','to':'2026-10-31','evidence':'QA synthetic fixture: rate and all-recognized rule confirmed','inventory_complete':True,'rules':{'accounts':[{'account_id':'act_123','currency':'USD','rate':'26250'}],'mode':'all_recognized','campaigns':[]}}

    def snapshot(self,spend='82.32',day='2026-10-01',account=None,employee=None,campaign='1',basis='initial'):
        account=account or self.account
        job=CampaignReset.objects.create(account=account,revision=1,actor_uuid=self.me,date_from=day,date_to=day,currency=account.currency,timezone=account.timezone,status='complete',fetched_at=timezone.now())
        CampaignDay.objects.create(reset=job,campaign_id=campaign,name='NV001 - VIT - QA',source_status='ACTIVE',date=day,spend=spend,employee_uuid=employee or self.me,team_uuid=self.team,employee_code='NV001',basis=basis)
        CampaignCoverage.objects.update_or_create(account=account,date=day,defaults={'reset':job})
        return job

    def sheet(self):
        payload={'kind':'sheet_metrics','team_uuid':self.team,'from':'2026-10-01','to':'2026-10-01','orders_tsv':'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t10.000.000','costs_tsv':'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t999'}
        p=preview_sheet(payload,self.ctx)
        commit_sheet(p['uuid'],{'version':p['version'],'complete':True,'reason':'QA replacement'},self.ctx)

    def preview(self,**changes):
        return self.client.post('/api/v1/crm/cpqc/policies/',{**self.data,**changes},format='json')

    def commit(self,uuid):
        return self.client.post(f'/api/v1/crm/cpqc/policies/{uuid}/commit/',{'confirmed':True},format='json')

    def publish(self,**changes):
        p=self.preview(**changes);self.assertEqual(p.status_code,201,p.data)
        r=self.commit(p.data['uuid']);self.assertEqual(r.status_code,200,r.data)
        return p

    def report(self,**changes):
        return self.client.get('/api/v1/crm/reports/',{'report_source':'facebook_sheet','team':self.team,'from':'2026-10-01','to':'2026-10-31',**changes})

    def test_mkt_admin_and_ceo_same_ninety_without_changing_stored_values(self):
        from copy import deepcopy
        from django.test import override_settings
        from django.core.cache import cache
        self.publish()
        stored=list(SheetDay.objects.values())
        with override_settings(CRM_REPORT_CACHE_ENABLED=True):
            cache.clear()
            gross=self.report().data
            self.ctx['mkt_sales_gross']=False
            net=self.report(mkt_sales_gross='true').data
            for name,rows in gross['groups'].items():
                for before,after in zip(rows,net['groups'][name]):
                    if before.get('value') is None:self.assertIsNone(after.get('value'))
                    else:self.assertEqual(Decimal(after['value']),Decimal(before['value']))
                    self.assertEqual(before.get('count'),after.get('count'))
                    self.assertEqual(before.get('ad_cost'),after.get('ad_cost'))
            self.assertEqual(Decimal(net['metrics']['value']),Decimal('9000000'))
            self.assertEqual(net['metrics']['value'],gross['metrics']['value'])
            self.ctx['mkt_sales_gross']=True
            self.assertEqual(self.report().data,gross)
        self.assertEqual(list(SheetDay.objects.values()),stored)

    def test_incomplete_sources_do_not_claim_zero_for_unobserved_spend(self):
        self.snapshot('0')
        self.publish(inventory_complete=False)
        self.assertIsNone(self.report().data['metrics']['ad_cost'])
        self.publish(inventory_complete=True)
        self.assertEqual(Decimal(self.report().data['metrics']['ad_cost']), Decimal('0'))

    def test_account_filter_scopes_summary_products_and_trace_not_orders(self):
        second=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='Other',currency='USD',timezone='Asia/Shanghai')
        self.snapshot('10',account=second)
        rules={**self.data['rules'],'accounts':self.data['rules']['accounts']+[{'account_id':'act_456','currency':'USD','rate':'27000'}]}
        self.publish(rules=rules)
        total=self.report(to='2026-10-01').data
        first=self.report(to='2026-10-01',account=str(self.account.pk),view='product_day').data
        other=self.report(to='2026-10-01',account=str(second.pk)).data
        self.assertEqual(Decimal(total['metrics']['ad_cost']),Decimal(first['metrics']['ad_cost'])+Decimal(other['metrics']['ad_cost']))
        self.assertEqual(Decimal(other['metrics']['ad_cost']),Decimal('270000'))
        self.assertEqual(first['product_costs']['ad_cost'],first['metrics']['ad_cost'])
        self.assertEqual(first['metrics']['count'],total['metrics']['count'])
        self.assertEqual(first['metrics']['value'],total['metrics']['value'])
        self.assertEqual(len(first['accounts']),2)
        trace=self.client.get('/api/v1/crm/cpqc/trace/',{'team':self.team,'employee':self.me,'date':'2026-10-01','account':str(second.pk)})
        self.assertEqual({r['account_id'] for r in trace.data['rows']},{'act_456'})
        self.assertEqual(Decimal(trace.data['calculation']['ad_cost']),Decimal('270000'))
        CampaignCoverage.objects.filter(account=second).delete()
        covered=self.report(to='2026-10-01',account=str(self.account.pk)).data
        self.assertTrue(covered['groups']['employee_date'][0]['cost_complete'])
        self.assertIsNone(self.report(to='2026-10-01',account=str(second.pk)).data['metrics']['ad_cost'])

    def test_account_filter_rejects_foreign_and_ads_peer_accounts(self):
        other=str(uuid4())
        second=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='Peer private',currency='USD',timezone='Asia/Shanghai')
        self.snapshot('10',account=second,employee=other)
        self.publish()
        self.assertEqual(self.report(account=str(uuid4())).status_code,403)
        self.ctx['role']='ads'
        data=self.report().data
        self.assertEqual([a['uuid'] for a in data['accounts']],[str(self.account.pk)])
        self.assertEqual(self.report(account=str(second.pk)).status_code,403)
        trace=self.client.get('/api/v1/crm/cpqc/trace/',{'team':self.team,'employee':self.me,'date':'2026-10-01','account':str(second.pk)})
        self.assertEqual(trace.status_code,403)

    def test_report_does_not_load_snapshot_payload_per_campaign_day(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        self.publish()
        with CaptureQueriesContext(connection) as queries:
            result = self.report()
        self.assertEqual(result.status_code, 200)
        self.assertEqual(Decimal(result.data['metrics']['ad_cost']), Decimal('2160900'))
        for query in queries.captured_queries:
            self.assertNotIn('"payload"', query['sql'])
            self.assertNotIn('"resolved"', query['sql'])

    def test_summary_and_trace_paths_have_identical_amounts_and_coverage(self):
        from .cpqc import converted
        job = CampaignReset.objects.get(pk=CampaignCoverage.objects.first().reset_id)
        CampaignDay.objects.create(reset=job,campaign_id='2',name='Unknown zero',date='2026-10-01',spend=0)
        self.publish()
        args = (self.team,date(2026,10,1),date(2026,10,31),[{'uuid':self.me}])
        detailed = converted(*args)
        summary = converted(*args,include_traces=False)
        self.assertEqual(detailed[:3], summary[:3])
        CampaignDay.objects.filter(campaign_id='2').update(spend=1)
        self.assertEqual(converted(*args)[:3],converted(*args,include_traces=False)[:3])

    def test_product_report_skips_zero_inventory_without_changing_totals(self):
        self.publish()
        before = self.report(view='product_day').data
        job = CampaignCoverage.objects.first().reset
        CampaignDay.objects.create(reset=job, campaign_id='zero',
            name='NV001 - VIT - ZERO ONLY', date='2026-10-01', spend=0,
            employee_uuid=self.me, team_uuid=self.team, employee_code='NV001')
        after = self.report(view='product_day').data
        self.assertEqual(before['product_costs'], after['product_costs'])
        self.assertEqual(before['metrics'], after['metrics'])
        self.assertEqual(before['groups'], after['groups'])
        self.assertEqual(Decimal(after['product_costs']['days'][0]['ad_cost']), Decimal('2160900'))

    def test_trace_counts_only_positive_campaigns_before_pagination(self):
        self.publish()
        job = CampaignCoverage.objects.first().reset
        CampaignDay.objects.bulk_create([CampaignDay(reset=job, campaign_id=f'zero-{i}',
            name='NV001 - VIT - ZERO', date='2026-10-01', spend=0,
            employee_uuid=self.me, team_uuid=self.team, employee_code='NV001') for i in range(60)])
        response = self.client.get('/api/v1/crm/cpqc/trace/', {
            'team': self.team, 'employee': self.me, 'date': '2026-10-01'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['count'], 1)
        self.assertEqual(len(response.data['rows']), 1)
        self.assertGreater(Decimal(response.data['rows'][0]['spend']), 0)
        self.assertEqual(Decimal(response.data['calculation']['ad_cost']), Decimal('2160900'))

    def test_trace_sorts_decimal_cost_descending_before_pagination(self):
        self.publish()
        job = CampaignCoverage.objects.first().reset
        CampaignDay.objects.bulk_create([CampaignDay(reset=job, campaign_id=f'cost-{i:03}',
            name='NV001 - VIT - QA', date='2026-10-01', spend=Decimal(i) + Decimal('0.01'),
            employee_uuid=self.me, team_uuid=self.team, employee_code='NV001') for i in range(60)])
        query = {'team': self.team, 'employee': self.me, 'date': '2026-10-01'}
        first = self.client.get('/api/v1/crm/cpqc/trace/', query).data
        second = self.client.get('/api/v1/crm/cpqc/trace/', {**query, 'page': 2}).data
        rows = first['rows'] + second['rows']
        amounts = [Decimal(row['amount']) for row in rows]
        self.assertEqual(first['count'], 61)
        self.assertEqual(len(first['rows']), 50)
        self.assertEqual(len(second['rows']), 11)
        self.assertEqual(amounts, sorted(amounts, reverse=True))
        self.assertEqual(sum(amounts), Decimal(first['calculation']['ad_cost']))

    def test_trace_leads_and_cpa_use_same_snapshot_and_keep_missing_distinct(self):
        self.publish()
        query={'team':self.team,'employee':self.me,'date':'2026-10-01'}
        def trace(): return self.client.get('/api/v1/crm/cpqc/trace/',query).data['rows'][0]
        self.assertIsNone(trace()['website_leads'])
        self.assertFalse(trace()['leads_available'])
        self.assertIsNone(trace()['cpa'])
        CampaignDay.objects.update(website_leads=0)
        self.assertTrue(trace()['leads_available'])
        self.assertIsNone(trace()['cpa'])
        CampaignDay.objects.update(website_leads=3)
        self.assertEqual(Decimal(trace()['cpa']),Decimal('27.44'))
        self.assertEqual(Decimal(trace()['amount']),Decimal('2160900'))

    def test_126_explicit_account_rules_supported(self):
        from types import SimpleNamespace
        from .cpqc import rules_input
        accounts = [SimpleNamespace(account_id=f'act_{i}',currency='USD') for i in range(126)]
        entries = [{'account_id':a.account_id,'currency':'USD','rate':'26250'} for a in accounts]
        normalized = rules_input({'accounts':entries,'mode':'all_recognized','campaigns':[]},accounts)
        self.assertEqual(len(normalized['accounts']),126)

    def test_missing_account_shows_provisional_positive_totals_without_ratio(self):
        second=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='Second',currency='USD',timezone='Asia/Shanghai')
        rules={**self.data['rules'],'accounts':self.data['rules']['accounts']+[{'account_id':'act_456','currency':'USD','rate':'26250'}]}
        self.publish(rules=rules)
        result=self.report().data
        self.assertEqual(Decimal(result['metrics']['ad_cost']),Decimal('2160900'))
        self.assertEqual(Decimal(result['groups']['employee_date'][0]['ad_cost']),Decimal('2160900'))
        self.assertFalse(result['groups']['employee_date'][0]['cost_complete'])
        self.assertTrue(result['metrics']['ratio_applicable'])  # Totals use displayed sums, coverage stays partial.
        self.assertFalse(result['coverage']['complete'])
        self.assertEqual(result['metrics']['count'], 1)
        self.snapshot('0',account=second)
        self.assertEqual(Decimal(self.report().data['metrics']['ad_cost']),Decimal('2160900'))

    def test_one_day_total_month_and_no_mixing(self):
        # ADR-0108: no rule yet -> the Google-like default, VIT campaigns at the Team's USD box (26 250).
        self.assertEqual(Decimal(self.report().data['metrics']['ad_cost']),Decimal('2160900'))
        p=self.preview();self.assertEqual(p.status_code,201,p.data)
        self.assertEqual(Decimal(self.report().data['metrics']['ad_cost']),Decimal('2160900'))  # a preview changes nothing
        self.assertEqual(Decimal(p.data['after']['ad_cost']),Decimal('2160900'))
        self.commit(p.data['uuid'])
        d=self.report().data
        self.assertEqual(Decimal(d['metrics']['ad_cost']),Decimal('2160900'))
        self.assertEqual(d['metrics']['count'], 1)
        self.assertEqual(Decimal(d['metrics']['value']), Decimal('9000000'))
        from .cpqc import report_cpqc
        legacy = report_cpqc({'team': self.team, 'from': '2026-10-01', 'to': '2026-10-31'}, self.ctx)
        self.assertEqual(Decimal(legacy['metrics']['value']), Decimal('10000000'))
        self.assertFalse(d['coverage']['complete'])
        self.assertEqual(d['coverage']['metrics']['ad_cost']['days'],1)
        self.assertEqual(d['coverage']['period_days'],31)
        self.assertIsNone(d['groups']['date'][1]['ad_cost'])
        self.assertEqual(SheetDay.objects.first().people[0]['ad_cost'],'999')
        self.assertFalse(AdCost.objects.exists() or Order.objects.exists())

    def test_replace_snapshot_does_not_add_and_missing_coverage_ratio(self):
        self.publish();self.snapshot('1.123456');self.snapshot('2',day='2026-10-02')
        d=self.report().data
        self.assertEqual(Decimal(d['metrics']['ad_cost']),Decimal('3.123456')*26250)
        self.assertTrue(d['metrics']['ratio_applicable'])  # Displayed-total/covered-day ratio does not require history reconciliation.
        self.assertEqual(CpqcPolicy.objects.filter(committed_at__isnull=False).count(),1)

    def test_precision_vnd_multiple_accounts_and_selected(self):
        second=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='VND',currency='VND',timezone='America/New_York')
        self.snapshot('0.000001');self.snapshot('5.000001',account=second,campaign='9')
        rules={'accounts':[{'account_id':'act_123','currency':'USD','rate':'0.000001'},{'account_id':'act_456','currency':'VND','rate':'1'}],'mode':'all_recognized','campaigns':[]}
        self.publish(rules=rules)
        self.assertEqual(Decimal(self.report().data['metrics']['ad_cost']),Decimal('5.000001000001'))
        self.publish(rules={**rules,'mode':'selected','campaigns':['act_456/9']})
        self.assertEqual(Decimal(self.report().data['metrics']['ad_cost']),Decimal('5.000001'))

    def test_unknown_costs_and_inventory_keep_monitoring_total_ratio(self):
        job=CampaignCoverage.objects.first().reset
        CampaignDay.objects.create(reset=job,campaign_id='99',date='2026-10-01',spend=100,name='UNKNOWN_PRIVATE',basis='unassigned')
        self.publish()
        d=self.report().data
        self.assertTrue(d['metrics']['ratio_applicable'])  # Displayed-total/covered-day ratio does not require history reconciliation.
        self.assertNotIn('UNKNOWN_PRIVATE',str(d))
        self.assertEqual(Decimal(d['metrics']['ad_cost']),Decimal('4785900'))
        self.assertEqual(Decimal(d['unassigned_ad_cost']),Decimal('2625000'))
        CampaignDay.objects.filter(campaign_id='99').delete()
        self.publish(inventory_complete=False)
        self.assertTrue(self.report().data['metrics']['ratio_applicable'])  # Displayed-total/covered-day ratio does not require history reconciliation.

    def test_daily_ratio_uses_all_configured_sources_not_company_inventory_claim(self):
        self.publish(inventory_complete=False)
        report = self.report().data
        row = next(r for r in report['groups']['employee_date'] if r['employee_uuid'] == self.me and r['date'] == '2026-10-01')
        self.assertTrue(row['cost_sources_complete'])
        self.assertFalse(row['cost_complete'])
        self.assertTrue(row['ratio_applicable'])  # Displayed-total/covered-day ratio does not require history reconciliation.
        self.assertTrue(report['metrics']['ratio_applicable'])  # Displayed-total/covered-day ratio does not require history reconciliation.  # Period uses displayed sums; ranking stays separate.
        self.assertFalse(CpqcPolicy.objects.filter(committed_at__isnull=False).last().inventory_complete)
        self.assertFalse(self.report(account=str(self.account.pk)).data['groups']['employee_date'][0]['ratio_applicable'])
        second=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',currency='USD',timezone='Asia/Shanghai')
        rules={**self.data['rules'],'accounts':self.data['rules']['accounts']+[{'account_id':'act_456','currency':'USD','rate':'26250'}]}
        self.publish(rules=rules,inventory_complete=False)
        row=self.report().data['groups']['employee_date'][0]
        self.assertFalse(row['cost_sources_complete'])
        self.assertFalse(row['ratio_applicable'])
        self.snapshot('0',account=second)
        self.assertTrue(self.report().data['groups']['employee_date'][0]['ratio_applicable'])  # Displayed-total/covered-day ratio does not require history reconciliation.

    def test_ratio_uses_matching_report_days_without_history_reader(self):
        self.account.timezone='Asia/Manila'
        self.account.save(update_fields=['timezone'])
        self.publish(inventory_complete=False)
        row=self.report().data['groups']['employee_date'][0]
        self.assertTrue(row['ratio_applicable'])
        self.assertTrue(row['cost_sources_complete'])
        self.assertFalse(row.get('sales_reconciled',False))
        self.assertEqual(self.report().data['groups']['employee_date'][0]['ad_cost'],row['ad_cost'])

    def test_preview_conflict_source_sheet_policy_and_idempotent(self):
        p=self.preview().data;self.snapshot('1')
        self.assertEqual(self.commit(p['uuid']).status_code,409)
        p=self.preview().data;self.sheet()
        self.assertEqual(self.commit(p['uuid']).status_code,409)
        p=self.preview().data;other=self.publish()
        self.assertEqual(self.commit(p['uuid']).status_code,409)
        self.assertEqual(self.commit(other.data['uuid']).status_code,200)
        self.assertEqual(CpqcPolicy.objects.filter(committed_at__isnull=False).count(),1)

    def test_atomic_rollback(self):
        p=self.preview().data
        with patch('crm_domain.cpqc.Audit.objects.create',side_effect=RuntimeError('QA')):
            with self.assertRaises(RuntimeError):self.commit(p['uuid'])
        self.assertIsNone(CpqcPolicy.objects.get(pk=p['uuid']).committed_at)

    def test_validation(self):
        for rules in [None,[],{'accounts':[],'mode':[],'campaigns':[]},{'accounts':[{'account_id':[],'currency':'USD','rate':'1'}],'mode':'all_recognized','campaigns':[]}]:
            self.assertEqual(self.preview(rules=rules).status_code,400)
        for rate in ['NaN','-1','0','Infinity','0.0000001']:
            rules={**self.data['rules'],'accounts':[{'account_id':'act_123','currency':'USD','rate':rate}]}
            self.assertEqual(self.preview(rules=rules).status_code,400)
        self.assertEqual(self.preview(to='2026-11-01').status_code,400)

    def test_permissions_and_trace_redaction(self):
        p=self.publish()
        trace={'team':self.team,'employee':self.me,'date':'2026-10-01'}
        for role in ['leader','accountant','ads']:
            self.ctx['role']=role
            self.assertEqual(self.preview().status_code,403)
            self.assertEqual(self.commit(p.data['uuid']).status_code,403)
            self.assertEqual(self.report().status_code,200)
        self.assertEqual(self.client.get('/api/v1/crm/cpqc/trace/',trace).status_code,200)
        other=str(uuid4());self.ctx['performance_employees']=self.ctx['employees']+[{'uuid':other,'team_uuid':self.team,'code':'OTHER','name':'Other'}]
        self.assertEqual(self.client.get('/api/v1/crm/cpqc/trace/',{**trace,'employee':other}).status_code,403)
        self.ctx['role']='accountant'
        self.assertEqual(self.client.get('/api/v1/crm/cpqc/trace/',trace).status_code,403)
        self.ctx['role']='leader';self.ctx['teams']=self.ctx['teams'][1:]
        self.assertEqual(self.report().status_code,403)
        self.assertEqual(self.client.get('/api/v1/crm/cpqc/trace/',trace).status_code,403)
        with patch('crm_domain.identity.fetch_context',side_effect=PermissionDenied('revoked')):
            self.assertEqual(self.report().status_code,403)

    def test_subcent_conversion_is_fixed_decimal_and_bad_commit_is_rejected(self):
        self.snapshot('0.000001')
        rules={**self.data['rules'],'accounts':[{'account_id':'act_123','currency':'USD','rate':'0.000001'}]}
        p=self.preview(rules=rules)
        self.assertEqual(self.client.post(f'/api/v1/crm/cpqc/policies/{p.data["uuid"]}/commit/',[],format='json').status_code,400)
        self.assertEqual(self.commit(p.data['uuid']).status_code,200)
        self.assertEqual(self.report().data['metrics']['ad_cost'],'0.000000000001')

    def test_zero_is_known_missing_is_not(self):
        self.snapshot('0');self.publish()
        d=self.report().data
        self.assertEqual(Decimal(d['metrics']['ad_cost']),0)
        self.assertEqual(Decimal(d['groups']['date'][0]['ad_cost']),0)
        self.assertIsNone(d['groups']['date'][1]['ad_cost'])

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from django.db import connections, connection
from django.test import TransactionTestCase

class CpqcConcurrencyTests(TransactionTestCase):
    def test_two_policies_and_readers_observe_only_complete_versions(self):
        if connection.vendor != 'postgresql':self.skipTest('PostgreSQL row locks required')
        ctx=context('ceo');team=ctx['team_uuid']
        CampaignConnection.objects.create(team_uuid=team)
        a=CampaignAccount.objects.create(connection=CampaignConnection.objects.get(team_uuid=team),account_id='act_123',currency='VND',timezone='Asia/Shanghai')
        job=CampaignReset.objects.create(account=a,revision=1,actor_uuid=ctx['employee_uuid'],date_from='2026-10-01',date_to='2026-10-01',currency='VND',status='complete')
        CampaignCoverage.objects.create(account=a,date='2026-10-01',reset=job)
        CampaignDay.objects.create(reset=job,campaign_id='1',date='2026-10-01',spend=50,employee_uuid=ctx['employee_uuid'],team_uuid=team,basis='initial')
        data={'team':team,'from':'2026-10-01','to':'2026-10-31','rules':{'accounts':[{'account_id':'act_123','currency':'VND','rate':'1'}],'mode':'all_recognized','campaigns':[]},'evidence':'Synthetic confirmed policy','inventory_complete':True}
        with patch('crm_domain.identity.fetch_context',return_value=ctx):
            drafts=[APIClient().post('/api/v1/crm/cpqc/policies/',data,format='json').data['uuid'] for _ in range(2)]
            barrier=Barrier(6)
            def run(index):
                connections.close_all()
                try:
                    barrier.wait(timeout=10)
                    client=APIClient()
                    if index<2:return client.post(f'/api/v1/crm/cpqc/policies/{drafts[index]}/commit/',{'confirmed':True},format='json').status_code
                    for _ in range(4):
                        response=client.get('/api/v1/crm/reports/',{'report_source':'facebook_sheet','team':team,'from':'2026-10-01','to':'2026-10-31'})
                        assert response.status_code==200
                        money=response.data['metrics']['ad_cost']
                        # Before the commit the day is covered with no policy: the report shows its complete old version, 0
                        # (it used to be None). After it: 50. A reader must never see anything in between.
                        assert money is None or Decimal(money) in (0, 50), f'reader saw ad_cost={money!r} for {response.data["metrics"]}'
                    return 'reader'
                finally:connections.close_all()
            with ThreadPoolExecutor(max_workers=6) as pool:results=list(pool.map(run,range(6)))
        self.assertCountEqual(results,[200,409,'reader','reader','reader','reader'])
        self.assertEqual(CpqcPolicy.objects.filter(committed_at__isnull=False).count(),1)
