import os
import tempfile
from copy import deepcopy
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
from types import SimpleNamespace
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from .models import WebcakeEmployeeConnection, WebcakeConnectedPage, WebcakeReportOrder, WebcakeWebhookInbox, Audit
from .webcake_setup import ZONE
from .test_webcake_webhook import WebhookTests

class SetupTests(TestCase):
    def setUp(self):
        WebhookTests.setUp(self)
        self.c['dynamic_webhook_connections']=True
        self.c['webhook_public_url']='https://qa.example/api/v1/crm/webcake-test/receive/'
        self.ctx.update(employee_uuid=self.c['report_webhook']['actor_uuid'])
        self.owner=self.ctx['employees'][0]
        self.owner.update(name='QA A',code='QA_A',webcake_eligible=True)
        self.team=self.owner['team_uuid']
        self.policy={'profile':'books_php_v1','version':1,'default_currency':'PHP','product_aliases':{}}
        self.mapping=patch('crm_domain.webcake_team_mapping.team_policy',return_value=self.policy);self.mapping.start()
        self.setup_mapping=patch('crm_domain.webcake_setup.team_policy',return_value=self.policy);self.setup_mapping.start()
        patch('crm_domain.webcake_setup.config',return_value=self.c).start()
        patch.dict(os.environ,{'WEBCAKE_CONNECTION_KEYS_DIR':str(Path(self.directory.name)/'keys')}).start()
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token=self.ctx)
        self.day=timezone.now().astimezone(ZONE).date().isoformat()
    def post(self,action='create',employee=None,**extra):
        return self.client.post('/api/v1/crm/webcake/setup/',{'action':action,'employee_uuid':employee or self.owner['uuid'],'date_from':self.day,**extra},format='json')
    def test_create_is_idempotent_and_secrets_not_in_list_or_audit(self):
        a=self.post();self.assertEqual(a.status_code,200,a.data)
        b=self.post();self.assertEqual(a.data['header'],b.data['header'])
        self.assertEqual(WebcakeEmployeeConnection.objects.count(),1)
        listing=self.client.get('/api/v1/crm/webcake/setup/')
        self.assertEqual(listing.status_code,200)
        secret=a.data['header']['Authorization']
        self.assertNotIn(secret,str(listing.data));self.assertNotIn(secret,str(list(Audit.objects.values())))
        self.assertEqual(a['Cache-Control'],'no-store, private')
    def test_scope_role_and_eligibility(self):
        self.assertEqual(self.post(employee=str(uuid4())).status_code,403)
        self.owner['webcake_eligible']=False
        self.assertEqual(self.post().status_code,403)
        self.owner['webcake_eligible']=True
        for role in ['accountant','staff','ads']:
            self.ctx['role']=role
            self.assertEqual(self.post().status_code,403)
    def test_ads_only_reads_own_key(self):
        a=self.post()
        self.ctx.update(role='ads',employee_uuid=self.owner['uuid'],team_uuid=self.team)
        self.assertEqual(self.post('configuration').data['header'],a.data['header'])
        self.assertEqual(self.post('configuration',employee=str(uuid4())).status_code,403)
    def test_disabled_connection_and_missing_file_fail_closed(self):
        self.post();row=WebcakeEmployeeConnection.objects.get()
        (Path(self.directory.name)/'keys'/f'{row.pk}.json').write_text('{}')
        self.assertEqual(self.post('configuration').status_code,400)
        row.enabled=False;row.save()
        self.assertEqual(self.post('configuration').status_code,403)
    def test_no_past_cutover_and_no_implicit_key_rotation(self):
        yesterday=(timezone.now().astimezone(ZONE).date()-timedelta(days=1)).isoformat()
        self.assertEqual(self.post(date_from=yesterday).status_code,400)
        self.assertFalse(WebcakeEmployeeConnection.objects.exists())

    def test_cutover_preserves_existing_sheet_money(self):
        from .models import SheetDay, ImportBatch
        batch=ImportBatch.objects.create(kind='sheet_metrics',actor_uuid=self.ctx['employee_uuid'],expires_at=timezone.now())
        SheetDay.objects.create(team_uuid=self.team,date=self.day,batch=batch,people=[{'employee_uuid':self.owner['uuid'],'count':2,'value':'1000'}])
        self.assertEqual(self.post().status_code,400)
        self.assertFalse(WebcakeEmployeeConnection.objects.exists())

    def test_different_team_and_unavailable_profile(self):
        self.owner['team_uuid']=str(uuid4())
        self.assertEqual(self.post().status_code,403)
        self.owner['team_uuid']=self.team
        with patch('crm_domain.webcake_setup.team_policy',return_value={'profile':'unavailable'}):
            self.assertEqual(self.post().status_code,403)

    def test_locked_owner_stops_worker_publication(self):
        created=self.post()
        payload={**self.payload,'location':f'https://www.webcake.me/preview/{uuid4()}/','fields':{'radio':{'pick':'Buy Combo 2 Books = 1199 PHP + Freeship'}}}
        r=APIClient().post('/api/v1/crm/webcake-test/receive/',payload,format='json',HTTP_AUTHORIZATION=created.data['header']['Authorization'])
        self.assertEqual(r.status_code,202)
        self.owner['webcake_eligible']=False
        from .webcake_webhook import process_pending
        with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx): process_pending(self.c)
        self.assertFalse(WebcakeReportOrder.objects.exists())
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason,'permission_denied')
    def test_two_owners_new_pages_and_replays_share_endpoint(self):
        source_time=timezone.now().astimezone(ZONE).replace(microsecond=0)
        a=self.post();self.assertEqual(a.status_code,200,a.data)
        second={**self.owner,'uuid':str(uuid4()),'code':'QA_B','name':'QA B'}
        self.ctx['employees'].append(second)
        b=self.post(employee=second['uuid']);self.assertEqual(b.status_code,200,b.data)
        self.assertNotEqual(a.data['header'],b.data['header'])
        from .webcake_webhook import process_pending
        for index,(person,cfg) in enumerate([(self.owner,a),(second,b)]):
            for page_index in range(2):
                payload={**self.payload,'display_id':1,'location':f'https://www.webcake.me/preview/{uuid4()}/',
                    'inserted_at':source_time.strftime('%Y-%m-%d %H:%M:%S'),
                    'phone_number':f'0900000{index}{page_index}9','fields':{'radio':{'pick':'Buy Combo 2 Books = 1199 PHP + Freeship'}}}
                for repeat in range(2):
                    r=APIClient().post('/api/v1/crm/webcake-test/receive/',payload,format='json',HTTP_AUTHORIZATION=cfg.data['header']['Authorization'])
                    self.assertIn(r.status_code,[200,202],r.data)
                    with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx): process_pending(self.c)
        self.assertEqual(WebcakeConnectedPage.objects.count(),4)
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),4)
        for person in [self.owner,second]:
            rows=WebcakeReportOrder.objects.filter(binding__employee_uuid=person['uuid'])
            self.assertEqual(rows.count(),2);self.assertEqual(sum(r.amount for r in rows),2398)
        self.assertTrue(all(r.receive_count==2 for r in WebcakeWebhookInbox.objects.all()))
        for row in WebcakeReportOrder.objects.select_related('source'):
            self.assertEqual(row.source.source_created_at,source_time)
            self.assertEqual(row.date,source_time.date())
