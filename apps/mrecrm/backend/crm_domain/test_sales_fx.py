from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4
from unittest.mock import patch
from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate
from rest_framework.exceptions import AuthenticationFailed
from .sales_fx import SalesExchangeRateView
from .sales_amount import rate_config, sales_amount, vnd
from .models import Audit, ReportPublication


class SalesFxTests(TestCase):
    def setUp(self):
        self.team, self.actor = str(uuid4()), str(uuid4())
        self.data = {'team': self.team, 'month': '2026-11', 'rate': '400', 'version': 0}

    def call(self, data=None, role='ceo', method='put', teams=None):
        req = getattr(APIRequestFactory(), method)('/', data or self.data, format='json')
        force_authenticate(req, user=SimpleNamespace(is_authenticated=True), token={
            'role': role, 'employee_uuid': self.actor, 'teams': [{'uuid': t} for t in (teams if teams is not None else [self.team])]})
        return SalesExchangeRateView.as_view()(req)

    def test_persist_audit_publish_and_native_money(self):
        goods, complete = sales_amount('699', '80')
        self.assertTrue(complete)
        self.assertEqual(vnd(goods, 'PHP'), Decimal('310042'))
        self.assertEqual(self.call().status_code, 200)
        fx = rate_config(self.team, '2026-11')
        self.assertEqual(vnd(goods, 'PHP', fx['rate']), Decimal('311600'))
        self.assertEqual(goods, Decimal('779'))
        self.assertEqual(rate_config(self.team, '2026-10')['rate'], '398')
        self.assertEqual(rate_config(str(uuid4()), '2026-11')['rate'], '398')
        self.assertEqual(Audit.objects.get().after['version'], 1)
        self.assertEqual(ReportPublication.objects.get().month, '2026-11')
        self.assertEqual(self.call({**self.data, 'version': 1}).status_code, 200)
        self.assertEqual(Audit.objects.count(), 1)
        self.assertEqual(self.call({**self.data, 'rate': '401'}).status_code, 409)

    def test_roles_scope_and_read_only_fields(self):
        for role in ['leader', 'ads', 'viewer', 'staff']:
            self.assertEqual(self.call(role=role).status_code, 403)
        self.assertEqual(self.call(teams=[]).status_code, 403)
        self.assertEqual(self.call(role='accountant').status_code, 200)
        result = self.call(method='get', role='ads').data
        self.assertNotIn('actor_uuid', result)
        self.assertNotIn('customer', result)

    def test_validation(self):
        for value in [0, -1, True, '', 'NaN', 'Infinity', '1e100', '3.12345']:
            with self.subTest(value=value):
                self.assertEqual(self.call({**self.data, 'rate': value}).status_code, 400)
        self.assertEqual(self.call({**self.data, 'month': '2026-13'}).status_code, 400)
        self.assertEqual(self.call({**self.data, 'version': True}).status_code, 400)

    def test_invalid_identity_uses_existing_bridge(self):
        with patch('crm_domain.identity.fetch_context', side_effect=AuthenticationFailed('Inactive')):
            request = APIRequestFactory().put('/', self.data, format='json')
            self.assertIn(SalesExchangeRateView.as_view()(request).status_code, (401, 403))
