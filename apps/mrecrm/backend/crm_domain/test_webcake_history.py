from copy import deepcopy
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase
from django.utils import timezone
from . import test_webcake_teams as fixtures
from .models import (WebcakeHistoryRun,WebcakeConnectedPage,WebcakeSourceOrder,WebcakeReportOrder,
                     WebcakeWebhookInbox,Order,SheetDay,ImportBatch,ReportPublication)
from . import webcake_history as history

class HistoryTests(TestCase):
    post=fixtures.TeamReceiverTests.post
    send=fixtures.TeamReceiverTests.send
    setUpBase=fixtures.TeamReceiverTests.setUpBase
    def setUp(self):
        fixtures.TeamReceiverTests.setUp(self)
        self.addCleanup(patch.stopall)
        self.hc={'organization_id':self.anchor.organization_id,'team_uuid':self.team,'token':'synthetic-read-only-token-'*3,'enabled':True,'test_source_ids':[]}
        patch('crm_domain.webcake_history.history_config',return_value=self.hc).start()
        patch('crm_domain.webcake_history.context',return_value=self.ctx).start()
        policy=deepcopy(self.anchor.policy)
        policy.update(dynamic_page=True,location=self.payload['location'])
        policy['report_binding']['page_id']=self.page_id
        self.page=WebcakeConnectedPage.objects.create(page_id=self.page_id,connection=self.anchor,config=policy,name='Books',location=self.payload['location'])
        self.raw={**deepcopy(self.payload),'id':str(uuid4()),'organization_id':self.hc['organization_id'],
                  'page':{'name':'Books'},'inserted_at':timezone.now().isoformat(),'updated_at':timezone.now().isoformat(),
                  'status':0,'is_draft':False,'total_price':1199,'shipping_fee':0,'currency':'PHP','display_id':71}
        self.raw['fields']={'radio_input_2':'Buy Combo 2 Books = 1199 PHP + Freeship'}
        self.url=self.base+'history/'
    def scan(self,rows=None):
        r=self.client.post(self.url,{'team_uuid':self.team,'action':'scan'},format='json')
        self.assertEqual(r.status_code,200,r.data)
        run=WebcakeHistoryRun.objects.get(pk=r.data['uuid'])
        rows=rows if rows is not None else [self.raw]
        with patch('crm_domain.webcake_history.fetch',return_value=(rows,len(rows))):history.process_history()
        run.refresh_from_db();return run
    def commit(self,run):
        r=self.client.post(self.url,{'team_uuid':self.team,'action':'import','run_uuid':str(run.pk)},format='json')
        self.assertEqual(r.status_code,200,r.data)
        for _ in range(len(run.rows)+1):history.process_history()
        run.refresh_from_db();return run
    def test_scan_is_readonly_import_replay_publishes_one_order(self):
        run=self.scan();self.assertEqual(run.state,'ready',run.error_code)
        self.assertEqual(run.results[0]['reason'],'ready')
        self.assertFalse(Order.objects.exists())
        run=self.commit(run);self.assertEqual(run.state,'done',run.error_code)
        self.assertEqual(run.results[0]['reason'],'imported',run.results)
        self.assertEqual(Order.objects.count(),1);self.assertEqual(WebcakeReportOrder.objects.get().amount,1199)
        self.assertTrue(ReportPublication.objects.exists())
        before=list(WebcakeReportOrder.objects.values())
        again=self.scan();self.assertEqual(again.results[0]['reason'],'existing');self.commit(again)
        self.assertEqual(before,list(WebcakeReportOrder.objects.values()));self.assertEqual(Order.objects.count(),1)

    def test_summary_tracks_receipts_without_rewriting_import_audit(self):
        run=self.commit(self.scan())
        run.results[0]['reason']='existing_pending';run.save(update_fields=['results'])
        receipt=WebcakeWebhookInbox.objects.get()
        receipt.attribution={'history_run':str(run.pk)};receipt.save(update_fields=['attribution'])
        for state,attribution,expected in [('accepted',{'history_run':str(run.pk)},'imported'),('accepted',{},'existing'),('excluded',{},'existing_excluded'),('pending',{},'existing_pending')]:
            receipt.state=state;receipt.attribution=attribution;receipt.save(update_fields=['state','attribution'])
            with self.assertNumQueries(1):result=history.summary(run)
            self.assertEqual(result['counts'],[{'code':expected,'label':history.LABELS[expected],'count':1}])
            self.assertEqual(result['results'][0]['reason'],expected)
            run.refresh_from_db();self.assertEqual(run.results[0]['reason'],'existing_pending')
        self.assertEqual(Order.objects.count(),1)
    def test_sheet_overlap_preserves_even_zero(self):
        batch=ImportBatch.objects.create(kind='sheet_metrics',actor_uuid=self.ctx['employee_uuid'],expires_at=timezone.now())
        sheet=SheetDay.objects.create(team_uuid=self.team,date=self.day,batch=batch,people=[{'employee_uuid':self.owner['uuid'],'count':0,'value':'0','ad_cost':'100'}])
        before=deepcopy(sheet.people)
        run=self.scan();self.assertEqual(run.results[0]['reason'],'sheet_overlap')
        self.commit(run);sheet.refresh_from_db();self.assertEqual(sheet.people,before);self.assertFalse(Order.objects.exists())

    def test_delivered_history_keeps_status_and_replay_does_not_double_count(self):
        self.raw['status']=3
        run=self.scan()
        self.assertEqual(run.results[0]['reason'],'ready')
        self.commit(run)
        source=WebcakeSourceOrder.objects.get()
        self.assertEqual(source.details['status'],3)
        self.assertNotIn('verified_form_submission',source.details)
        self.assertEqual(WebcakeReportOrder.objects.get().state,'accepted')
        before=list(WebcakeReportOrder.objects.values())
        self.commit(self.scan())
        self.assertEqual(before,list(WebcakeReportOrder.objects.values()))
        self.assertEqual(Order.objects.count(),1)

    def test_cancel_return_unknown_and_draft_history_never_publish(self):
        for status,draft,expected in [(4,False,'source_status_review'),(5,False,'source_status_review'),
                (6,False,'source_status_review'),(15,False,'source_status_review'),
                (-17,False,'unknown_source_status'),(7,False,'unknown_source_status'),
                (999,False,'unknown_source_status'),('3',False,'unknown_source_status'),
                (True,False,'unknown_source_status'),(3,None,'unknown_source_status'),(3,True,'draft_form')]:
            with self.subTest(status=status,draft=draft):
                self.raw.update(status=status,is_draft=draft)
                run=self.scan()
                self.assertEqual(run.results[0]['reason'],expected)
                self.commit(run)
                self.assertFalse(WebcakeReportOrder.objects.exists())
                self.assertFalse(Order.objects.exists())

    def test_extended_status_requires_verified_persisted_history_run(self):
        from .webcake_reporting import verified_history_submission
        from types import SimpleNamespace
        source=SimpleNamespace(details={'status':3,'is_draft':False,'history_run_uuid':str(uuid4()),'transport':'webcake_api_history'})
        self.assertFalse(verified_history_submission(None,source,self.page.config))

    def test_known_active_fulfilment_statuses_eligible_without_changing_source(self):
        from .webcake_history_status import history_status_issue
        for status in [0,1,2,3,8,9,11,12,13,16,17]:
            row={'status':status,'is_draft':False}
            self.assertIsNone(history_status_issue(row))
            self.assertEqual(row,{'status':status,'is_draft':False})
    def test_sheet_inserted_after_preview_rechecked(self):
        run=self.scan()
        batch=ImportBatch.objects.create(kind='sheet_metrics',actor_uuid=self.ctx['employee_uuid'],expires_at=timezone.now())
        SheetDay.objects.create(team_uuid=self.team,date=self.day,batch=batch,people=[{'employee_uuid':self.owner['uuid'],'count':2,'value':'1000'}])
        self.commit(run);run.refresh_from_db();self.assertEqual(run.results[0]['reason'],'sheet_overlap');self.assertFalse(Order.objects.exists())
    def test_existing_webhook_identity_not_duplicated(self):
        from .webcake_webhook import process_pending
        self.payload.update(self.raw);self.payload['status']='complete'
        # This path verifies transport identity, without changing prior received rows.
        self.send(self.shared);process_pending(self.c)
        before=list(WebcakeWebhookInbox.objects.values())
        run=self.scan();self.assertIn(run.results[0]['reason'],{'existing','existing_pending','existing_conflict'})
        self.commit(run);self.assertEqual(before,list(WebcakeWebhookInbox.objects.values()))
    def test_test_and_unmapped_pages_not_imported_or_leaked(self):
        self.hc['test_source_ids']=[self.raw['id']]
        run=self.scan();self.assertEqual(run.results[0]['reason'],'known_test')
        other={**self.raw,'id':str(uuid4()),'page_id':str(uuid4()),'page':{'name':'Other Team secret'}}
        run=self.scan([other]);self.assertEqual(run.results,[{'reason':'page_unmapped'}])
        self.assertNotIn('Other Team secret',str(history.summary(run)))
        self.assertNotIn(self.raw['phone_number'],str(history.summary(run)))
    def test_test_page_name_requires_review(self):
        self.raw['page']['name']='TEST sample'
        run=self.scan();self.assertEqual(run.results[0]['reason'],'test_page_review');self.commit(run);self.assertFalse(Order.objects.exists())
    def test_pagination_failure_retains_staging_no_business_writes(self):
        r=self.client.post(self.url,{'team_uuid':self.team,'action':'scan'},format='json');run=WebcakeHistoryRun.objects.get(pk=r.data['uuid'])
        with patch('crm_domain.webcake_history.fetch',return_value=([self.raw],2)):history.process_history()
        run.refresh_from_db();self.assertEqual(run.next_page,2);self.assertEqual(run.state,'scanning')
        with patch('crm_domain.webcake_history.fetch',side_effect=history.SyncError('upstream_unavailable')):history.process_history()
        run.refresh_from_db();self.assertEqual(run.state,'failed');self.assertEqual(len(run.rows),1)
        self.assertEqual(self.client.post(self.url,{'team_uuid':self.team,'action':'import','run_uuid':str(run.pk)},format='json').status_code,400)
        self.assertFalse(Order.objects.exists())
    def test_credential_change_and_denied_context_stop_run(self):
        r=self.client.post(self.url,{'team_uuid':self.team,'action':'scan'},format='json');run=WebcakeHistoryRun.objects.get(pk=r.data['uuid'])
        self.hc['token']='replacement'*8
        history.process_history();run.refresh_from_db();self.assertEqual(run.error_code,'configuration_changed')
        r=self.client.post(self.url,{'team_uuid':self.team,'action':'scan'},format='json');run=WebcakeHistoryRun.objects.get(pk=r.data['uuid'])
        from rest_framework.exceptions import PermissionDenied
        with patch('crm_domain.webcake_history.context',side_effect=PermissionDenied()):history.process_history()
        run.refresh_from_db();self.assertEqual(run.error_code,'permission_denied');self.assertFalse(Order.objects.exists())
    def test_permissions_and_unknown_team(self):
        self.assertEqual(self.client.get(self.url,{'team':str(uuid4())}).status_code,403)
        self.ctx['role']='viewer';self.ctx['write_teams']=[]
        self.assertEqual(self.client.post(self.url,{'team_uuid':self.team,'action':'scan'},format='json').status_code,403)
        self.assertEqual(self.client.get(self.url,{'team':self.team}).status_code,200)
        self.assertFalse(WebcakeHistoryRun.objects.exists())
    def test_ineligible_employee_and_draft_hold(self):
        self.owner['webcake_eligible']=False
        run=self.scan();self.assertEqual(run.results[0]['reason'],'employee_unavailable')
        self.owner['webcake_eligible']=True;self.raw['is_draft']=True
        run=self.scan();self.assertEqual(run.results[0]['reason'],'draft_form')
    def test_duplicate_page_and_total_change_fail_closed(self):
        r=self.client.post(self.url,{'team_uuid':self.team,'action':'scan'},format='json');run=WebcakeHistoryRun.objects.get(pk=r.data['uuid'])
        with patch('crm_domain.webcake_history.fetch',return_value=([self.raw],2)):history.process_history()
        with patch('crm_domain.webcake_history.fetch',return_value=([self.raw],2)):history.process_history()
        run.refresh_from_db();self.assertEqual(run.error_code,'duplicate_page');self.assertFalse(Order.objects.exists())

    def test_dynamic_month_start_and_utc_range(self):
        from datetime import datetime, timezone as utc
        for stamp,expected in [('2027-01-01T00:01:00+07:00','2027-01-01'),('2028-02-29T23:59:00+07:00','2028-02-01')]:
            with patch('crm_domain.webcake_history.timezone.now',return_value=datetime.fromisoformat(stamp).astimezone(utc.utc)):
                r=self.client.post(self.url,{'team_uuid':self.team,'action':'scan'},format='json')
            run=WebcakeHistoryRun.objects.get(pk=r.data['uuid']);self.assertEqual(str(run.date_from),expected)
            run.state='done';run.save()

    def test_suspected_duplicate_not_added_and_money_unchanged(self):
        self.raw['fields']={'radio_input_1':'Buy Combo 2 Books = 1199 PHP + Freeship','radio_input_2':'QA BOOK SET'}
        run=self.commit(self.scan());before=list(WebcakeReportOrder.objects.values())
        other={**self.raw,'id':str(uuid4()),'display_id':72}
        again=self.commit(self.scan([other]))
        self.assertEqual(again.results[0]['reason'],'duplicate_auto_excluded')  # ADR-0085
        self.assertEqual(before,list(WebcakeReportOrder.objects.values()));self.assertEqual(Order.objects.count(),1)

    def test_radio3_discovers_known_employee_page_only_on_commit(self):
        self.page.delete()
        self.raw['fields']['radio']={'radio_input_3':' qa_a '}
        run=self.scan()
        self.assertEqual(run.results[0]['reason'],'ready')
        self.assertFalse(WebcakeConnectedPage.objects.exists())
        run=self.commit(run)
        self.assertEqual(run.results[0]['reason'],'imported',run.error_code)
        self.assertEqual(WebcakeConnectedPage.objects.get().connection_id,self.anchor.pk)
        self.assertEqual(str(Order.objects.get().employee_uuid),self.owner['uuid'])
        self.assertEqual(self.commit(self.scan()).results[0]['reason'],'existing')
        self.assertEqual(Order.objects.count(),1)

    def test_flat_radio3_is_supported_and_conflicting_fields_hold(self):
        self.raw['fields']['radio_input_3']='QA_A'
        self.assertEqual(self.scan().results[0]['reason'],'ready')
        self.raw['fields']['radio']={'ads':'OTHER'}
        self.assertEqual(self.scan().results[0]['reason'],'conflicting_ads_code')
        self.assertFalse(Order.objects.exists())

    def test_radio3_wrong_owner_does_not_change_old_page(self):
        from .models import WebcakeEmployeeConnection
        other=str(uuid4());p=deepcopy(self.anchor.policy)
        p['report_binding'].update(employee_uuid=other,employee_code='QA_B')
        WebcakeEmployeeConnection.objects.create(organization_id=self.anchor.organization_id,
            employee_uuid=other,team_uuid=self.team,policy=p,key_digest='b'*64)
        self.ctx['employees'].append({'uuid':other,'team_uuid':self.team,'code':'QA_B','webcake_eligible':True})
        self.raw['fields']['radio']={'radio_input_3':'QA_B'}
        before=list(WebcakeConnectedPage.objects.values())
        run=self.commit(self.scan())
        self.assertEqual(run.results[0]['reason'],'page_ads_code_conflict')
        self.assertEqual(before,list(WebcakeConnectedPage.objects.values()))
        self.assertFalse(Order.objects.exists())

    def test_backfill_before_cutover_report_400_and_replay_keep_old_numbers(self):
        from datetime import timedelta, datetime, time
        from decimal import Decimal
        from .models import WebcakeReportBinding, SalesExchangeRate
        from .sheet_metrics import summarize_report
        from .webcake_reporting import apply_report_sales
        from .report_freshness import webcake_version
        day=timezone.now().astimezone(history.ZONE).date()-timedelta(days=10)
        self.raw['inserted_at']=datetime.combine(day,time(12),history.ZONE).isoformat()
        self.raw['fields']['radio_input_3']='QA_A'
        r=self.client.post(self.url,{'team_uuid':self.team,'action':'scan','date_from':str(day),'date_to':str(day)},format='json')
        self.assertEqual(r.status_code,200,r.data)
        run=WebcakeHistoryRun.objects.get(pk=r.data['uuid'])
        with patch('crm_domain.webcake_history.fetch',return_value=([self.raw],1)):history.process_history()
        run.refresh_from_db();self.assertEqual(run.results[0]['reason'],'ready')
        before=deepcopy(self.page.config)
        person=dict(key='qa',employee_uuid=self.owner['uuid'],team_uuid=self.team,name='QA',employee_code='QA_A')
        base=summarize_report([dict(person,date=str(day),value=None,count=None,ad_cost='12345',cost_complete=True)],
            [person],[day],{self.team:True},'facebook_sheet')
        version=webcake_version(self.ctx,self.team,[day])
        run=self.commit(run)
        self.assertEqual(run.results[0]['reason'],'imported',run.error_code)
        self.page.refresh_from_db();self.assertEqual(self.page.config,before)
        self.assertEqual(str(WebcakeReportBinding.objects.get().date_from),self.day)
        self.assertNotEqual(version,webcake_version(self.ctx,self.team,[day]))
        SalesExchangeRate.objects.create(team_uuid=self.team,month=str(day)[:7],rate=400)
        report=apply_report_sales(base,{},self.ctx,[day],self.team)
        self.assertEqual(report['metrics']['count'],1)
        self.assertEqual(Decimal(report['metrics']['value']),Decimal(1199)*400)
        self.assertEqual(Decimal(report['metrics']['ad_cost']),12345)
        old=list(WebcakeReportOrder.objects.values())
        self.assertEqual(history.import_one(run,run.rows[0],self.ctx,self.hc)['reason'],'existing')
        self.assertEqual(old,list(WebcakeReportOrder.objects.values()))

    def test_date_range_validation_and_known_test_page(self):
        for extra in [{'date_from':self.day},{'date_from':'2026-01-01','date_to':'2026-03-01'},
                      {'date_from':'2099-01-01','date_to':'2099-01-02'}]:
            self.assertEqual(self.client.post(self.url,{'team_uuid':self.team,'action':'scan',**extra},format='json').status_code,400)
        self.hc['test_page_ids']=[self.page_id]
        self.assertEqual(self.commit(self.scan()).results[0]['reason'],'known_test')
        self.assertFalse(Order.objects.exists())

    def test_revoke_employee_after_preview_stops_commit(self):
        run=self.scan();self.owner['webcake_eligible']=False
        run=self.commit(run)
        self.assertEqual(run.results[0]['reason'],'employee_unavailable')
        self.assertFalse(Order.objects.exists())

    def test_new_eligible_code_enrolls_internal_owner_without_api_key(self):
        from .models import WebcakeEmployeeConnection,WebcakeApiConfiguration
        self.page.delete()
        employee=str(uuid4())
        self.ctx['employees'].append({'uuid':employee,'team_uuid':self.team,'code':'NEWEDU','webcake_eligible':True})
        self.raw['fields']['radio_input_3']='NEWEDU'
        before=WebcakeEmployeeConnection.objects.count()
        run=self.scan()
        self.assertEqual(run.results[0]['reason'],'ready')
        self.assertEqual(WebcakeEmployeeConnection.objects.count(),before)
        run=self.commit(run)
        self.assertEqual(run.results[0]['reason'],'imported',run.error_code)
        self.assertEqual(str(Order.objects.get().employee_uuid),employee)
        self.assertFalse(WebcakeApiConfiguration.objects.exists())

    def test_source_history_marker_alone_cannot_bypass_cutover(self):
        from datetime import timedelta
        from .webcake_reporting import history_permits
        row=self.scan().rows[0]
        source=WebcakeSourceOrder(organization_id=self.anchor.organization_id,source_id=row['source_id'],
            display_id=row['display_id'],source_created_at=timezone.now()-timedelta(days=10),known_test=False,
            details={'history_run_uuid':str(uuid4()),'transport':'webcake_api_history'})
        self.assertFalse(history_permits(None,source,self.page.config))
        run=WebcakeHistoryRun.objects.first()
        self.assertFalse(history_permits(run,source,self.page.config))


class AutoReconcileTests(HistoryTests):
    """ADR-0098: the hourly run imports orders whose webhook never came, without anyone pressing a button."""
    def setUp(self):
        super().setUp()
        import os
        patch.dict(os.environ,{'WEBCAKE_AUTO_RECONCILE':'1'}).start()
        patch('crm_domain.webcake_reconcile.connections',return_value=[self.hc]).start()
        patch('crm_domain.webcake_reconcile.team_actor',return_value=self.ctx['employee_uuid']).start()
        patch('crm_domain.webcake_history.history_config',return_value=self.hc).start()
        # The hourly run leaves the last five minutes to the webhook.
        moment=(timezone.now()-timezone.timedelta(minutes=10)).isoformat()
        self.raw.update(inserted_at=moment,updated_at=moment)

    def cycle(self,rows):
        from .webcake_reconcile import auto_reconcile
        with patch('crm_domain.webcake_history.fetch',return_value=(rows,len(rows))):
            for _ in range(len(rows)+4):
                if not history.process_history():auto_reconcile()

    def test_missing_order_is_imported_and_the_run_waits_an_hour(self):
        from .webcake_reconcile import auto_reconcile
        self.assertTrue(auto_reconcile())
        self.cycle([self.raw])
        run=WebcakeHistoryRun.objects.get()
        self.assertEqual(run.state,'done',run.error_code)
        self.assertEqual(Order.objects.count(),1)
        self.assertFalse(auto_reconcile())  # next run only after an hour
        later=timezone.now()+timezone.timedelta(minutes=61)
        self.assertTrue(auto_reconcile(now=later))
        self.assertEqual(WebcakeHistoryRun.objects.count(),2)

    def test_disabled_by_default(self):
        import os
        from .webcake_reconcile import auto_reconcile
        with patch.dict(os.environ,{'WEBCAKE_AUTO_RECONCILE':'0'}):
            self.assertFalse(auto_reconcile())
        self.assertFalse(WebcakeHistoryRun.objects.exists())

    def test_cancelled_status_is_reported_and_dropped_only_when_configured(self):
        import os
        from .models import Audit
        from .webcake_reconcile import auto_reconcile
        auto_reconcile();self.cycle([self.raw])
        self.assertEqual(Order.objects.count(),1)
        cancelled={**self.raw,'status':6}
        auto_reconcile(now=timezone.now()+timezone.timedelta(minutes=61));self.cycle([cancelled])
        report=Audit.objects.filter(action='webcake_reconcile.import').order_by('-created_at').first()
        self.assertEqual(report.after['status_review'],[{'display_id':'71','status':6,'dropped':False}])
        self.assertEqual(Order.objects.count(),1)
        with patch.dict(os.environ,{'WEBCAKE_RECONCILE_DROP_STATUSES':'6'}):
            auto_reconcile(now=timezone.now()+timezone.timedelta(minutes=122));self.cycle([cancelled])
        self.assertEqual(WebcakeReportOrder.objects.get().state,'excluded')
        self.assertFalse(Order.objects.exists())
