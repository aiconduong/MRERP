from copy import deepcopy
from datetime import datetime, time, timedelta
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase
from .test_webcake_history import HistoryTests
from .models import WebcakeSalesReconciliation, WebcakeReportOrder, WebcakeWebhookInbox, Order, WebcakeConnectedPage
from . import sales_reconciliation as rec
from . import webcake_history as history


class SalesReconciliationTests(TestCase):
    history_setup=HistoryTests.setUp
    setUpBase=HistoryTests.setUpBase
    post=HistoryTests.post
    send=HistoryTests.send
    scan=HistoryTests.scan
    commit=HistoryTests.commit

    def setUp(self):
        self.history_setup()
        self.day=rec.source_date(self.raw['inserted_at']).astimezone(rec.ZONE).date()
        self.commit(self.scan())
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),1)

    def create_run(self):
        return WebcakeSalesReconciliation.objects.create(team_uuid=self.team,actor_uuid=self.ctx['employee_uuid'],
            organization_id=self.hc['organization_id'],date_from=self.day,until=datetime.combine(self.day,time.max,tzinfo=rec.ZONE),
            credential_revision=history.revision(self.hc),scope=rec.page_scope(self.team))

    def check(self,rows=None):
        run=self.create_run(); rows=[self.raw] if rows is None else rows
        with patch('crm_domain.webcake_history.fetch',return_value=(rows,len(rows))):
            rec.process_reconciliation();rec.process_reconciliation()
        run.refresh_from_db();self.assertEqual(run.state,'complete',run.error_code)
        return run

    def test_two_scans_match_one_ledger_without_writing_orders_or_customer_log(self):
        before=list(Order.objects.values()),list(WebcakeReportOrder.objects.values()),list(WebcakeWebhookInbox.objects.values())
        run=self.check();e=run.evidence[str(self.day)]
        self.assertTrue(e['complete'],e)
        self.assertEqual(sum(p['accepted'] for p in e['people'].values()),1)
        self.check()
        self.assertEqual(before,(list(Order.objects.values()),list(WebcakeReportOrder.objects.values()),list(WebcakeWebhookInbox.objects.values())))
        self.assertNotIn(self.raw['full_name'],str(rec.public(run)))
        self.assertNotIn(self.hc['token'],str(rec.public(run)))

    def test_matching_report_uses_certificate_and_new_receipt_invalidates_it(self):
        from .sheet_metrics import summarize_report
        from .webcake_reporting import apply_report_sales
        report=WebcakeReportOrder.objects.get();uid=str(report.binding.employee_uuid)
        person=dict(key='p',employee_uuid=uid,team_uuid=self.team,name='QA',employee_code='QA_A')
        base=summarize_report([dict(person,date=str(self.day),value=None,count=None,ad_cost='25',
            cost_complete=True,cost_window_complete=True,ratio_scope='configured_sources')],[person],[self.day],{self.team:True},'facebook_sheet')
        old=apply_report_sales(deepcopy(base),{},self.ctx,[self.day],self.team)
        # %CPQC uses recorded sales (approved 11/11); the certificate only marks the day reconciled.
        self.assertFalse(old['groups']['employee_date'][0]['sales_reconciled'])
        self.check()
        new=apply_report_sales(deepcopy(base),{},self.ctx,[self.day],self.team)
        self.assertTrue(new['groups']['employee_date'][0]['sales_reconciled'],new['groups']['employee_date'])
        self.assertTrue(new['metrics']['ratio_applicable'],new['groups']['employee_date'])
        for key in ('value','ad_cost','count'):self.assertEqual(old['metrics'][key],new['metrics'][key])
        receipt=WebcakeWebhookInbox.objects.get();receipt.review_version+=1;receipt.save()
        self.assertFalse(rec.evidence_for(self.team,[self.day])[str(self.day)]['complete'])

    def test_zero_day_needs_source_page_witness_and_complete_scan(self):
        run=self.create_run();run.until=datetime.combine(self.day+timedelta(days=1),time.max,tzinfo=rec.ZONE)
        run.rows=[history.sanitized(self.raw,self.hc)]
        e=rec.reconcile(run,self.ctx)
        zero=e[str(self.day+timedelta(days=1))]
        self.assertTrue(zero['complete'],zero)
        self.assertTrue(all(p['confirmed_zero'] for p in zero['people'].values()))
        run.rows=[]
        self.assertFalse(rec.reconcile(run,self.ctx)[str(self.day)]['complete'])

    def test_pending_missing_price_wrong_owner_and_missing_source_block(self):
        receipt=WebcakeWebhookInbox.objects.get();receipt.state='pending';receipt.save()
        self.assertFalse(self.check().evidence[str(self.day)]['complete'])
        receipt.state='accepted';receipt.employee_uuid=uuid4();receipt.save()
        self.assertFalse(self.check().evidence[str(self.day)]['complete'])
        receipt.employee_uuid=WebcakeReportOrder.objects.get().binding.employee_uuid;receipt.save()
        r=deepcopy(self.raw);r['fields']={};r['total_price']=None
        self.assertFalse(self.check([r]).evidence[str(self.day)]['complete'])
        self.assertFalse(self.check([]).evidence[str(self.day)]['complete'])

    def test_price_change_same_count_second_pass_is_not_complete(self):
        run=self.create_run()
        with patch('crm_domain.webcake_history.fetch',return_value=([self.raw],1)):rec.process_reconciliation()
        raw=deepcopy(self.raw);raw['shipping_fee']=99
        with patch('crm_domain.webcake_history.fetch',return_value=([raw],1)):rec.process_reconciliation()
        run.refresh_from_db();self.assertEqual(run.error_code,'source_changed_during_scan')

    def test_unknown_page_scope_change_duplicates_and_permission_fail_closed(self):
        run=self.create_run();p=self.page;p.name='rename';p.config={**p.config,'changed':True};p.save()
        rec.process_reconciliation();run.refresh_from_db();self.assertEqual(run.error_code,'page_scope_changed')
        run=self.create_run()
        with patch('crm_domain.webcake_history.fetch',return_value=([self.raw,self.raw],2)):rec.process_reconciliation()
        run.refresh_from_db();self.assertEqual(run.error_code,'duplicate_page')
        run=self.create_run()
        from rest_framework.exceptions import PermissionDenied
        with patch('crm_domain.webcake_history.context',side_effect=PermissionDenied()):rec.process_reconciliation()
        run.refresh_from_db();self.assertEqual(run.error_code,'permission_denied')

    def test_current_day_never_claims_closed_cutoff(self):
        run=self.create_run();run.until=rec.source_date(self.raw['inserted_at']);run.rows=[history.sanitized(self.raw,self.hc)]
        e=rec.reconcile(run,self.ctx)[str(self.day)]
        self.assertFalse(e['complete']);self.assertIn('day_in_progress',e['issues'])

    def test_api_scope_and_redaction(self):
        url=self.base+'reconciliation/'
        body=dict(team_uuid=self.team,date_from=str(self.day),date_to=str(self.day))
        self.assertEqual(self.client.post(url,body,format='json').status_code,202)
        self.assertEqual(self.client.get(url,{'team':str(uuid4())}).status_code,403)
        for role in ('ads','staff','accountant'):
            self.ctx['role']=role
            self.assertEqual(self.client.post(url,body,format='json').status_code,403)
            self.assertEqual(self.client.get(url,{'team':self.team}).status_code,403)

# Do not collect the imported fixture class as a second test suite.
del HistoryTests
