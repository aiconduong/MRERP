from types import SimpleNamespace
from uuid import uuid4
from decimal import Decimal
from rest_framework.test import APIClient
from django.utils import timezone
from .test_webcake_reporting import ReportSalesTests
from .models import WebcakeReportOrder, WebcakeWebhookInbox


class RevenueTraceTests(ReportSalesTests):
    def setUp(self):
        super().setUp()
        self.ctx.update(employee_uuid=self.uid, team_uuid=self.c['team_uuid'])
        self.client = APIClient()
        self.params = dict(team=self.c['team_uuid'], employee=self.uid, date='2026-11-04')

    def trace(self, role='leader', **params):
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True), token={**self.ctx, 'role': role})
        return self.client.get('/api/v1/crm/reports/revenue-trace/', {**self.params, **params})

    def test_trace_replay_and_role_redaction(self):
        self.row['full_name'] = 'Synthetic private customer'
        for _ in range(2):
            self.run_rows([([self.row], 1)])
        for role in ('ceo', 'leader', 'accountant', 'ads'):
            r = self.trace(role)
            self.assertEqual(r.status_code, 200, r.data)
            self.assertEqual(r.data['count'], 1)
            self.assertEqual(Decimal(r.data['amount']), Decimal('315000'))  # ADR-0075: total shows 90%; the order row keeps 350000
            self.assertEqual('customer_name' in r.data['rows'][0], role != 'ads')
            self.assertNotIn('phone_number', str(r.data))
            self.assertEqual(r.data['rows'][0]['channel'], 'source_import')
        self.assertEqual(self.trace('staff').status_code, 403)
        self.assertEqual(self.trace(team=str(uuid4())).status_code, 403)
        self.assertEqual(self.trace(employee=str(uuid4())).status_code, 403)
        self.ctx['employee_uuid'] = str(uuid4())
        self.assertEqual(self.trace('ads').status_code, 403)

    def test_missing_price_review_and_pagination(self):
        records = [{**self.row, 'id': str(uuid4()), 'display_id': i} for i in range(1, 53)]
        self.run_rows([(records, 52)])
        WebcakeReportOrder.objects.filter(pk=WebcakeReportOrder.objects.first().pk).update(amount=None)
        WebcakeWebhookInbox.objects.create(organization_id=self.c['organization_id'], page_id=self.row['page_id'],
            display_id='999', team_uuid=self.c['team_uuid'], employee_uuid=self.uid, source_day='2026-11-04',
            state='pending', reason='suspected_duplicate', last_received_at=timezone.now())
        r = self.trace()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['count'], 52)
        self.assertEqual(r.data['priced'], 0)  # Shipping was not supplied by these legacy fixtures.
        self.assertEqual(Decimal(r.data['amount']), Decimal('16065000'))  # ADR-0075: 90%
        self.assertEqual(len(r.data['rows']), 50)
        self.assertEqual(r.data['review_count'], 1)
        self.assertEqual(len(self.trace(page=2).data['rows']), 2)
        self.assertEqual(self.trace(page=0).status_code, 400)
        self.assertEqual(self.trace(date='').status_code, 400)

    def test_before_cutover_never_invents_orders(self):
        self.run_rows([([self.row], 1)])
        from unittest.mock import patch
        with patch('crm_domain.revenue_trace.report_sheet', return_value={'groups': {'employee_date': [{'value': '789000', 'count': 7}]}}):
            r = self.trace(date='2026-11-03')
        self.assertEqual(r.data['source'], 'sheet')
        self.assertEqual(r.data['amount'], '710100.0')  # ADR-0075: 90%
        self.assertEqual(r.data['rows'], [])

    def test_page_label_link_and_legacy_combo_do_not_change_money(self):
        import json
        from django.test import override_settings
        self.row['fields'] = {'radio_input_1': 'Combo 3 items 129k', 'phone_number': 'private'}
        self.run_rows([([self.row], 1)])
        config_path = self.path.with_name('webhook.json')
        config_path.write_text(json.dumps({'report_webhook': {
            'organization_id': self.c['organization_id'], 'report_binding': {'page_id': self.row['page_id']},
            'page_name': 'Landing QA', 'product_field': 'radio_input_1',
            'location': 'https://www.webcake.me/preview/verified/?tracking=private'}}))
        with override_settings(WEBCAKE_TEST_CONFIG=str(config_path)):
            r = self.trace('ads')
        row = r.data['rows'][0]
        self.assertEqual(row['page_name'], 'Landing QA')
        self.assertEqual(row['page_url'], 'https://www.webcake.me/preview/verified/')
        self.assertEqual(row['product'], 'Combo 3 items 129k')
        self.assertEqual(Decimal(row['amount']), 350000)
        self.assertNotIn('private', str(r.data))
        from .revenue_trace import page_metadata
        config_path.write_text(json.dumps({'report_webhook': {'location': 'javascript:alert(1)'}}))
        with override_settings(WEBCAKE_TEST_CONFIG=str(config_path)):
            self.assertEqual(next(iter(page_metadata().values()))['url'], '')
