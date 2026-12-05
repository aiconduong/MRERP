import json
import os
import tempfile
from pathlib import Path
from unittest import skipUnless
from django.test import SimpleTestCase
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4
from django.utils import timezone
from .test_webcake_webhook import WebhookTests
from .models import WebcakeWebhookInbox, WebcakeReportOrder, Order
from .webcake_blacklist import normalize_phone, update, read, parse_numbers


class BlacklistFileOwnershipTests(SimpleTestCase):
    @skipUnless(os.name != 'nt' and hasattr(os, 'geteuid') and os.geteuid() == 0, 'Linux API root/worker UID regression')
    def test_atomic_replace_keeps_private_worker_ownership(self):
        from .webcake_blacklist import atomic_write
        with tempfile.TemporaryDirectory() as root:
            p = Path(root) / 'phone-blacklist.json'
            p.write_text('{}')
            os.chown(p, 1001, 1001)
            value = {'version': 2, 'entries': []}
            atomic_write(p, value)
            self.assertEqual((p.stat().st_uid, p.stat().st_gid, p.stat().st_mode & 0o777), (1001, 1001, 0o600))
            self.assertEqual(json.loads(p.read_text()), value)



class BlacklistTests(WebhookTests):
    def test_active_list_filters_before_pagination_without_changing_file(self):
        ctx = self.auth()
        numbers = ['090%07d' % i for i in range(55)]
        update(ctx, 1, numbers, True, 'QA')
        update(ctx, 2, [numbers[0]], False, 'QA unblocked')
        before = self.blacklist.read_bytes()
        url = '/api/v1/crm/webcake/blacklist/'
        active = self.client.get(url, {'state':'blocked'})
        self.assertEqual(active.status_code,200)
        self.assertEqual(active.data['count'],54)
        self.assertEqual(len(active.data['results']),50)
        self.assertTrue(all(r['blocked'] for r in active.data['results']))
        self.assertEqual(len(self.client.get(url,{'state':'blocked','page':2}).data['results']),4)
        self.assertEqual(self.client.get(url,{'state':'unblocked'}).data['count'],1)
        self.assertEqual(self.client.get(url).data['count'],55)
        self.assertEqual(self.client.get(url,{'state':'blocked','search':numbers[0]}).data['count'],0)
        self.assertEqual(self.client.get(url,{'state':'wrong'}).status_code,400)
        self.assertEqual(self.blacklist.read_bytes(),before)

    def test_review_exposes_nested_name_and_source_time(self):
        self.send()
        row = WebcakeWebhookInbox.objects.get()
        row.payload['fields'] = {'full_name': row.payload.pop('full_name')}
        row.reason = 'missing_customer_fields'
        row.save()
        self.auth()
        response = self.client.get('/api/v1/crm/webcake/review/')
        self.assertEqual(response.status_code, 200)
        result = response.data['results'][0]
        self.assertEqual(result['name'], 'Synthetic')
        self.assertEqual(result['source_created_at'], self.payload['inserted_at'])
        self.assertEqual(result['customer_issue'], '')
        self.auth('ads')
        self.assertEqual(self.client.get('/api/v1/crm/webcake/review/').status_code, 403)

    def auth(self, role='ceo', **extra):
        ctx={**self.ctx,'role':role,'employee_uuid':self.c['report_webhook']['actor_uuid'], **extra}
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token=ctx)
        return ctx

    def test_file_reload_corruption_holds_and_retries(self):
        self.send();self.blacklist.write_text('broken')
        self.process()
        row=WebcakeWebhookInbox.objects.get();self.assertEqual(row.reason,'blacklist_unavailable')
        self.assertEqual(WebcakeReportOrder.objects.count(),0)
        self.blacklist.write_text(json.dumps({'version':2,'entries':[]}))
        row.next_attempt_at=timezone.now();row.save();self.process()
        self.assertEqual(WebcakeReportOrder.objects.get().amount,10000)
        self.assertEqual(Order.objects.count(),1)

    def test_blocked_excluded_and_accepted_history_immutable(self):
        self.send();self.process()
        ctx=self.auth()
        update(ctx,1,['0900000001'],True,'Synthetic blacklist')
        self.send();self.send(display_id=4);self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='4').reason,'phone_blacklisted')
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),1)
        self.assertEqual(Order.objects.count(),1)
        self.assertEqual(read()['version'],2)
        self.assertTrue(self.blacklist.with_name('phone-blacklist.v1.json').exists())

    def test_blocked_new_order_in_review_preserves_accepted_money_and_replay(self):
        from .models import Audit
        self.send(); self.process()
        accepted = WebcakeReportOrder.objects.get()
        before = dict(WebcakeReportOrder.objects.filter(pk=accepted.pk).values().get())
        old_order = dict(Order.objects.get(pk=accepted.order_id).__dict__)
        old_order.pop('_state')
        ctx = self.auth()
        endpoint = '/api/v1/crm/webcake/blacklist/'
        response = self.client.post(endpoint, {'version':1,'numbers':['0900000001'], 'blocked':True,'reason':'QA blacklist'}, format='json')
        self.assertEqual(response.status_code, 200)
        self.send(display_id=4); self.process()
        blocked = WebcakeWebhookInbox.objects.get(display_id='4')
        self.assertEqual((blocked.state,blocked.reason),('excluded','phone_blacklisted'))
        # ADR-0085: a blacklisted order is done; it is shown in history, not left waiting.
        queue = self.client.get('/api/v1/crm/webcake/review/')
        self.assertEqual(queue.data['pending_count'],0)
        self.assertEqual(self.client.get('/api/v1/crm/orders/').data['review_count'],0)
        self.assertEqual(self.client.get('/api/v1/crm/webcake/review/',{'state':'excluded'}).data['count'],0)
        history = self.client.get('/api/v1/crm/webcake/review/history/').data['results']
        self.assertEqual([(h['uuid'],h['after']['decision']) for h in history],[(str(blocked.pk),'auto_exclude')])
        self.auth('leader', teams=[])
        self.assertEqual(self.client.get('/api/v1/crm/webcake/review/history/').data['results'],[])
        self.auth()
        for _ in range(2):
            self.send(); self.send(display_id=4); self.process()
        self.assertEqual(WebcakeReportOrder.objects.count(),1)
        self.assertEqual(Order.objects.count(),1)
        self.assertEqual(WebcakeReportOrder.objects.filter(pk=accepted.pk).values().get(), before)
        now_order = dict(Order.objects.get(pk=accepted.order_id).__dict__); now_order.pop('_state')
        self.assertEqual(now_order, old_order)
        self.assertEqual(self.client.get('/api/v1/crm/orders/').data['sales']['total'][0]['currencies'],{'VND':'9000.000'})
        self.assertEqual(Audit.objects.filter(action='webcake.blacklist').count(),1)

    def test_review_phone_diagnosis_is_specific_without_rewriting_payload(self):
        from .webcake_review import review_diagnosis
        from .webcake_customer import customer_data
        cases=[('', 'Thiếu số điện thoại'),('12','Số điện thoại chỉ có 2 chữ số'),('abc','Chưa đọc được số điện thoại'),(12345,'Chưa đọc được số điện thoại')]
        for phone,label in cases:
            payload={'full_name':'QA','phone_number':phone}
            original=dict(payload)
            row=SimpleNamespace(payload=payload,reason='invalid_customer_phone')
            self.assertEqual(review_diagnosis(row,customer_data(payload))[0],label)
            self.assertEqual(payload,original)

    def test_review_explains_ads_and_book_failures_without_processing_orders(self):
        self.send()
        row = WebcakeWebhookInbox.objects.get()
        self.auth()
        cases = [
            ('ads_lookup_invalid_data', 'Tài khoản quảng cáo chưa cấp quyền', 'Business Manager'),
            ('ads_identity_unverified', 'Chưa xác định được người chạy quảng cáo', 'lịch sử chiến dịch'),
            ('book_selection_missing', 'Chưa đọc được gói sách khách chọn', 'Webcake gửi trường này'),
            ('ads_lookup_rate_limit', 'Facebook đang giới hạn lượt đọc', 'thời gian giới hạn'),
        ]
        for code, label, detail in cases:
            row.reason = code
            row.save(update_fields=['reason'])
            before = WebcakeWebhookInbox.objects.filter(pk=row.pk).values().get()
            response = self.client.get('/api/v1/crm/webcake/review/')
            self.assertEqual(response.status_code, 200)
            result = response.data['results'][0]
            self.assertEqual(result['reason'], code)  # Internal contract stays stable.
            self.assertEqual(result['reason_label'], label)
            self.assertIn(detail, result['reason_detail'])
            self.assertEqual(WebcakeWebhookInbox.objects.filter(pk=row.pk).values().get(), before)
            self.assertEqual(WebcakeReportOrder.objects.count(), 0)
            self.assertEqual(Order.objects.count(), 0)

    def test_phone_strings_and_invalid_values(self):
        self.assertEqual(normalize_phone(' 090-000.0001 '),'0900000001')
        self.assertEqual(normalize_phone('+63 (999) 000-001'),'63999000001')
        for value in [900000001,True,'09e001','+63+999','abc','12','']:
            with self.assertRaises(ValueError):normalize_phone(value)
        self.assertEqual(parse_numbers(['0900000001','090-000-0001','bad','']),(['0900000001'],[3],1))

    def test_api_roles_version_and_import_preview(self):
        url='/api/v1/crm/webcake/blacklist/'
        for role in ['leader','ads','staff']:
            self.auth(role)
            self.assertEqual(self.client.get(url).status_code,403)
            self.assertEqual(self.client.post(url,{},format='json').status_code,403)
        self.auth('accountant')
        preview=self.client.post(url,{'action':'preview','numbers':['0900000001','bad']},format='json')
        self.assertEqual(preview.data['invalid_rows'],[2])
        data={'version':1,'numbers':['0900000001'],'blocked':True,'reason':'QA'}
        self.assertEqual(self.client.post(url,data,format='json').status_code,200)
        self.assertEqual(self.client.post(url,data,format='json').status_code,409)
        self.assertEqual(self.client.post(url,{**data,'version':2,'blocked':False},format='json').status_code,200)

    def test_cross_page_repeat_is_dropped_and_not_reopened(self):
        # ADR-0085: a repeat on another page of the same Team is dropped by itself.
        page=str(uuid4())
        self.c['report_webhook']['additional_pages']=[{'location':f'https://example.com/preview/{page}/',
            'report_binding':{**self.c['report_webhook']['report_binding'],'page_id':page}}]
        self.send();self.process()
        self.send(display_id=4,location=f'https://example.com/preview/{page}/');self.process()
        row=WebcakeWebhookInbox.objects.get(display_id='4')
        self.assertEqual((row.state,row.reason),('excluded','duplicate_auto_excluded'))
        url=f'/api/v1/crm/webcake/review/{row.pk}/'
        body={'action':'keep','version':row.review_version,'reason':'Separate purchase verified'}
        self.auth('leader',teams=[])
        self.assertEqual(self.client.post(url,body,format='json').status_code,404)
        self.auth('ads');self.assertEqual(self.client.get('/api/v1/crm/webcake/review/').status_code,403)
        self.auth('leader');self.assertEqual(self.client.post(url,body,format='json').status_code,400)
        self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(),1)
        self.send(display_id=4,location=f'https://example.com/preview/{page}/');self.process()
        self.assertEqual(Order.objects.count(),1)

    def test_missing_price_counts_one_without_zero_revenue(self):
        self.send(total_price=None);self.process()
        report=WebcakeReportOrder.objects.get()
        self.assertEqual(report.state,'accepted');self.assertIsNone(report.amount)
        self.assertIsNone(report.order.value)

    def test_review_reject_is_not_reopened_by_delivery(self):
        self.send();self.send(display_id=4);self.process()
        row=WebcakeWebhookInbox.objects.get(display_id='4');self.auth()
        result=self.client.post(f'/api/v1/crm/webcake/review/{row.pk}/',{'version':row.review_version,'action':'exclude','reason':'Duplicate'},format='json')
        self.assertEqual(result.status_code,200)
        self.send(display_id=4);self.process();row.refresh_from_db()
        self.assertEqual(row.state,'excluded')

    def test_order_and_statistics_share_money_and_customer_redaction(self):
        self.send();self.process()
        report=WebcakeReportOrder.objects.get()
        self.auth('leader')
        data=self.client.get('/api/v1/crm/orders/').data
        self.assertEqual(data['count'],1)
        self.assertEqual(data['sales']['total'][0]['currencies'],{'VND':'9000.000'})
        self.assertEqual(data['results'][0]['uuid'],str(report.order_id))
        self.auth('ads',employee_uuid=self.c['report_webhook']['report_binding']['employee_uuid'],team_uuid=self.c['report_webhook']['team_uuid'])
        data=self.client.get('/api/v1/crm/orders/').data
        self.assertEqual(data['count'],1)
        self.assertNotIn('customer_phone',data['results'][0])
        self.assertNotIn('customer_name',data['results'][0])
        self.assertFalse(data['results'][0]['can_edit_price'])

    def test_unauthenticated_and_invalid_employee_context_rejected(self):
        from rest_framework.test import APIClient
        client=APIClient()
        for endpoint in ['/api/v1/crm/webcake/blacklist/','/api/v1/crm/webcake/review/']:
            self.assertIn(client.get(endpoint).status_code,(401,403))
            from rest_framework.exceptions import PermissionDenied
            with patch('crm_domain.identity.fetch_context',side_effect=PermissionDenied('inactive_employee')):
                self.assertEqual(client.get(endpoint).status_code,403)
