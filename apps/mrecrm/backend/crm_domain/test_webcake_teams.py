from copy import deepcopy
from uuid import uuid4
from django.test import TestCase
from unittest.mock import patch
from . import test_webcake_api_configurations as fixtures
from .models import WebcakeEmployeeConnection, WebcakeApiConfiguration, WebcakeConnectedPage, WebcakeWebhookInbox, WebcakeReportOrder, Order, SheetDay, ReportPublication

class TeamReceiverTests(TestCase):
    setUpBase=fixtures.ApiConfigurationTests.setUp
    post=fixtures.ApiConfigurationTests.post
    send=fixtures.ApiConfigurationTests.send
    def setUp(self):
        self.setUpBase()
        self.ctx['webcake_teams']=deepcopy(self.ctx['teams'])
        for t in self.ctx['webcake_teams']:t.setdefault('name','EDU')
        self.ctx['teams']=deepcopy(self.ctx['webcake_teams'])
        self.ctx['write_teams']=deepcopy(self.ctx['teams'])
        self.ctx['team_read_access']=True
        patch('crm_domain.webcake_sync.authorize',return_value=self.ctx).start()
    def listing(self):return self.client.get(self.base)
    def team_config(self,team=None):return self.client.post(self.base+'team-configuration/',{'team_uuid':team or self.team},format='json')
    def allocate(self,page=None,employee=None,team=None):return self.client.post(self.base+'allocate/',{'page_id':page or self.page_id,'employee_uuid':employee or self.owner['uuid'],'team_uuid':team or self.team},format='json')
    def team_pages(self):return self.client.get(self.base+'pages/',{'team':self.team})
    def test_lists_empty_teams_excludes_backoffice_from_erp_scope(self):
        other={'uuid':str(uuid4()),'name':'Team chưa có người','code':'T2'}
        back={'uuid':str(uuid4()),'name':'Đã đổi tên','code':'B'}
        self.ctx['teams'] += [other,back];self.ctx['webcake_teams'].append(other);self.ctx['write_teams'].append(other)
        result=self.listing();self.assertEqual(result.status_code,200,result.data)
        self.assertEqual({t['uuid'] for t in result.data['teams']},{self.team,other['uuid']})
        self.assertEqual(self.client.get(self.base+'pages/',{'team':back['uuid']}).status_code,403)
        self.assertEqual(self.team_config(back['uuid']).status_code,403)
    def test_reuses_existing_team_api_and_does_not_rotate_or_change_money(self):
        before=list(WebcakeEmployeeConnection.objects.values())
        a=self.team_config();b=self.team_config()
        self.assertEqual(a.status_code,200,a.data);self.assertEqual(a.data,b.data)
        self.assertEqual(a.data['id'],'team:'+str(self.anchor.pk))
        self.assertEqual(before,list(WebcakeEmployeeConnection.objects.values()))
        self.assertFalse(WebcakeApiConfiguration.objects.exists())
    def test_empty_team_can_create_one_independent_key_no_employee(self):
        t={'uuid':str(uuid4()),'name':'New Team','code':'NT'}
        for k in ['teams','write_teams','webcake_teams']:self.ctx[k].append(t)
        a=self.team_config(t['uuid']);self.assertEqual(a.status_code,201,a.data)
        self.assertEqual(self.team_config(t['uuid']).data['id'],a.data['id'])
        self.assertEqual(WebcakeApiConfiguration.objects.count(),1)
        api=WebcakeApiConfiguration.objects.get();self.assertIsNone(api.anchor.employee_uuid)
        r=self.client.post(self.base+'configuration/',{'team_uuid':t['uuid'],'configuration_id':a.data['id']},format='json')
        self.assertEqual(r.status_code,200,r.data)
        self.assertNotIn(r.data['header']['Authorization'],str(self.listing().data))
        self.assertFalse(Order.objects.exists())
    def test_team_credential_missing_ads_receives_page_then_allocate_publishes_once(self):
        self.payload['fields']['radio'].pop('ads')
        r=self.send(self.shared);self.assertEqual(r.status_code,202,r.data)
        page=WebcakeConnectedPage.objects.get(pk=self.page_id);self.assertIsNone(page.connection.employee_uuid)
        self.assertEqual(self.team_pages().data['count'],1)
        from .webcake_webhook import process_pending
        process_pending(self.c)
        receipt=WebcakeWebhookInbox.objects.get();self.assertEqual(receipt.reason,'unassigned_employee')
        self.assertFalse(WebcakeReportOrder.objects.exists())
        r=self.allocate();self.assertEqual(r.status_code,200,r.data)
        process_pending(self.c)
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),1,list(WebcakeWebhookInbox.objects.values('reason','config_hash','next_attempt_at')))
        self.assertEqual(Order.objects.count(),1)
        self.assertTrue(ReportPublication.objects.exists())
        amount=WebcakeReportOrder.objects.get().amount
        self.send(self.shared);process_pending(self.c)
        self.assertEqual(Order.objects.count(),1)
        self.assertEqual(WebcakeReportOrder.objects.get().amount,amount)
        self.assertEqual(self.allocate().status_code,200)
        from datetime import date
        from decimal import Decimal
        from .sheet_metrics import summarize_report
        from .webcake_reporting import apply_report_sales
        day=date.fromisoformat(self.day)
        person=dict(key='qa',employee_uuid=self.owner['uuid'],team_uuid=self.team,name='QA',employee_code='QA_A')
        base=summarize_report([dict(person,date=self.day,value=None,count=None,ad_cost='25',cost_complete=True)],[person],[day],{self.team:True},'facebook_sheet')
        result=apply_report_sales(deepcopy(base),{},self.ctx,[day],self.team)
        self.assertEqual(result['metrics']['count'],1)
        self.assertEqual(Decimal(result['metrics']['value']),Decimal('477202'))
        self.assertEqual(Decimal(result['metrics']['ad_cost']),25)
        self.assertEqual(apply_report_sales(result,{},self.ctx,[day],self.team)['metrics'],result['metrics'])
    def test_allocation_does_not_rewrite_booked_owner_or_historical_cells(self):
        self.send(self.shared)
        from .webcake_webhook import process_pending
        process_pending(self.c)
        before={m.__name__:list(m.objects.values()) for m in [Order,SheetDay,WebcakeReportOrder]}
        other={**self.owner,'uuid':str(uuid4())};self.ctx['employees'].append(other)
        self.assertEqual(self.allocate(employee=other['uuid']).status_code,400)
        self.assertEqual(before,{m.__name__:list(m.objects.values()) for m in [Order,SheetDay,WebcakeReportOrder]})
    def test_team_view_scoped_and_write_denied(self):
        self.ctx['role']='viewer';self.ctx['write_teams']=[]
        self.assertEqual(self.listing().status_code,200)
        self.assertEqual(self.team_config().status_code,403)
        self.assertEqual(self.allocate().status_code,403)
        self.assertEqual(self.client.post(self.base+'configuration/',{'team_uuid':self.team,'configuration_id':'team:'+str(self.anchor.pk)},format='json').status_code,403)
    def test_cross_team_page_never_moves(self):
        self.payload['fields']['radio'].pop('ads');self.send(self.shared)
        page=WebcakeConnectedPage.objects.get(pk=self.page_id)
        page.connection.team_uuid=uuid4();page.connection.save()
        self.assertEqual(self.send(self.shared).data['reason'],'page_owner_conflict')
        self.assertEqual(self.allocate().status_code,403)
    def test_employee_from_other_team_rejected(self):
        self.payload['fields']['radio'].pop('ads');self.send(self.shared)
        self.assertEqual(self.allocate(employee=str(uuid4())).status_code,403)
        self.owner['webcake_eligible']=False
        self.assertEqual(self.allocate().status_code,403)

    def test_unknown_code_on_new_page_keeps_team_without_guessing_employee(self):
        r=self.send(self.shared,fields={'radio':{'ads':'NOT-IN-ERP'}})
        self.assertEqual(r.status_code,202,r.data)
        page=WebcakeConnectedPage.objects.get(pk=self.page_id)
        self.assertEqual(str(page.connection.team_uuid),self.team)
        self.assertIsNone(page.connection.employee_uuid)
        self.assertFalse(Order.objects.exists())

    def test_new_team_key_authentication_and_revocation_and_erp_outage(self):
        self.c['shared_ads_pilots']=[]
        r=self.team_config();self.assertEqual(r.status_code,201,r.data)
        token=self.client.post(self.base+'configuration/',{'team_uuid':self.team,'configuration_id':r.data['id']},format='json').data['header']['Authorization']
        self.payload['fields']['radio'].pop('ads')
        self.assertEqual(self.send(token).status_code,202)
        self.assertEqual(self.team_pages().data['count'],1)
        self.ctx['webcake_teams']=[]
        self.assertEqual(self.send(token).status_code,403)
        self.assertEqual(WebcakeWebhookInbox.objects.count(),1)
