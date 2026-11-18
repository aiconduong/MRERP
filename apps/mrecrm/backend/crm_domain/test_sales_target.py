from types import SimpleNamespace
from uuid import uuid4
from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate
from .models import Audit, SalesMonthTarget
from .sales_target import SalesTargetView, target_config


class SalesTargetTests(TestCase):
    def setUp(self):
        self.team, self.other, self.actor = str(uuid4()), str(uuid4()), str(uuid4())
        self.data = {'team': self.team, 'month': '2026-11', 'target': '7000000000', 'ads_percent': '29', 'version': 0}

    def call(self, data=None, role='leader', method='put', write=None, admin=False, teams=None):
        req = getattr(APIRequestFactory(), method)('/', data or self.data, format='json')
        teams = teams if teams is not None else [self.team, self.other]
        force_authenticate(req, user=SimpleNamespace(is_authenticated=True), token={
            'role': role, 'employee_uuid': self.actor, 'mkt_sales_gross': admin,
            'teams': [{'uuid': t} for t in teams],
            'write_teams': [{'uuid': t} for t in (write if write is not None else [self.team])]})
        return SalesTargetView.as_view()(req)

    def test_leader_edits_any_time_and_new_month_carries(self):
        r = self.call()
        self.assertEqual(r.status_code, 200)
        self.assertEqual((r.data['target'], r.data['ads_percent'], r.data['version']), ('7000000000', '29', 1))
        self.assertEqual(Audit.objects.get().action, 'sales_target.update')
        dec = target_config(self.team, '2026-12')
        self.assertEqual((dec['target'], dec['carried_from'], dec['version']), ('7000000000', '2026-11', 0))
        self.assertIsNone(target_config(self.team, '2026-10')['target'])
        self.assertEqual(self.call({**self.data, 'ads_percent': '28.5', 'version': 1}).status_code, 200)
        self.assertEqual(self.call({**self.data, 'version': 1}).status_code, 409)

    def test_roles_and_scope(self):
        for role in ['accountant', 'ads', 'viewer']:
            with self.subTest(role=role):
                self.assertEqual(self.call(role=role).status_code, 403)
        self.assertEqual(self.call({**self.data, 'team': self.other}).status_code, 403)  # read-only team
        self.assertEqual(self.call(teams=[]).status_code, 403)
        self.assertFalse(SalesMonthTarget.objects.exists())
        self.assertEqual(self.call(role='ceo').status_code, 200)
        self.assertEqual(self.call({**self.data, 'team': self.other}, role='viewer', admin=True).status_code, 200)
        self.assertFalse(self.call(method='get', role='accountant').data['can_edit'])
        self.assertTrue(self.call(method='get').data['can_edit'])
        self.assertNotIn('actor_uuid', self.call(method='get', role='ads').data)

    def test_validation(self):
        for field, value in [('target', '-1'), ('target', '1.5'), ('target', True), ('target', 'NaN'),
                             ('ads_percent', '1000'), ('ads_percent', '2.345'), ('ads_percent', None)]:
            with self.subTest(field=field, value=value):
                self.assertEqual(self.call({**self.data, field: value}).status_code, 400)
        self.assertEqual(self.call({**self.data, 'month': '2026-13'}).status_code, 400)
        self.assertEqual(self.call({**self.data, 'extra': 1}).status_code, 400)
