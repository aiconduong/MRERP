import json
from datetime import date
from uuid import uuid4
from decimal import Decimal
from copy import deepcopy
from django.test import TestCase, override_settings
from . import test_webcake_sync as helpers
from .models import WebcakeReportOrder, ReportPublication
from .webcake_reporting import apply_report_sales
from .sheet_metrics import summarize_report

class ReportSalesTests(TestCase):
    run_rows = helpers.WebcakePullTests.run_rows
    def setUp(self):
        helpers.WebcakePullTests.setUp(self)
        self.uid=str(uuid4())
        self.row.update(page_id=str(uuid4()),status=0,is_draft=False,inserted_at='2026-11-04T02:37:49',updated_at='2026-11-04T02:37:49')
        self.c['report_binding']=dict(employee_uuid=self.uid,employee_code='LINHTX',page_id=self.row['page_id'],
            date_from='2026-11-04',new_orders_from='2026-11-04T00:00:00Z',price_mode='fixed_test',amount='350000',currency='VND',include_source_ids=[self.row['id']])
        self.path.write_text(json.dumps(self.c))
        self.ctx={'role':'leader','teams':[{'uuid':self.c['team_uuid']}], 'employees':[{'uuid':self.uid,'team_uuid':self.c['team_uuid']}]}
        self.ctx['mkt_sales_gross']=True  # Compare unchanged ledger totals in the admin view.
        self.auth_mock.return_value=self.ctx

    def test_repeated_pull_and_distinct_new_order(self):
        for _ in range(3):
            self.assertEqual(self.run_rows([([self.row],1)])['state'],'ready')
        self.assertEqual(WebcakeReportOrder.objects.count(),1)
        self.assertEqual(WebcakeReportOrder.objects.get().amount,Decimal('350000'))
        self.assertEqual(ReportPublication.objects.filter(key__startswith='webcake:').count(),1)
        new={**self.row,'id':str(uuid4()),'display_id':4}
        self.run_rows([([self.row,new],2)])
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),2)
        self.assertEqual(sum(WebcakeReportOrder.objects.values_list('amount',flat=True)),700000)

    def test_cutover_preserves_existing_totals_until_overlap_is_known(self):
        self.run_rows([([self.row],1)])
        days=[date(2026,11,3),date(2026,11,4),date(2026,11,5)]
        person=dict(key='person',employee_uuid=self.uid,team_uuid=self.c['team_uuid'],name='Synthetic',employee_code='LINHTX')
        daily=[dict(person,date=str(d),value='999',count=9,ad_cost='25',cost_complete=True) for d in days]
        base=summarize_report(daily,[person],days,{self.c['team_uuid']:True},'facebook_sheet')
        result=apply_report_sales(deepcopy(base),{},self.ctx,days,self.c['team_uuid'])
        rows=result['groups']['employee_date']
        self.assertEqual(rows[0]['value'],'999')
        self.assertEqual(Decimal(rows[1]['value']),999);self.assertEqual(rows[1]['count'],9)
        self.assertEqual(rows[2]['value'],'999');self.assertEqual(rows[2]['count'],9)
        self.assertEqual(result['webcake_sales']['overlap_pending'],[
            {'employee_uuid':self.uid,'date':'2026-11-04','webhook_orders':1}])
        self.assertEqual(Decimal(result['metrics']['ad_cost']),75)
        self.assertEqual(Decimal(result['metrics']['value']),2997)
        self.assertNotIn('phone_number',str(result))
        again=apply_report_sales(result,{},self.ctx,days,self.c['team_uuid'])
        self.assertEqual(again['metrics']['value'],result['metrics']['value'])

    def test_php_sales_convert_to_vnd_without_mutating_native_order(self):
        self.run_rows([([self.row],1)])
        order=WebcakeReportOrder.objects.get()
        order.amount=Decimal('699');order.currency='PHP';order.save()
        order.source.details['normalized']={'version':'webcake-books-php-v1', 'shipping':'80'}
        order.source.details['shipping_fee']=0  # Raw Webcake price must not override chosen combo ship.
        order.source.save(update_fields=['details'])
        day=date(2026,11,4);team=self.c['team_uuid']
        person=dict(key='person',employee_uuid=self.uid,team_uuid=team,name='Synthetic',employee_code='LINHTX')
        base=summarize_report([dict(person,date=str(day),value=None,count=None,ad_cost='25',cost_complete=True)],
                              [person],[day],{team:True},'facebook_sheet')
        result=apply_report_sales(deepcopy(base),{},self.ctx,[day],team)
        self.assertEqual(Decimal(result['metrics']['value']),Decimal('310042'))
        self.assertEqual(result['metrics']['count'],1)
        self.assertEqual(Decimal(result['metrics']['ad_cost']),25)
        self.assertTrue(result['groups']['employee_date'][0]['ratio_applicable'])  # Covered report-day amounts are sufficient.
        self.assertTrue(result['groups']['date'][0]['ratio_applicable'])  # Covered report-day amounts are sufficient.
        self.assertTrue(result['metrics']['ratio_applicable'])  # Covered report-day amounts are sufficient.
        again=apply_report_sales(deepcopy(result),{},self.ctx,[day],team)
        self.assertEqual(again['metrics']['value'],result['metrics']['value'])
        order.refresh_from_db()
        self.assertEqual((order.amount,order.currency),(Decimal('699'),'PHP'))
        from .models import SalesExchangeRate
        fx = SalesExchangeRate.objects.create(team_uuid=team, month='2026-11', rate='400', version=1)
        changed = apply_report_sales(deepcopy(base), {}, self.ctx, [day], team)
        self.assertEqual(Decimal(changed['metrics']['value']), Decimal('311600'))
        self.assertEqual(changed['metrics']['count'], 1)
        self.assertEqual(Decimal(changed['metrics']['ad_cost']), 25)
        self.assertNotEqual(changed['webcake_sales']['version'], result['webcake_sales']['version'])
        fx.delete()
        for amount, ship, expected, partial in [('1199', '0', '477202', False), ('699', None, '278202', True), ('0', '80', '31840', False)]:
            order.amount=Decimal(amount);order.save()
            order.source.details['normalized']['shipping']=ship
            order.source.save(update_fields=['details'])
            checked=apply_report_sales(deepcopy(base),{},self.ctx,[day],team)
            self.assertEqual(Decimal(checked['metrics']['value']),Decimal(expected))
            self.assertEqual(checked['groups']['employee_date'][0]['sales_partial'],partial)
            self.assertEqual(checked['groups']['employee_date'][0]['ratio_applicable'],not partial)
            self.assertEqual(checked['metrics']['count'],1)
        order.state='pending';order.save()
        self.assertIsNone(apply_report_sales(deepcopy(base),{},self.ctx,[day],team)['metrics']['value'])
        order.state='accepted';order.save()
        # ADR-0108: a currency with a rate box (USD) converts; one with no box yet (THB) is not guessed and is reported.
        order.currency='THB';order.save()
        unknown=apply_report_sales(deepcopy(base),{},self.ctx,[day],team)
        self.assertIsNone(unknown['groups']['employee_date'][0]['value'])
        self.assertTrue(unknown['groups']['employee_date'][0]['sales_partial'])
        self.assertTrue(any('Chưa có tỷ giá THB' in i for i in unknown['issues']))

    def test_daily_ratio_missing_cost_zero_sales_and_source_overlap(self):
        self.run_rows([([self.row],1)])
        order=WebcakeReportOrder.objects.get()
        order.source.details['shipping_fee']=0;order.source.save()
        day=date(2026,11,4);team=self.c['team_uuid']
        person=dict(key='person',employee_uuid=self.uid,team_uuid=team,name='QA',employee_code='LINHTX')
        for cost, covered, price, expected in [('100',True,'1000',True),('0',True,'1000',True),
                ('100',False,'1000',False),(None,True,'1000',False),('100',True,'0',True),('100',True,None,False)]:
            order.amount=price;order.save()
            base=summarize_report([dict(person,date=str(day),value=None,count=None,ad_cost=cost,
                cost_complete=False,cost_sources_complete=covered)],[person],[day],{team:True},'facebook_sheet')
            result=apply_report_sales(base,{},self.ctx,[day],team)
            self.assertEqual(result['groups']['employee_date'][0]['ratio_applicable'],expected)
            self.assertEqual(result['groups']['date'][0]['ratio_applicable'],cost is not None and price is not None)
            self.assertEqual(result['metrics']['ratio_applicable'],cost is not None and price is not None)
        order.amount='1000';order.save()
        base=summarize_report([dict(person,date=str(day),value='999',count=9,ad_cost='100',cost_complete=True)],
            [person],[day],{team:True},'facebook_sheet')
        result=apply_report_sales(base,{},self.ctx,[day],team)
        self.assertFalse(result['groups']['employee_date'][0]['ratio_applicable'])

    def test_wrong_page_old_test_draft_and_unknown(self):
        wrong={**self.row,'id':str(uuid4()),'page_id':str(uuid4())}
        old={**self.row,'id':str(uuid4()),'inserted_at':'2026-11-03T00:00:00'}
        self.run_rows([([wrong,old],2)])
        self.assertEqual(WebcakeReportOrder.objects.count(),0)
        for draft,status,expected in [(True,0,'excluded'),(False,999,'pending'),(False,0,'accepted')]:
            self.run_rows([([{**self.row,'is_draft':draft,'status':status}],1)])
            self.assertEqual(WebcakeReportOrder.objects.get().state,expected)
        self.run_rows([([{**self.row,'status':5}],1)])
        self.assertEqual(WebcakeReportOrder.objects.get().state,'accepted')

    def test_permission_and_incomplete_scan_do_not_publish(self):
        from .webcake_sync import SyncError
        self.run_rows([([self.row],2),SyncError('incomplete_scan')])
        self.assertEqual(WebcakeReportOrder.objects.count(),0)
        self.ctx['employees']=[]
        self.assertEqual(self.run_rows([([self.row],1)])['state'],'retry_wait')
        self.assertEqual(WebcakeReportOrder.objects.count(),0)


    def test_standard_api_and_old_preview_url_have_same_totals(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        from rest_framework.test import APIClient
        self.run_rows([([self.row],1)])
        day=date(2026,11,4);team=self.c['team_uuid']
        person=dict(key=team+'/'+self.uid,employee_uuid=self.uid,team_uuid=team,name='Synthetic',employee_code='LINHTX')
        base=summarize_report([dict(person,date=str(day),value=None,count=None,ad_cost=None)],[person],[day],{team:True},'sheet')
        ctx={**self.ctx,'employee_uuid':self.uid,'actor_uuid':self.c['actor_uuid']}
        client=APIClient();client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token=ctx)
        params={'report_source':'facebook_sheet','team':team,'employee':self.uid,'from':str(day),'to':str(day)}
        with patch('crm_domain.cpqc.report_accounts',return_value=([],None)), patch('crm_domain.cpqc.report_sheet',side_effect=lambda *a:deepcopy(base)), patch('crm_domain.cpqc.converted',return_value=({},[],None,[])):
            for extra in ({},{'webcake_test':'1'}):
                response=client.get('/api/v1/crm/reports/',{**params,**extra})
                self.assertEqual(response.status_code,200,response.data)
                self.assertEqual(response.data['metrics']['count'],1)
                self.assertEqual(Decimal(response.data['metrics']['value']),Decimal('315000'))
            denied=client.get('/api/v1/crm/reports/',{**params,'team':str(uuid4())})
            self.assertEqual(denied.status_code,403)

    @override_settings(CRM_REPORT_CACHE_ENABLED=True, CACHES={'default':{'BACKEND':'django.core.cache.backends.locmem.LocMemCache'}})
    def test_statistics_cache_changes_with_orders_shipping_binding_and_fx(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        from rest_framework.test import APIClient
        from .models import SalesExchangeRate, WebcakeReportBinding
        self.run_rows([([self.row],1)])
        day=date(2026,11,4);team=self.c['team_uuid']
        person=dict(key=team+'/'+self.uid,employee_uuid=self.uid,team_uuid=team,name='Synthetic',employee_code='LINHTX')
        base=summarize_report([dict(person,date=str(day),value=None,count=None,ad_cost='25')],[person],[day],{team:True},'sheet')
        ctx={**self.ctx,'employee_uuid':self.uid,'actor_uuid':self.c['actor_uuid']}
        client=APIClient();client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token=ctx)
        params={'report_source':'facebook_sheet','team':team,'employee':self.uid,'from':str(day),'to':str(day)}
        with patch('crm_domain.cpqc.report_accounts',return_value=([],None)), patch('crm_domain.cpqc.report_sheet',side_effect=lambda *a:deepcopy(base)) as read, patch('crm_domain.cpqc.converted',return_value=({},[],None,[])):
            first=client.get('/api/v1/crm/reports/',params)
            self.assertEqual(first.status_code,200,first.data)
            self.assertEqual(client.get('/api/v1/crm/reports/',params).data, first.data)
            self.assertEqual(read.call_count,1)
            order=WebcakeReportOrder.objects.get();order.amount=Decimal('699');order.currency='PHP';order.save()
            order.source.details['normalized']={'version':'webcake-books-php-v1','shipping':'80'}
            order.source.save(update_fields=['details'])
            updated=client.get('/api/v1/crm/reports/',params)
            self.assertEqual(Decimal(updated.data['metrics']['value']), Decimal('310042') * Decimal('0.9'))
            order.source.details['normalized']['shipping']='0';order.source.save(update_fields=['details'])
            shipping=client.get('/api/v1/crm/reports/',params)
            self.assertEqual(Decimal(shipping.data['metrics']['value']), Decimal('278202') * Decimal('0.9'))
            SalesExchangeRate.objects.create(team_uuid=team,month='2026-11',rate='400',version=1)
            fx=client.get('/api/v1/crm/reports/',params)
            self.assertEqual(Decimal(fx.data['metrics']['value']), Decimal('279600') * Decimal('0.9'))
            WebcakeReportBinding.objects.update(reporting_enabled=False)
            disabled=client.get('/api/v1/crm/reports/',params)
            self.assertNotEqual(disabled.data['metrics']['value'], fx.data['metrics']['value'])
            self.assertEqual(client.get('/api/v1/crm/reports/',{**params,'team':str(uuid4())}).status_code,403)

    def test_switch_to_source_prices_revalues_once_and_imports_second_order(self):
        self.row['shipping_fee']=0
        self.run_rows([([self.row],1)])
        old=WebcakeReportOrder.objects.get();pk=old.pk
        second={**self.row,'id':str(uuid4()),'display_id':2}
        cfg=self.c['report_binding']
        cfg.update(price_mode='source',verified_page_currency='VND',replace_fixed_test_price=True,include_source_ids=[self.row['id'],second['id']])
        cfg.pop('amount')
        self.path.write_text(json.dumps(self.c))
        for _ in range(3):
            self.assertEqual(self.run_rows([([self.row,second],2)])['state'],'ready')
        rows=WebcakeReportOrder.objects.filter(state='accepted')
        self.assertEqual(rows.count(),2)
        self.assertEqual(sum(rows.values_list('amount',flat=True)),20000)
        old.refresh_from_db();self.assertEqual(old.pk,pk);self.assertEqual(old.revision,2)
        self.assertEqual(ReportPublication.objects.filter(key__startswith='webcake:').count(),3)
        changed={**self.row,'total_price':20000}
        self.run_rows([([changed,second],2)])
        old.refresh_from_db();self.assertEqual(old.amount,10000);self.assertEqual(old.reason,'content_conflict')

    def test_source_price_requires_verified_currency_and_shipping(self):
        from types import SimpleNamespace
        from .webcake_reporting import source_price
        source=SimpleNamespace(currency='',amount=Decimal('10000'),details={'shipping_fee':0})
        self.assertIsNone(source_price(source,{}))
        cfg={'verified_page_currency':'VND'}
        self.assertEqual(source_price(source,cfg),10000)
        source.currency='PHP';self.assertIsNone(source_price(source,cfg))
        source.currency='';source.details={};self.assertIsNone(source_price(source,cfg))
        source.details={'shipping_fee':2000};self.assertIsNone(source_price(source,cfg))
        self.assertEqual(source_price(source,{**cfg,'total_includes_shipping_verified':True}),8000)
        source.details={'shipping_fee':-1};self.assertIsNone(source_price(source,cfg))
