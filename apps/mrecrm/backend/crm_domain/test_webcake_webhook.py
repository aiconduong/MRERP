from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from .models import WriteLock, WebcakeWebhookInbox, WebcakeReportOrder


class WebhookTests(TestCase):
    def setUp(self):
        import tempfile, os, json
        from pathlib import Path
        self.directory=tempfile.TemporaryDirectory(); self.addCleanup(self.directory.cleanup)
        self.blacklist=Path(self.directory.name)/'phone-blacklist.json'
        self.blacklist.write_text(json.dumps({'version':1,'entries':[]}),encoding='utf-8')
        self.env=patch.dict(os.environ,{'WEBCAKE_BLACKLIST_PATH':str(self.blacklist)});self.env.start();self.addCleanup(self.env.stop)
        WriteLock.objects.get_or_create(pk=2)
        page=str(uuid4()); employee=str(uuid4()); team=str(uuid4())
        self.c={'enabled':True,'token':'synthetic-'*10,'report_webhook':{
            'enabled':True,'publish_enabled':True,'verified_form_submitted':True,'source_timezone':'UTC','product':'Synthetic product',
            'organization_id':'synthetic','actor_uuid':str(uuid4()),'team_uuid':team,
            'location':f'https://example.com/preview/{page}/',
            'report_binding':{'employee_uuid':employee,'employee_code':'QA','page_id':page,'currency':'VND',
                'price_mode':'source','verified_page_currency':'VND','date_from':'2026-01-01','new_orders_from':'2026-01-01T00:00:00Z'}}}
        self.ctx={'role':'leader','teams':[{'uuid':team}],'employees':[{'uuid':employee,'team_uuid':team}]}
        self.payload={'display_id':3,'inserted_at':timezone.now().isoformat(),'location':self.c['report_webhook']['location'],
            'full_name':'Synthetic','phone_number':'0900000001','status':0,'total_price':10000,'shipping_fee':0}
        self.client=APIClient()
        self.mock=patch('crm_domain.webcake_test.config',return_value=self.c).start();self.addCleanup(patch.stopall)

    def send(self, **changes):
        return APIClient().post('/api/v1/crm/webcake-test/receive/',{**self.payload,**changes},format='json',HTTP_AUTHORIZATION='Bearer '+self.c['token'])

    def process(self):
        from .webcake_webhook import process_pending
        with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx): process_pending(self.c)

    def test_durable_duplicate_and_authentication(self):
        self.assertEqual(self.send().status_code,202)
        self.assertEqual(self.send().status_code,200)
        row=WebcakeWebhookInbox.objects.get();self.assertEqual(row.receive_count,2)
        self.assertEqual(WebcakeReportOrder.objects.count(),0)
        self.assertEqual(self.send(location='https://wrong.example/').status_code,400)
        self.assertEqual(self.client.post('/api/v1/crm/webcake-test/receive/',self.payload,format='json').status_code,401)
        self.assertEqual(WebcakeWebhookInbox.objects.count(),1)

    def test_batch_prefetch_requires_authorized_context(self):
        from .webcake_webhook import process_pending
        # 28/11/2026: only a Team with a Facebook ad account in CRM asks Facebook at all.
        from .models import CampaignConnection, CampaignAccount
        CampaignAccount.objects.create(connection=CampaignConnection.objects.create(team_uuid=self.c['report_webhook']['team_uuid']),
            account_id='act_9',name='QA',currency='USD',timezone='UTC')
        self.send()
        row=WebcakeWebhookInbox.objects.get()
        row.attribution={'version':1};row.payload['location']+='?ad_id=12';row.save(update_fields=['attribution','payload'])
        with patch('crm_domain.webcake_sync.authorize',side_effect=PermissionError),patch('crm_domain.webcake_order_attribution.prefetch_ads') as prefetch,patch('crm_domain.webcake_webhook.process_one'):
            process_pending(self.c)
            prefetch.assert_called_once_with([])
        with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx),patch('crm_domain.webcake_order_attribution.prefetch_ads') as prefetch,patch('crm_domain.webcake_webhook.process_one'):
            process_pending(self.c)
            self.assertEqual([r.pk for r in prefetch.call_args.args[0]],[row.pk])

    def test_verified_receipts_do_not_wait_behind_new_metadata_batch(self):
        from datetime import timedelta
        from .models import WebcakeAdsIdentity
        from .webcake_webhook import process_pending
        # 28/11/2026: only a Team with a Facebook ad account in CRM asks Facebook at all.
        from .models import CampaignConnection, CampaignAccount
        CampaignAccount.objects.create(connection=CampaignConnection.objects.create(team_uuid=self.c['report_webhook']['team_uuid']),
            account_id='act_9',name='QA',currency='USD',timezone='UTC')
        self.send();self.send(display_id=4)
        rows=list(WebcakeWebhookInbox.objects.order_by('pk'))
        for row,ad in zip(rows,['12','13']):
            row.attribution={'version':1};row.payload['location']+='?ad_id='+ad;row.save(update_fields=['attribution','payload'])
        WebcakeAdsIdentity.objects.create(key='ad:12',evidence={'ad_id':'12','campaign_id':'34','account_id':'act_9','campaign_name':'QA'},expires_at=timezone.now()+timedelta(hours=1))
        with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx),patch('crm_domain.webcake_order_attribution.prefetch_ads') as prefetch,patch('crm_domain.webcake_webhook.process_one') as process:
            self.assertEqual(process_pending(self.c),1)
            prefetch.assert_not_called()
            process.assert_called_once_with(rows[0].pk,self.c)

    def test_conflicting_price_never_overwrites_delivery(self):
        self.send();self.send(total_price=350000)
        row=WebcakeWebhookInbox.objects.get();self.assertEqual(row.payload['total_price'],10000)
        self.assertEqual(row.reason,'content_conflict');self.assertIsNone(row.next_attempt_at)

    def test_nested_customer_reprocess_keeps_raw_evidence_and_one_order(self):
        from .models import Order
        from .webcake_webhook import digest
        self.send()
        row = WebcakeWebhookInbox.objects.get()
        data = dict(row.payload)
        data['fields'] = {'full_name': data.pop('full_name'), 'phone_number': data.pop('phone_number')}
        row.payload = data
        row.payload_hash = digest(data)
        row.reason = 'missing_customer_fields'
        row.save()
        self.process()
        row.refresh_from_db()
        self.assertEqual(row.state, 'accepted')
        self.assertEqual(row.payload, data)
        self.assertEqual(Order.objects.get().customer_name, 'Synthetic')
        self.assertEqual(WebcakeReportOrder.objects.get().amount, 10000)
        for _ in range(2):
            row.next_attempt_at = timezone.now()
            row.save()
            self.process()
        self.assertEqual(Order.objects.count(), 1)
        self.assertEqual(WebcakeReportOrder.objects.count(), 1)

    def test_customer_fallback_only_for_missing_fields(self):
        from .webcake_customer import customer_data, customer_issue
        self.assertEqual(customer_data({'full_name':'Top','fields':{'full_name':'Nested'}})['full_name'], 'Top')
        self.assertEqual(customer_data({'full_name':' ','fields':{'full_name':'Nested'}})['full_name'], 'Nested')
        self.assertEqual(customer_issue({'full_name':{'bad':1},'fields':{'full_name':'Nested'}}), 'missing_customer_name')
        self.assertEqual(customer_issue({'full_name':'Name','phone_number':'bad','fields':{'phone_number':'0900000001'}}), 'invalid_customer_phone')

    def test_explicit_second_page_keeps_identity_and_money_separate(self):
        page=str(uuid4())
        self.c['report_webhook']['additional_pages']=[{
            'location':f'https://example.com/preview/{page}/',
            'report_binding':{**self.c['report_webhook']['report_binding'],'page_id':page}}]
        self.send();self.process()
        for _ in range(3):
            self.send(location=f'https://example.com/preview/{page}/',total_price=350000,phone_number='0900000002')
            self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.count(),2)
        self.assertEqual(WebcakeReportOrder.objects.count(),2)
        self.assertEqual(sum(WebcakeReportOrder.objects.values_list('amount',flat=True)),360000)
        self.assertEqual(WebcakeWebhookInbox.objects.get(page_id=page).receive_count,3)

    def test_two_new_submissions_same_phone_keep_first_drop_repeat(self):
        # ADR-0085: the first order is recorded, the repeat is dropped without review.
        self.send();self.send(display_id=2);self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),1)
        first,repeat=sorted(WebcakeWebhookInbox.objects.all(),key=lambda r:(r.received_at,int(r.display_id),str(r.pk)))
        self.assertEqual(first.state,'accepted')
        self.assertEqual((repeat.state,repeat.reason),('excluded','duplicate_auto_excluded'))
        self.send();self.send(display_id='2');self.process()
        self.assertEqual(WebcakeReportOrder.objects.count(),1)

    def test_permission_failure_and_transient_retry(self):
        from .webcake_webhook import process_pending
        self.send()
        with patch('crm_domain.webcake_sync.authorize',side_effect=TimeoutError): process_pending(self.c)
        row=WebcakeWebhookInbox.objects.get();self.assertEqual(row.reason,'erp_unavailable');self.assertIsNotNone(row.next_attempt_at)
        row.next_attempt_at=timezone.now();row.save()
        with patch('crm_domain.webcake_sync.authorize',side_effect=ValueError): process_pending(self.c)
        row.refresh_from_db();self.assertEqual(row.reason,'permission_denied');self.assertIsNone(row.next_attempt_at)
        self.assertEqual(WebcakeReportOrder.objects.count(),0)

    def test_long_erp_outage_recovers_without_provider_resend(self):
        from .webcake_webhook import process_pending
        self.send()
        for attempt in range(9):
            WebcakeWebhookInbox.objects.update(next_attempt_at=timezone.now())
            with patch('crm_domain.webcake_sync.authorize', side_effect=TimeoutError):
                process_pending(self.c)
            row = WebcakeWebhookInbox.objects.get()
            self.assertEqual(row.attempts, attempt + 1)
            self.assertIsNotNone(row.next_attempt_at)
            self.assertLessEqual((row.next_attempt_at-timezone.now()).total_seconds(), 900)
        WebcakeWebhookInbox.objects.update(next_attempt_at=timezone.now())
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().state, 'accepted')
        self.send(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.count(), 1)

    def test_failed_receipt_does_not_block_other_customer(self):
        from .webcake_webhook import process_pending, process_one
        self.send()
        failed = WebcakeWebhookInbox.objects.get().pk
        self.send(display_id=4, phone_number='0900000002')
        def process(pk, config):
            if pk == failed:
                raise RuntimeError('synthetic failure')
            return process_one(pk, config)
        with patch('crm_domain.webcake_webhook.process_one', side_effect=process), patch(
                'crm_domain.webcake_sync.authorize', return_value=self.ctx):
            process_pending(self.c)
        row = WebcakeWebhookInbox.objects.get(pk=failed)
        self.assertEqual(row.reason, 'processing_retry')
        self.assertIsNotNone(row.next_attempt_at)
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='4').state, 'accepted')
        WebcakeWebhookInbox.objects.filter(pk=failed).update(next_attempt_at=timezone.now())
        self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 2)

    def test_existing_pull_orders_replayed_without_new_money(self):
        from .models import WebcakeSourceOrder
        from .webcake_reporting import publish_orders
        from .webcake_sync import source_date
        from django.db import transaction
        for display in (2,3):
            d={**self.payload,'display_id':display,'page_id':self.c['report_webhook']['report_binding']['page_id'],'is_draft':False}
            WebcakeSourceOrder.objects.create(organization_id='synthetic',source_id=uuid4(),display_id=str(display),
                source_created_at=source_date(d['inserted_at']),source_updated_at=source_date(d['inserted_at']),
                amount=10000,currency='',details=d,last_seen_at=timezone.now())
        with transaction.atomic(): publish_orders(self.c['report_webhook'],self.ctx)
        before=list(WebcakeReportOrder.objects.order_by('pk').values_list('pk','revision','amount'))
        for _ in range(3):
            self.send(display_id=2);self.send(display_id=3);self.process()
        self.assertEqual(list(WebcakeReportOrder.objects.order_by('pk').values_list('pk','revision','amount')),before)
        self.assertEqual(WebcakeWebhookInbox.objects.filter(state='accepted').count(),2)

    def test_version_scope_and_no_customer_fields(self):
        from types import SimpleNamespace
        from .report_freshness import webcake_version
        from datetime import date
        self.send();self.process()
        ctx={**self.ctx,'employee_uuid':self.c['report_webhook']['report_binding']['employee_uuid']}
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token=ctx)
        query={'team':self.c['report_webhook']['team_uuid'],'from':'2026-01-01','to':'2026-12-31'}
        # Reports allow at most the normal date-range limit; use today's month.
        today=timezone.localdate();query.update({'from':today.replace(day=1).isoformat(),'to':today.isoformat()})
        good=self.client.get('/api/v1/crm/reports/webcake-version/',query)
        self.assertEqual(good.status_code,200);self.assertEqual(set(good.data),{'version'})
        denied=self.client.get('/api/v1/crm/reports/webcake-version/',{**query,'team':str(uuid4())})
        self.assertEqual(denied.status_code,403)
        self.assertIn(APIClient().get('/api/v1/crm/reports/webcake-version/',query).status_code,(401,403))

    def test_draft_and_invalid_price_do_not_contribute(self):
        self.send(status='Draft form');self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().state,'excluded')
        self.send(display_id=4,total_price=True);self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='4').reason,'invalid_date_or_price')
        self.assertEqual(WebcakeReportOrder.objects.count(),0)

    def test_missing_employee_permission_is_permanent(self):
        self.send();self.ctx['employees']=[];self.process()
        row=WebcakeWebhookInbox.objects.get();self.assertEqual(row.reason,'permission_denied');self.assertIsNone(row.next_attempt_at)
        self.assertEqual(WebcakeReportOrder.objects.count(),0)

    def test_webhook_then_pull_same_page_order_keeps_single_ledger(self):
        from .webcake_sync import sync_once
        from .models import WebcakeSourceOrder
        self.send();self.process()
        source=WebcakeSourceOrder.objects.get();canonical=source.source_id
        c={**self.c['report_webhook'],'token':'synthetic-token','test_source_ids':[]}
        data={**self.payload,'id':str(uuid4()),'organization_id':c['organization_id'],
            'page_id':c['report_binding']['page_id'],'is_draft':False,'currency':None}
        with patch('crm_domain.webcake_sync.load_config',return_value=c), patch('crm_domain.webcake_sync.authorize',return_value=self.ctx),patch('crm_domain.webcake_sync.fetch_page',return_value=([data],1)):
            self.assertEqual(sync_once(force=True)['state'],'ready')
        self.assertEqual(WebcakeSourceOrder.objects.count(),1)
        self.assertEqual(WebcakeSourceOrder.objects.get().source_id,canonical)
        self.assertEqual(WebcakeReportOrder.objects.get().amount,10000)
        self.assertNotEqual(WebcakeReportOrder.objects.get().reason,'content_conflict')


from django.test import TransactionTestCase
from django.db import connection, close_old_connections
from concurrent.futures import ThreadPoolExecutor


class ConcurrentWebhookTests(TransactionTestCase):
    setUp=WebhookTests.setUp

    def test_simultaneous_deliveries_have_one_identity(self):
        if connection.vendor!='postgresql': self.skipTest('PostgreSQL row-lock test')
        def send():
            close_old_connections()
            try:
                response=APIClient().post('/api/v1/crm/webcake-test/receive/',self.payload,format='json',HTTP_AUTHORIZATION='Bearer '+self.c['token'])
                return response.status_code
            finally: close_old_connections()
        with ThreadPoolExecutor(max_workers=4) as pool: statuses=list(pool.map(lambda _:send(),range(4)))
        self.assertEqual(sorted(statuses),[200,200,200,202])
        self.assertEqual(WebcakeWebhookInbox.objects.get().receive_count,4)

    def test_parallel_repeat_records_only_the_first_and_replay(self):
        if connection.vendor!='postgresql': self.skipTest('PostgreSQL row-lock test')
        from .webcake_webhook import process_one
        for n in (10,11):
            result=APIClient().post('/api/v1/crm/webcake-test/receive/',{**self.payload,'display_id':n},format='json',HTTP_AUTHORIZATION='Bearer '+self.c['token'])
            self.assertEqual(result.status_code,202)
        def process(pk):
            close_old_connections()
            try:process_one(pk,self.c)
            finally:close_old_connections()
        with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx):
            with ThreadPoolExecutor(max_workers=2) as pool:list(pool.map(process,list(WebcakeWebhookInbox.objects.values_list('pk',flat=True))))
        # ADR-0085: whichever runs first, the earliest received order is recorded and the repeat dropped.
        first,repeat=sorted(WebcakeWebhookInbox.objects.all(),key=lambda r:(r.received_at,int(r.display_id),str(r.pk)))
        self.assertEqual(first.state,'accepted')
        self.assertEqual((repeat.state,repeat.reason),('excluded','duplicate_auto_excluded'))
        first.next_attempt_at=timezone.now();first.save()
        with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx):
            with ThreadPoolExecutor(max_workers=2) as pool:list(pool.map(process,[first.pk,first.pk,repeat.pk]))
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),1)
        self.assertEqual(WebcakeReportOrder.objects.get().amount,10000)
