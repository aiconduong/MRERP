"""Exercise the real session bridge; only the ERP HTTP transport is mocked."""
import copy
import json
from io import BytesIO
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError, URLError
from uuid import uuid4

from django.test import TestCase, override_settings
from openpyxl import load_workbook
from rest_framework.test import APIClient

from .models import Order, SalesExchangeRate
from .tests import context


@override_settings(APP_ENV='test', MRERP_SESSION_COOKIE_NAME='sessionid')
class AdversarialAuthorizationTests(TestCase):
    def setUp(self):
        self.ctx = context('leader')
        self.a, self.b = [t['uuid'] for t in self.ctx['teams']]
        self.ctx.update(scope_version=2, team_read_access=True, company_scope=True,
                        can_read_contacts=True, write_teams=[self.ctx['teams'][0]])
        self.client = APIClient()
        self.client.cookies['sessionid'] = 'qa-only'
        transport_patch = patch('crm_domain.identity.build_opener')
        self.transport = transport_patch.start()
        self.addCleanup(transport_patch.stop)
        self.transport.return_value.open.side_effect = self.erp_response
        from datetime import datetime, timezone as tz
        clock = patch('crm_domain.current_month.timezone.now', return_value=datetime(2026, 11, 5, 3, tzinfo=tz.utc))
        clock.start()  # FX writes are allowed on day 5 of the current month.
        self.addCleanup(clock.stop)
        self.orders = []
        for code, team in [('allowed', self.a), ('read-only', self.b)]:
            self.orders.append(Order.objects.create(
                code=code, date='2026-11-01', team_uuid=team,
                employee_uuid=self.ctx['employee_uuid'] if team == self.a else uuid4(),
                customer_name='PRIVATE-' + code, customer_phone='0900000001', value=100))

    def erp_response(self, *args, **kwargs):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps(copy.deepcopy(self.ctx)).encode()
        return response

    def rate(self, team, **headers):
        return self.client.put('/api/v1/crm/reports/sales-fx/',
            {'team': team, 'month': '2026-11', 'rate': '400', 'version': 0},
            format='json', **headers)

    def test_ceo_and_accountant_cannot_write_read_only_team(self):
        for role in ['ceo', 'accountant']:
            with self.subTest(role=role):
                self.ctx['role'] = role
                self.assertEqual(self.rate(self.b).status_code, 403)
        self.assertFalse(SalesExchangeRate.objects.exists())

    def test_authorized_accountant_can_write_managed_team(self):
        self.ctx['role'] = 'accountant'
        self.assertEqual(self.rate(self.a).status_code, 200)
        self.assertEqual(SalesExchangeRate.objects.count(), 1)

    def test_missing_write_scope_fails_closed_even_for_ceo(self):
        self.ctx['role'] = 'ceo'
        self.ctx.pop('write_teams')
        self.assertEqual(self.rate(self.a).status_code, 403)
        self.assertFalse(SalesExchangeRate.objects.exists())

    def test_client_headers_cannot_elevate_viewer(self):
        self.ctx['role'] = 'viewer'
        response = self.rate(self.a, HTTP_X_ROLE='ceo', HTTP_X_TEAM=self.a,
                             HTTP_X_EMPLOYEE_UUID=self.ctx['employee_uuid'])
        self.assertEqual(response.status_code, 403)
        self.assertFalse(SalesExchangeRate.objects.exists())

    def test_all_mutation_methods_deny_viewer_before_body_validation(self):
        self.ctx['role'] = 'viewer'
        for method in ['post', 'put', 'patch', 'delete']:
            with self.subTest(method=method):
                response = getattr(self.client, method)('/api/v1/crm/reports/sales-fx/', {}, format='json')
                self.assertEqual(response.status_code, 403)

    def test_scope_revocation_applies_to_list_detail_export_and_totals(self):
        self.assertEqual(self.client.get('/api/v1/crm/orders/').data['count'], 2)
        self.ctx['teams'] = self.ctx['teams'][:1]
        self.ctx['company_scope'] = False
        self.assertEqual(self.client.get('/api/v1/crm/orders/').data['count'], 1)
        self.assertEqual(self.client.get(f'/api/v1/crm/orders/{self.orders[1].pk}/').status_code, 404)
        response = self.client.get('/api/v1/crm/reports/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['metrics']['count'], 1)
        self.assertEqual(response.data['metrics']['value'], 90)  # ADR-0075: 90%
        response = self.client.get('/api/v1/crm/exports/orders/')
        self.assertEqual(response.status_code, 200)
        rows = list(load_workbook(BytesIO(response.content), read_only=True).active.values)
        self.assertIn('allowed', str(rows))
        self.assertNotIn('read-only', str(rows))

    def test_forged_team_and_employee_filters_do_not_expand_scope(self):
        self.ctx['teams'] = self.ctx['teams'][:1]
        for query in [{'team': self.b}, {'employee': str(self.orders[1].employee_uuid)},
                      {'team': self.b, 'employee': str(self.orders[1].employee_uuid)}]:
            with self.subTest(query=query):
                response = self.client.get('/api/v1/crm/orders/', query)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.data['count'], 0)

    def test_legacy_ads_redaction_in_detail_and_excel(self):
        self.ctx.update(role='ads', scope_version=1, team_read_access=False,
                        company_scope=False, can_read_contacts=False)
        response = self.client.get(f'/api/v1/crm/orders/{self.orders[0].pk}/')
        self.assertEqual(response.status_code, 200)
        self.assertNotIn('PRIVATE-allowed', str(response.data))
        self.assertNotIn('0900000001', str(response.data))
        response = self.client.get('/api/v1/crm/exports/orders/')
        self.assertEqual(response.status_code, 200)
        rows = list(load_workbook(BytesIO(response.content), read_only=True).active.values)
        self.assertNotIn('PRIVATE-allowed', str(rows))
        self.assertNotIn('0900000001', str(rows))

    def test_revoked_session_never_reuses_previous_success(self):
        self.assertEqual(self.client.get('/api/v1/crm/orders/').status_code, 200)
        for status in [401, 403]:
            with self.subTest(status=status):
                self.transport.return_value.open.side_effect = HTTPError(
                    'http://qa.invalid', status, 'denied', {}, BytesIO(b'{}'))
                response = self.client.get('/api/v1/crm/orders/')
                self.assertEqual(response.status_code, 403)
                self.assertNotIn('PRIVATE-', str(response.data))

    def test_upstream_failure_does_not_return_cached_authorized_data(self):
        self.assertEqual(self.client.get('/api/v1/crm/orders/').status_code, 200)
        self.transport.return_value.open.side_effect = URLError('QA outage')
        response = self.client.get('/api/v1/crm/orders/')
        self.assertEqual(response.status_code, 503)
        self.assertNotIn('PRIVATE-', str(response.data))

    def test_unknown_role_and_incomplete_context_fail_closed(self):
        original = copy.deepcopy(self.ctx)
        for change in [{'role': 'superuser'}, {'employee_uuid': None}, {'teams': None}, {'employees': None}]:
            with self.subTest(change=change):
                self.ctx = {**original, **change}
                self.assertEqual(self.client.get('/api/v1/crm/orders/').status_code, 503)

    def test_no_session_cannot_spoof_identity_with_headers(self):
        self.client.cookies.clear()
        response = self.client.get('/api/v1/crm/orders/', HTTP_X_ROLE='ceo', HTTP_X_EMPLOYEE_UUID=self.ctx['employee_uuid'])
        self.assertEqual(response.status_code, 403)
        self.transport.return_value.open.assert_not_called()

    def test_staff_team_scope_on_direct_list_detail_export_and_forged_url(self):
        self.ctx['teams'] = self.ctx['teams'][:1]
        self.ctx['company_scope'] = False
        self.orders[0].employee_uuid = uuid4()  # A colleague in the same Team.
        self.orders[0].save(update_fields=['employee_uuid'])
        for role in ['viewer', 'ads', 'leader']:
            with self.subTest(role=role):
                self.ctx['role'] = role
                response = self.client.get('/api/v1/crm/orders/')
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.data['count'], 1)
                self.assertEqual(response.data['results'][0]['code'], 'allowed')
                self.assertEqual(self.client.get(f'/api/v1/crm/orders/{self.orders[1].pk}/').status_code, 404)
                for query in [f'team={self.b}', f'team={self.a}&team={self.b}',
                              f'employee={self.orders[1].employee_uuid}']:
                    response = self.client.get('/api/v1/crm/orders/?' + query, HTTP_X_ROLE='ceo')
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.data['count'], 0)
                    response = self.client.get('/api/v1/crm/exports/orders/?' + query)
                    self.assertEqual(response.status_code, 200)
                    rows = list(load_workbook(BytesIO(response.content), read_only=True).active.values)
                    self.assertNotIn('PRIVATE-read-only', str(rows))

    def test_ceo_can_read_both_teams_and_each_order(self):
        self.ctx['role'] = 'ceo'
        self.assertEqual(self.client.get('/api/v1/crm/orders/').data['count'], 2)
        for order in self.orders:
            self.assertEqual(self.client.get(f'/api/v1/crm/orders/{order.pk}/').status_code, 200)
