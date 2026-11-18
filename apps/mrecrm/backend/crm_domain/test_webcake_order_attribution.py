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

    def test_mismatch_repeat_is_dropped_and_first_waits_for_the_employee(self):
        # ADR-0085: a repeat is dropped whoever ran the ad; the first order still needs the person.
        self.receipt(101,'BBB',phone='0900000001');self.receipt(102,'BBB',phone='0900000001')
        for _ in range(3):self.process()  # one uncached Ads lookup per worker pass
        repeat=WebcakeWebhookInbox.objects.get(display_id='102')
        self.assertEqual((repeat.state,repeat.reason),('excluded','duplicate_auto_excluded'))
        g=self.groups()[0];self.assertEqual(g['flags'],['ads_mismatch']);self.assertEqual(len(g['rows']),1)
        self.assertEqual(self.post_batch(self.batch(g)).status_code,400)
        self.assertEqual(self.post_batch(self.batch(g,employee=self.ctx['employees'][0]['uuid'])).status_code,200)
        self.process();self.assertEqual(Order.objects.count(),1)

    def assign(self,row,employee,**extra):
        row.refresh_from_db()
        body={'version':row.review_version,'action':'assign_employee','employee_uuid':employee,'reason':'Đã hỏi người chạy',**extra}
        return self.client.post(f'/api/v1/crm/webcake/review/{row.pk}/',body,format='json')

    def unidentified(self,display=301,error='invalid_data',radio='ZZZ',**kw):
        # The form code names nobody here, so the form-code fallback does not settle the order.
        row=self.receipt(display,radio=radio,**kw)
        with patch('crm_domain.webcake_order_attribution.lookup',side_effect=MetaError(error)):self.process()
        row.refresh_from_db();return row

    def test_unidentified_ads_order_is_recorded_for_the_chosen_employee(self):
        row=self.unidentified()
        self.assertEqual((row.state,row.reason),('pending','ads_lookup_invalid_data'))
        listed=next(r for r in self.client.get('/api/v1/crm/webcake/review/').data['results'] if r['uuid']==str(row.pk))
        self.assertTrue(listed['assignable'])
        self.assertIsNone(listed['suggested_employee_uuid'])
        self.assertEqual({p['uuid'] for p in listed['employees']},{e['uuid'] for e in self.ctx['employees']})
        chosen=self.ctx['employees'][1]['uuid']
        self.assertEqual(self.assign(row,chosen).status_code,200)
        with patch('crm_domain.webcake_order_attribution.lookup',side_effect=MetaError('invalid_data')):self.process()
        row.refresh_from_db();self.assertEqual(row.state,'accepted')
        report=WebcakeReportOrder.objects.get(state='accepted')
        self.assertEqual(str(report.binding.employee_uuid),chosen)
        self.assertEqual(str(Order.objects.get().employee_uuid),chosen)

    def test_assign_employee_is_refused_outside_its_cases(self):
        row=self.unidentified()
        self.assertEqual(self.assign(row,str(uuid4())).status_code,400)  # not an employee of the Team
        self.assertEqual(self.assign(row,self.ctx['employees'][0]['uuid'],version=999).status_code,409)
        transient=self.unidentified(302,'network')  # temporary errors retry by themselves
        self.assertEqual(transient.reason,'ads_lookup_network')
        self.assertEqual(self.assign(transient,self.ctx['employees'][0]['uuid']).status_code,400)
        self.ctx['write_teams']=[]  # Leader without write access to this Team
        self.ctx['role']='leader'
        self.assertIn(self.assign(row,self.ctx['employees'][0]['uuid']).status_code,{403,404})
        self.ctx['role']='ads'
        self.assertEqual(self.assign(row,self.ctx['employees'][0]['uuid']).status_code,403)
        row.refresh_from_db();self.assertEqual(row.attribution_decision,{})

    def test_choice_is_dropped_when_the_ads_evidence_changes(self):
        row=self.unidentified()
        self.assertEqual(self.assign(row,self.ctx['employees'][1]['uuid']).status_code,200)
        self.evidence['campaign_name']='AAA-VIT-Product'  # access granted meanwhile: the ad now reads AAA
        self.process()
        row.refresh_from_db()
        # New evidence (ad AAA, form code unknown): the earlier choice no longer applies.
        self.assertEqual((row.state,row.reason),('pending','radio_identity_unverified'))
        self.assertFalse(WebcakeReportOrder.objects.exists())

    def test_ungranted_ad_account_is_recorded_by_the_form_code(self):
        # ADR-0085 (18/11): like the Sheet, the form's Ads code decides when the ad cannot be read.
        for display,error in ((321,'invalid_data'),(322,'permission')):
            row=self.unidentified(display,error,radio='BBB',phone='09100'+str(display))
            self.assertEqual(row.state,'accepted',row.reason)
            report=WebcakeReportOrder.objects.get(source__display_id=str(display))
            self.assertEqual(str(report.binding.employee_uuid),self.ctx['employees'][1]['uuid'])
        # A temporary Facebook error never falls back to the form code.
        held=self.unidentified(323,'network',radio='BBB',phone='0910000323')
        self.assertEqual((held.state,held.reason),('pending','ads_lookup_network'))
        # A reviewer's earlier choice wins over the form code.
        row=self.unidentified(324,radio='ZZZ',phone='0910000324')
        self.assertEqual(self.assign(row,self.ctx['employees'][0]['uuid']).status_code,200)
        with patch('crm_domain.webcake_order_attribution.lookup',side_effect=MetaError('invalid_data')):self.process()
        row.refresh_from_db();self.assertEqual(row.state,'accepted')

    def test_unidentified_repeat_and_blacklisted_orders_are_dropped(self):
        self.receipt(311,phone='0900000009');self.process()
        repeat=self.unidentified(312,phone='0900000009')
        self.assertEqual((repeat.state,repeat.reason),('excluded','duplicate_auto_excluded'))
        with patch('crm_domain.webcake_review.check',return_value=(1,True)):
            blocked=self.unidentified(313,phone='0900000010')
        self.assertEqual((blocked.state,blocked.reason),('excluded','phone_blacklisted'))
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),1)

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
