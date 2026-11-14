from copy import deepcopy
from unittest.mock import patch
from uuid import uuid4
from django.utils import timezone
from django.test import TestCase
from rest_framework.test import APIClient
from .test_webcake_webhook import WebhookTests
from .models import WebcakeWebhookInbox, WebcakeReportOrder, CampaignConnection, CampaignAccount, Order
from .webcake_order_attribution import ids
from .reader_client import MetaError


class AttributionTests(TestCase):
    send = WebhookTests.send
    process = WebhookTests.process
    def setUp(self):
        WebhookTests.setUp(self)
        employee=self.c['report_webhook']['report_binding']['employee_uuid'];team=self.c['report_webhook']['team_uuid']
        self.ctx.update(employee_uuid=str(uuid4()),write_teams=[{'uuid':team}])
        self.ctx['employees']=[{'uuid':employee,'team_uuid':team,'name':'Person A','code':'AAA','webcake_eligible':True},
            {'uuid':str(uuid4()),'team_uuid':team,'name':'Person B','code':'BBB','webcake_eligible':True}]
        connection=CampaignConnection.objects.create(team_uuid=team)
        CampaignAccount.objects.create(connection=connection,account_id='act_12',name='Test account',currency='USD',timezone='UTC')
        self.evidence={'ad_id':'123','campaign_id':'456','account_id':'act_12','campaign_name':'AAA-VIT-Product'}
        self.reader=patch('crm_domain.webcake_order_attribution.lookup',return_value=self.evidence);self.reader.start();self.addCleanup(self.reader.stop)
        self.client.force_authenticate(user=type('U',(),{'is_authenticated':True})(),token=self.ctx)

    def receipt(self,display,radio='AAA',phone=None,ad=True):
        self.send(display_id=display,phone_number=phone or '09000'+str(display).zfill(5))
        row=WebcakeWebhookInbox.objects.get(display_id=str(display))
        row.payload['fields']={'radio_input_3':radio}
        if ad:row.payload['location']+='?utm_content=123&utm_id=456'
        from .webcake_webhook import digest
        row.payload_hash=digest(row.payload);row.attribution={'version':1};row.save()
        return row

    def groups(self):
        response=self.client.get('/api/v1/crm/webcake/review/groups/')
        self.assertEqual(response.status_code,200,response.data)
        return response.data['results']

    def batch(self,g,action='keep',employee=None,rows=None):
        return {'request_id':str(uuid4()),'group_key':g['key'],'rows':[{k:r[k] for k in ('uuid','version','token')} for r in (rows or g['rows'])],
            'action':action,'employee_uuid':employee,'reason':'Đã đối chiếu nguồn'}

    def post_batch(self,b):return self.client.post('/api/v1/crm/webcake/review/batch/',b,format='json')

    def test_ads_code_from_performance_employees_identifies_eligible_person(self):
        # ERP employees carry the HR code; CPQC's performance_employees carry the Ads
        # code (DUONGEDU for MRE078). Webcake must recognize the same person.
        person=self.ctx['employees'][0]
        person['code']='MRE901'
        self.ctx['performance_employees']=[{**person,'code':'DUO'}]
        self.evidence['campaign_name']='DUO-VIT-Product'
        self.receipt(201,radio='DUO');self.process();self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),1)
        self.assertEqual(str(WebcakeReportOrder.objects.get().binding.employee_uuid),str(person['uuid']))

    def test_ads_code_shared_by_two_people_is_not_guessed(self):
        a,b=self.ctx['employees']
        a['code']='MRE901';b['code']='MRE902'
        self.ctx['performance_employees']=[{**a,'code':'DUO'},{**b,'code':'DUO'}]
        self.evidence['campaign_name']='DUO-VIT-Product'
        self.receipt(202,radio='DUO');self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),0)
        self.assertNotEqual(WebcakeWebhookInbox.objects.get(display_id='202').state,'accepted')

    def test_same_person_and_radio_fallback_publish_once(self):
        self.receipt(101);self.receipt(102,ad=False);self.process();self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),2)
        self.assertEqual(Order.objects.count(),2)
        self.assertEqual(sum(Order.objects.values_list('value',flat=True)),20000)

    def test_two_people_shared_page_and_old_ledger_unchanged(self):
        self.send();self.process()
        old=list(WebcakeReportOrder.objects.values());oldorder=list(Order.objects.values())
        self.receipt(101,'BBB',ad=False);self.process()
        self.assertEqual(WebcakeReportOrder.objects.count(),2)
        self.assertEqual(WebcakeReportOrder.objects.get(pk=old[0]['id']).__dict__['amount'],old[0]['amount'])
        self.assertEqual(list(Order.objects.filter(pk=oldorder[0]['uuid']).values()),oldorder)
        self.assertEqual(Order.objects.exclude(pk=oldorder[0]['uuid']).get().employee_uuid,uuid4().__class__(self.ctx['employees'][1]['uuid']))

    def test_mismatch_group_partial_batch_idempotent(self):
        for i in range(101,106):self.receipt(i,'BBB')
        self.process();g=self.groups()[0]
        self.assertEqual(len(g['rows']),5);self.assertEqual(g['flags'],['ads_mismatch'])
        b=self.batch(g,employee=self.ctx['employees'][1]['uuid'],rows=g['rows'][:4])
        self.assertEqual(self.post_batch(b).status_code,200)
        self.assertEqual(self.post_batch(b).status_code,200)
        self.process()
        self.assertEqual(Order.objects.count(),4)
        self.assertEqual(len(self.groups()[0]['rows']),1)
        self.assertTrue(all(str(v)==self.ctx['employees'][1]['uuid'] for v in Order.objects.values_list('employee_uuid',flat=True)))

    def test_stale_batch_atomic(self):
        self.receipt(101,'BBB');self.receipt(102,'BBB');self.process()
        g=self.groups()[0];b=self.batch(g,employee=self.ctx['employees'][0]['uuid'])
        WebcakeWebhookInbox.objects.filter(display_id='102').update(review_version=200)
        self.assertEqual(self.post_batch(b).status_code,409)
        self.assertEqual(WebcakeWebhookInbox.objects.filter(attribution_decision={}).count(),2)

    def test_both_flags_exclude_without_employee(self):
        self.receipt(101,'BBB',phone='0900000001');self.receipt(102,'BBB',phone='0900000001');self.process()
        g=self.groups()[0];self.assertEqual(set(g['flags']),{'ads_mismatch','suspected_duplicate'})
        self.assertEqual(self.post_batch(self.batch(g,'exclude')).status_code,200)
        self.process();self.assertEqual(Order.objects.count(),0)
        self.assertEqual(WebcakeWebhookInbox.objects.filter(state='excluded').count(),2)

    def test_both_flags_keep_requires_employee_and_one_confirmation(self):
        self.receipt(101,'BBB',phone='0900000001');self.receipt(102,'BBB',phone='0900000001');self.process()
        g=self.groups()[0]
        self.assertEqual(self.post_batch(self.batch(g)).status_code,400)
        self.assertEqual(self.post_batch(self.batch(g,employee=self.ctx['employees'][0]['uuid'])).status_code,200)
        self.process();self.assertEqual(Order.objects.count(),2)

    def test_lookup_outage_is_not_radio_fallback(self):
        self.receipt(101)
        with patch('crm_domain.webcake_order_attribution.lookup',side_effect=MetaError('network')):self.process()
        row=WebcakeWebhookInbox.objects.get();self.assertEqual(row.reason,'ads_lookup_network');self.assertIsNotNone(row.next_attempt_at)
        self.assertEqual(Order.objects.count(),0)

    def test_changed_evidence_invalidates_approval(self):
        self.receipt(101,'BBB');self.process();g=self.groups()[0]
        self.assertEqual(self.post_batch(self.batch(g,employee=self.ctx['employees'][1]['uuid'])).status_code,200)
        self.evidence['campaign_name']='AAA-VIT-Changed name'
        self.process();self.assertEqual(Order.objects.count(),0)
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason,'ads_mismatch')

    def test_scope_read_and_batch_denied(self):
        self.receipt(101,'BBB');self.process();g=self.groups()[0];b=self.batch(g,employee=self.ctx['employees'][0]['uuid'])
        ctx={**self.ctx,'teams':[],'write_teams':[]}
        self.client.force_authenticate(user=type('U',(),{'is_authenticated':True})(),token=ctx)
        self.assertEqual(self.groups(),[]);self.assertEqual(self.post_batch(b).status_code,403)
        self.client.force_authenticate(user=type('U',(),{'is_authenticated':True})(),token={**self.ctx,'role':'ads'})
        self.assertEqual(self.client.get('/api/v1/crm/webcake/review/groups/').status_code,403)

    def test_id_parser_conflicts_and_legacy_names(self):
        self.assertEqual(ids({'location':'https://example.com/?utm_campaign=old-name&utm_content=video'}),{})
        for q in ['ad_id=1&ad_id=2','utm_id=bad','utm_content={{ad.id}}','ad_id=bad','campaign_id=1&utm_id=2']:
            with self.assertRaises(MetaError):ids({'location':'https://example.com/?'+q})

    def test_same_group_100_receipts(self):
        for i in range(1000,1100):self.receipt(i,'BBB')
        for _ in range(5):self.process()
        groups=self.groups();self.assertEqual(len(groups),1);self.assertEqual(len(groups[0]['rows']),100)


from django.test import TransactionTestCase
from django.db import connection, close_old_connections
from unittest import skipUnless


@skipUnless(connection.vendor=='postgresql','Row-lock concurrency requires PostgreSQL')
class AttributionConcurrencyTests(TransactionTestCase):
    setUp=AttributionTests.setUp
    send=AttributionTests.send
    process=AttributionTests.process
    receipt=AttributionTests.receipt
    groups=AttributionTests.groups
    batch=AttributionTests.batch

    def test_two_simultaneous_approvals_one_wins(self):
        from concurrent.futures import ThreadPoolExecutor
        self.receipt(101,'BBB');self.process();g=self.groups()[0]
        first=self.batch(g,employee=self.ctx['employees'][0]['uuid'])
        second={**first,'request_id':str(uuid4())}
        def submit(body):
            close_old_connections()
            try:
                client=APIClient();client.force_authenticate(user=type('U',(),{'is_authenticated':True})(),token=self.ctx)
                return client.post('/api/v1/crm/webcake/review/batch/',body,format='json').status_code
            finally:close_old_connections()
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses=list(pool.map(submit,[first,second]))
        self.assertEqual(sorted(responses),[200,409])
        self.process();self.process();self.assertEqual(Order.objects.count(),1)
