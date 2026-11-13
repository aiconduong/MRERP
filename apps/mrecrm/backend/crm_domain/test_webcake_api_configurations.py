import json
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from rest_framework.test import APIClient

from . import test_webcake_setup as fixtures
from .models import (Audit, Order, SheetDay, WebcakeEmployeeConnection, WebcakeApiConfiguration,
    WebcakePageApiEvidence, WebcakeConnectedPage, WebcakeWebhookInbox, WebcakeReportOrder)
from .webcake_dynamic import key_digest


class ApiConfigurationTests(TestCase):
    post = fixtures.SetupTests.post

    def setUp(self):
        fixtures.SetupTests.setUp(self)
        self.old_header = self.post().data['header']['Authorization']
        self.anchor = WebcakeEmployeeConnection.objects.get()
        self.shared = 'Bearer ' + 'synthetic-shared-' * 4
        self.c['shared_ads_pilots'] = [{'enabled': True, 'scope': 'team', 'anchor_connection': str(self.anchor.pk),
            'organization_id': self.anchor.organization_id, 'team_uuid': self.team,
            'new_employee_report_from': self.day, 'key_digest': key_digest(self.shared[7:])}]
        self.base = '/api/v1/crm/webcake/manage/'
        self.request_id = str(uuid4())
        self.page_id = str(uuid4())
        self.payload.update(page_id=self.page_id, location=f'https://www.webcake.me/preview/{self.page_id}/',
            currency='PHP', total_price=None, fields={'radio':{'ads':'QA_A','pick':'Buy Combo 2 Books = 1199 PHP + Freeship'}})

    def create(self, scope='team', **extra):
        return self.client.post(self.base+'configurations/', {'name':'API QA', 'scope':scope,
            'team_uuid':self.team, 'employee_uuid':self.owner['uuid'], 'request_id':self.request_id, **extra}, format='json')

    def config(self, key):
        return self.client.post(self.base+'configuration/', {'configuration_id':key,'employee_uuid':self.owner['uuid']},format='json')

    def send(self, header, **extra):
        with patch.dict('os.environ', {'CRM_ENV':'test'}):
            return APIClient().post('/api/v1/crm/webcake-test/receive/', {**self.payload,**extra},format='json',HTTP_AUTHORIZATION=header)

    def pages(self, **extra):
        return self.client.get(self.base+'pages/', {'employee':self.owner['uuid'],**extra})

    def test_create_retry_no_rotation_no_money_and_no_secret_in_inventory(self):
        before = {m.__name__:list(m.objects.values()) for m in [Order,SheetDay,WebcakeEmployeeConnection,WebcakeWebhookInbox,WebcakeReportOrder]}
        r = self.create();self.assertEqual(r.status_code,201,r.data)
        again=self.create();self.assertEqual(again.status_code,200);self.assertEqual(r.data['id'],again.data['id'])
        self.assertEqual(WebcakeApiConfiguration.objects.count(),1)
        info=self.config(r.data['id']);self.assertEqual(info.status_code,200,info.data)
        self.assertNotEqual(info.data['header']['Authorization'],self.old_header)
        inventory=self.client.get(self.base)
        self.assertNotIn(info.data['header']['Authorization'],str(inventory.data))
        self.assertNotIn(WebcakeApiConfiguration.objects.get().key_digest,str(inventory.data))
        self.assertNotIn(info.data['header']['Authorization'],str(list(Audit.objects.values())))
        self.assertEqual(before,{m.__name__:list(m.objects.values()) for m in [Order,SheetDay,WebcakeEmployeeConnection,WebcakeWebhookInbox,WebcakeReportOrder]})
        self.assertEqual(self.create(name='changed').status_code,400)

    def test_personal_then_team_duplicate_updates_evidence_not_order_totals(self):
        self.assertEqual(self.send(self.old_header).status_code,202)
        first=self.pages().data['results'][0]
        self.assertEqual(first['last_api']['id'],'personal:'+str(self.anchor.pk))
        self.assertEqual(self.send(self.shared).status_code,200)
        page=self.pages().data['results'][0]
        self.assertEqual(page['last_api']['id'],'team:'+str(self.anchor.pk))
        self.assertEqual(len(page['observed_apis']),2)
        self.assertEqual(WebcakeWebhookInbox.objects.count(),1)
        self.assertEqual(WebcakePageApiEvidence.objects.count(),2)
        self.assertEqual(self.pages(configuration='personal:'+str(self.anchor.pk)).data['count'],0)
        self.assertEqual(self.pages(configuration='team:'+str(self.anchor.pk)).data['count'],1)
        self.assertEqual(self.send(self.shared).status_code,200)
        self.assertEqual(WebcakePageApiEvidence.objects.get(configuration_id='team:'+str(self.anchor.pk)).receipt_count,2)
        from .webcake_webhook import process_pending
        with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx):
            process_pending(self.c); process_pending(self.c)
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),1)
        self.assertEqual(Order.objects.count(),1)

    def test_additional_personal_and_team_receive_and_revoke_independently(self):
        personal=self.create('personal');self.assertEqual(personal.status_code,201,personal.data)
        ph=self.config(personal.data['id']).data['header']['Authorization']
        team=self.create(request_id=str(uuid4()));self.assertEqual(team.status_code,201,team.data)
        th=self.config(team.data['id']).data['header']['Authorization']
        self.assertEqual(self.send(ph).status_code,202)
        self.assertEqual(self.send(th).status_code,200)
        self.assertEqual(self.pages().data['results'][0]['last_api']['id'],team.data['id'])
        deleted=self.client.delete(self.base+'configuration/',{'configuration_id':personal.data['id'],'version':1,'confirm':True},format='json')
        self.assertEqual(deleted.status_code,200)
        self.assertEqual(self.send(ph).status_code,401)
        self.assertEqual(self.send(th).status_code,200)
        self.assertEqual(self.send(self.old_header).status_code,200)
        self.assertEqual(self.config(personal.data['id']).status_code,403)
        self.assertEqual(WebcakeWebhookInbox.objects.count(),1)

    def test_history_without_evidence_is_not_inferred(self):
        WebcakeConnectedPage.objects.create(page_id=self.page_id,connection=self.anchor,config={},location=self.payload['location'])
        page=self.pages().data['results'][0]
        self.assertIsNone(page['last_api'])
        self.assertEqual(self.pages(configuration='unverified').data['count'],1)
        self.assertEqual(self.client.get(self.base).data['unverified_pages'],1)

    def test_payload_cannot_forge_api_and_rejected_delivery_does_not_change_evidence(self):
        self.assertEqual(self.send(self.old_header, configuration_id='team:'+str(self.anchor.pk)).status_code,202)
        before=list(WebcakePageApiEvidence.objects.values())
        self.assertEqual(self.send(self.shared,fields={'radio':{'ads':'UNKNOWN'}}).status_code,202)
        self.assertEqual(self.send('Bearer '+ 'wrong'*12).status_code,401)
        self.assertEqual(before,list(WebcakePageApiEvidence.objects.values()))
        self.assertNotIn('configuration_id',WebcakeWebhookInbox.objects.get().payload)

    def test_rename_reflects_in_page_evidence_after_revoke_history_remains(self):
        c=self.create();key=c.data['id'];token=self.config(key).data['header']['Authorization']
        self.send(token)
        rename=self.client.patch(self.base+'configuration/',{'configuration_id':key,'version':1,'name':'Tên mới'},format='json')
        self.assertEqual(rename.status_code,200)
        self.assertEqual(self.pages().data['results'][0]['last_api']['name'],'Tên mới')
        self.client.delete(self.base+'configuration/',{'configuration_id':key,'version':2,'confirm':True},format='json')
        self.assertTrue(self.pages().data['results'][0]['last_api']['deleted'])
        self.assertEqual(WebcakeConnectedPage.objects.count(),1)
        self.assertEqual(WebcakeWebhookInbox.objects.count(),1)

    def test_scope_and_eligibility_and_read_scope_do_not_allow_creation(self):
        for role in ['ads','viewer','accountant']:
            self.ctx['role']=role;self.assertEqual(self.create().status_code,403)
        self.ctx.update(role='leader',team_read_access=True,write_teams=[])
        self.assertEqual(self.create().status_code,403)
        self.ctx['write_teams']=self.ctx['teams']
        self.assertEqual(self.create(team_uuid=str(uuid4())).status_code,403)
        self.assertEqual(self.create('personal',employee_uuid=str(uuid4())).status_code,403)
        self.owner['webcake_eligible']=False;self.assertEqual(self.create().status_code,403)
        self.assertFalse(WebcakeApiConfiguration.objects.exists())

    def test_new_employee_personal_creates_ownership_without_touching_existing(self):
        new={**self.owner,'uuid':str(uuid4()),'code':'QA_B'};self.ctx['employees'].append(new)
        before=self.anchor.policy.copy()
        r=self.create('personal',employee_uuid=new['uuid']);self.assertEqual(r.status_code,201,r.data)
        self.assertEqual(WebcakeEmployeeConnection.objects.count(),2)
        self.anchor.refresh_from_db();self.assertEqual(self.anchor.policy,before)

    def test_file_failure_rolls_back_creation(self):
        with patch('crm_domain.webcake_api_configurations.save_secret',side_effect=OSError):
            self.assertEqual(self.create().status_code,400)
        self.assertFalse(WebcakeApiConfiguration.objects.exists())

    def test_new_api_stale_request_cannot_bypass_revocation(self):
        from .webcake_dynamic import authenticate, resolve
        from rest_framework.exceptions import AuthenticationFailed
        r=self.create('personal');key=r.data['id'];token=self.config(key).data['header']['Authorization']
        stale=authenticate(self.c,token)
        self.client.delete(self.base+'configuration/',{'configuration_id':key,'version':1,'confirm':True},format='json')
        with self.assertRaises(AuthenticationFailed): resolve(stale,self.payload)
        self.assertFalse(WebcakePageApiEvidence.objects.exists())

    def test_outside_scope_cannot_see_page_evidence(self):
        self.send(self.old_header)
        self.ctx['teams']=[]
        self.assertEqual(self.pages().status_code,403)
        inventory=self.client.get(self.base).data
        self.assertEqual(inventory['api_filters'],[])
        self.assertEqual(inventory['unverified_pages'],0)
