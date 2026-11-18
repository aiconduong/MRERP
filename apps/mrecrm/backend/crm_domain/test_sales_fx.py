from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4
from unittest.mock import patch
from datetime import datetime, timezone as dt_timezone
from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate
from rest_framework.exceptions import AuthenticationFailed
from .sales_fx import SalesExchangeRateView
from .sales_amount import rate_config, sales_amount, vnd
from .models import Audit, ReportPublication


def at(day, month=11, hour=3):
    # 03:00 UTC = 10:00 Vietnam time on the same day.
    return datetime(2026, month, day, hour, tzinfo=dt_timezone.utc)


class SalesFxTests(TestCase):
    def setUp(self):
        self.team, self.actor = str(uuid4()), str(uuid4())
        self.data = {'team': self.team, 'month': '2026-11', 'rate': '400', 'version': 0}
        clock = patch('crm_domain.current_month.timezone.now', return_value=at(5))
        self.now = clock.start()
        self.addCleanup(clock.stop)

    def call(self, data=None, role='ceo', method='put', teams=None, admin=False):
        req = getattr(APIRequestFactory(), method)('/', data or self.data, format='json')
        force_authenticate(req, user=SimpleNamespace(is_authenticated=True), token={
            'role': role, 'employee_uuid': self.actor, 'mkt_sales_gross': admin,
            'teams': [{'uuid': t} for t in (teams if teams is not None else [self.team])]})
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

    def test_new_month_keeps_the_last_box_value(self):
        self.assertEqual(self.call().status_code, 200)  # November = 400
        dec = rate_config(self.team, '2026-12')
        self.assertEqual((dec['rate'], dec['carried_from'], dec['version']), ('400.0000', '2026-11', 0))
        self.assertEqual(rate_config(self.team, '2027-03')['rate'], '400.0000')
        self.assertEqual(rate_config(self.team, '2026-10')['rate'], '398')  # never backwards
        self.assertIsNone(rate_config(self.team, '2026-11')['carried_from'])
        # Changing December from the carried value creates December's own box.
        self.assertEqual(self.call({**self.data, 'month': '2026-12', 'rate': '405'}, admin=True).status_code, 200)
        self.assertEqual(rate_config(self.team, '2026-12')['rate'], '405.0000')
        self.assertEqual(rate_config(self.team, '2027-01')['rate'], '405.0000')
        self.assertEqual(rate_config(self.team, '2026-11')['rate'], '400.0000')

    def test_roles_scope_and_read_only_fields(self):
        for role in ['leader', 'ads', 'viewer', 'staff']:
            self.assertEqual(self.call(role=role).status_code, 403)
        self.assertEqual(self.call(teams=[]).status_code, 403)
        self.assertEqual(self.call(role='accountant').status_code, 200)
        result = self.call(method='get', role='ads').data
        self.assertNotIn('actor_uuid', result)
        self.assertNotIn('customer', result)

    def test_ceo_and_accountant_only_on_day_five_of_that_month(self):
        for day, hour in [(4, 16), (6, 3), (18, 3)]:  # 4/11 16:00 UTC = 4/11 23:00 VN
            self.now.return_value = at(day, hour=hour)
            for role in ['ceo', 'accountant']:
                with self.subTest(day=day, role=role):
                    self.assertEqual(self.call(role=role).status_code, 403)
                    self.assertFalse(self.call(method='get', role=role).data['can_edit'])
        self.now.return_value = at(4, hour=17)  # 5/11 00:00 VN
        self.assertTrue(self.call(method='get', role='accountant').data['can_edit'])
        # Day 5 of November cannot change October or December.
        for month in ['2026-10', '2026-12']:
            self.assertEqual(self.call({**self.data, 'month': month}, role='ceo').status_code, 403)
        self.assertEqual(self.call(role='accountant').status_code, 200)
        self.assertFalse(self.call(method='get', role='leader').data['can_edit'])

    def test_system_admin_any_day_any_month(self):
        self.now.return_value = at(18)
        self.assertTrue(self.call(method='get', role='viewer', admin=True).data['can_edit'])
        self.assertEqual(self.call({**self.data, 'month': '2026-10'}, role='leader', admin=True).status_code, 200)
        self.assertEqual(rate_config(self.team, '2026-10')['rate'], '400.0000')
        self.assertEqual(rate_config(self.team, '2026-11')['carried_from'], '2026-10')
        # A non-boolean claim never grants admin.
        req = APIRequestFactory().put('/', self.data, format='json')
        force_authenticate(req, user=SimpleNamespace(is_authenticated=True), token={
            'role': 'ceo', 'employee_uuid': self.actor, 'mkt_sales_gross': 'true', 'teams': [{'uuid': self.team}]})
        self.assertEqual(SalesExchangeRateView.as_view()(req).status_code, 403)
        self.assertEqual(self.call(teams=[], admin=True).status_code, 403)

    def test_apply_unchanged_carried_rate_creates_the_month_box(self):
        self.now.return_value = at(5, month=10)
        self.assertEqual(self.call({**self.data, 'month': '2026-10'}).status_code, 200)
        self.now.return_value = at(5)
        self.assertEqual(self.call().status_code, 200)  # same 400, now November's own value
        fx = rate_config(self.team, '2026-11')
        self.assertEqual((fx['carried_from'], fx['version']), (None, 1))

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
