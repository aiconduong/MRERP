from copy import deepcopy
from decimal import Decimal
from uuid import uuid4

from django.test import TestCase
from django.db.models import Count, Sum
from rest_framework.test import APIClient

from .test_webcake_webhook import WebhookTests
from .models import Order, WebcakeWebhookInbox, WebcakeReportOrder


class MultiAccountWebhookTests(TestCase):
    process = WebhookTests.process

    def setUp(self):
        WebhookTests.setUp(self)
        first = self.c['report_webhook']
        second = deepcopy(first)
        second['location'] = f'https://example.com/preview/{uuid4()}/'
        second['team_uuid'] = str(uuid4())
        second['report_binding'].update(page_id=str(uuid4()), employee_uuid=str(uuid4()), employee_code='QA_B')
        third = deepcopy(first)
        third['location'] = f'https://example.com/preview/{uuid4()}/'
        third['report_binding']['page_id'] = str(uuid4())
        self.pages = [first, second, third]
        first['additional_pages'] = [second, third]
        self.c['webhook_connections'] = [
            {'id': 'account-a', 'token': 'synthetic-account-a-' * 4, 'enabled': True,
             'page_ids': [first['report_binding']['page_id'], third['report_binding']['page_id']]},
            {'id': 'account-b', 'token': 'synthetic-account-b-' * 4, 'enabled': True,
             'page_ids': [second['report_binding']['page_id']]},
        ]
        self.ctx['role'] = 'ceo'
        self.ctx['teams'].append({'uuid': second['team_uuid']})
        self.ctx['employees'].append({'uuid': second['report_binding']['employee_uuid'], 'team_uuid': second['team_uuid']})

    def send(self, account=0, page=0, **changes):
        payload = {**self.payload, 'location': self.pages[page]['location'], **changes}
        return APIClient().post('/api/v1/crm/webcake-test/receive/', payload, format='json',
            HTTP_AUTHORIZATION='Bearer ' + self.c['webhook_connections'][account]['token'])

    def test_three_pages_two_accounts_same_order_id_replay(self):
        for repeat in range(3):
            for account, page, amount in [(0, 0, 10000), (1, 1, 350000), (0, 2, 20000)]:
                response = self.send(account, page, total_price=amount, phone_number=f'090000000{page+1}',
                    employee_uuid=str(uuid4()), team_uuid=str(uuid4()))
                self.assertEqual(response.status_code, 202 if repeat == 0 else 200)
                self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 3)
        self.assertEqual(Order.objects.count(), 3)
        self.assertEqual(list(WebcakeWebhookInbox.objects.values_list('receive_count', flat=True)), [3, 3, 3])
        totals = {r['binding__employee_code']: (r['orders'], r['sales']) for r in
            WebcakeReportOrder.objects.filter(state='accepted').values('binding__employee_code')
            .annotate(orders=Count('pk'), sales=Sum('amount'))}
        self.assertEqual(totals, {'QA': (2, Decimal('30000')), 'QA_B': (1, Decimal('350000'))})
        for report in WebcakeReportOrder.objects.select_related('order', 'binding'):
            self.assertEqual(report.order.employee_uuid, report.binding.employee_uuid)
            self.assertEqual(report.order.team_uuid, report.binding.team_uuid)
            self.assertEqual(report.order.value, report.amount)

    def test_account_cannot_submit_other_accounts_page(self):
        for account, page in [(0, 1), (1, 0), (1, 2)]:
            response = self.send(account, page)
            self.assertEqual(response.status_code, 400)
            self.assertIn('wrong_page', response.data['detail'])
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 0)

    def test_legacy_token_disabled_and_connection_revocation(self):
        response = APIClient().post('/api/v1/crm/webcake-test/receive/', self.payload, format='json',
            HTTP_AUTHORIZATION='Bearer ' + self.c['token'])
        self.assertEqual(response.status_code, 401)
        self.c['webhook_connections'][0]['enabled'] = False
        self.assertEqual(self.send().status_code, 401)
        self.assertEqual(self.send(1, 1).status_code, 202)

    def test_cross_account_duplicate_phone_keeps_existing_money(self):
        self.send(); self.process()
        self.send(1, 1, total_price=350000); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(page_id=self.pages[1]['report_binding']['page_id']).reason,
            'duplicate_auto_excluded')  # ADR-0085: the repeat is dropped
        self.assertEqual(WebcakeReportOrder.objects.count(), 1)
        self.assertEqual(WebcakeReportOrder.objects.get().amount, 10000)

    def test_many_orders_retried_keep_exact_employee_totals(self):
        for repeat in range(2):
            for number in range(1, 21):
                for account in (0, 1):
                    response = self.send(account, account, display_id=number,
                        phone_number=f'090{account}{number:06d}', total_price=10000 * (account + 1))
                    self.assertEqual(response.status_code, 202 if repeat == 0 else 200)
            # Worker processes at most 20 receipts per pass.
            self.process(); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 40)
        self.assertEqual(Order.objects.count(), 40)
        totals = {r['binding__employee_code']: (r['orders'], r['sales']) for r in
            WebcakeReportOrder.objects.values('binding__employee_code')
            .annotate(orders=Count('pk'), sales=Sum('amount'))}
        self.assertEqual(totals, {'QA': (20, Decimal('200000')), 'QA_B': (20, Decimal('400000'))})

    def test_missing_owner_permission_keeps_second_account_pending(self):
        self.send(1, 1)
        self.ctx['employees'] = self.ctx['employees'][:1]
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'permission_denied')
        self.assertEqual(WebcakeReportOrder.objects.count(), 0)

    def test_ambiguous_config_fails_closed(self):
        original = deepcopy(self.c['webhook_connections'])
        for field, value in [('token', original[0]['token']), ('page_ids', original[0]['page_ids']),
                             ('page_ids', [str(uuid4())]), ('id', original[0]['id'])]:
            with self.subTest(field=field, value=value):
                self.c['webhook_connections'] = deepcopy(original)
                self.c['webhook_connections'][1][field] = value
                self.assertEqual(self.send().status_code, 401)
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 0)
