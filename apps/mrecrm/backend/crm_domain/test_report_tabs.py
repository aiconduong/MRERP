"""ADR-0122 (user 02/12/2026, mockup "tab-nhan-su-them-tay"): a Leader/CEO adds report tabs by hand, for an Ads code
of the Team's orders or for an ERP person of any job title; Ads staff only see them."""
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .ads_code_fix import code_person
from .models import Audit, ReportTab, WebcakeWebhookInbox
from .test_ads_units import split_context

URL = '/api/v1/crm/report-tabs/'


class ReportTabTests(TestCase):
    def setUp(self):
        self.ctx, self.team, self.other, self.fb, self.gg, self.test, self.lead = split_context()
        self.client = APIClient()
        self.as_role('leader')

    def as_role(self, role):
        ctx = {**self.ctx, 'role': role, 'write_teams': [{'uuid': self.team}] if role == 'leader' else []}
        patcher = patch('crm_domain.identity.fetch_context', side_effect=lambda request: ctx)
        patcher.start(); self.addCleanup(patcher.stop)

    def order(self, display, code, product='UMPAN REPTILIA', amount='5500', state='pending'):
        return WebcakeWebhookInbox.objects.create(
            organization_id='org', page_id=uuid4(), display_id=str(display), team_uuid=self.team, state=state,
            reason='radio_identity_unverified', payload={'inserted_at': '2026-12-01 10:05:52'}, payload_hash='h' * 64,
            config_hash='c' * 64, last_received_at=timezone.now(), attribution={'version': 1, 'radio_code': code},
            normalized={'amount': amount, 'currency': 'MYR', 'product': product})

    def test_leader_adds_a_code_tab_and_a_non_ads_person_tab_and_removes_one(self):
        self.order(1, 'DAT'); self.order(2, 'DAT'); self.order(3, 'UMPANREPTILIA')
        r = self.client.post(URL, {'team': self.team, 'kind': 'code', 'value': ' dat '}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([(t['kind'], t['value'], t['uuid']) for t in r.data['tabs']], [('code', 'DAT', code_person(self.team, 'DAT'))])
        r = self.client.post(URL, {'team': self.team, 'kind': 'employee', 'value': self.test}, format='json')  # job title "Test"
        self.assertEqual(r.status_code, 201, r.data)
        codes = {c['code']: c for c in r.data['candidates']['codes']}
        self.assertEqual((codes['DAT']['orders'], codes['DAT']['has_tab'], codes['DAT']['product_like']), (2, True, False))
        self.assertTrue(codes['UMPANREPTILIA']['product_like'])  # a product name in utm_source, not a person
        self.assertEqual(codes['DAT']['money'], [{'currency': 'MYR', 'amount': '11000'}])
        self.assertTrue(next(p for p in r.data['candidates']['people'] if p['uuid'] == self.test)['has_tab'])
        self.assertEqual(self.client.post(URL, {'team': self.team, 'kind': 'code', 'value': 'DAT'}, format='json').status_code, 400)
        tab = ReportTab.objects.get(kind='code')
        r = self.client.delete(f'{URL}{tab.pk}/')
        self.assertEqual((r.status_code, [t['kind'] for t in r.data['tabs']]), (200, ['employee']))
        self.assertEqual(set(Audit.objects.filter(action__startswith='report_tab').values_list('action', flat=True)),
                         {'report_tab_added', 'report_tab_removed'})

    def test_ads_staff_see_tabs_but_cannot_add_and_other_teams_are_refused(self):
        ReportTab.objects.create(team_uuid=self.team, kind='code', value='DAT', created_by=self.lead)
        self.as_role('ads')
        r = self.client.get(URL, {'team': self.team})
        self.assertEqual((r.status_code, r.data['can_edit'], r.data['candidates']), (200, False, None))
        self.assertEqual([t['value'] for t in r.data['tabs']], ['DAT'])
        self.assertEqual(self.client.post(URL, {'team': self.team, 'kind': 'code', 'value': 'ML6'}, format='json').status_code, 403)
        self.as_role('leader')
        self.assertEqual(self.client.post(URL, {'team': str(uuid4()), 'kind': 'code', 'value': 'ML6'}, format='json').status_code, 403)
        self.assertEqual(self.client.post(URL, {'team': self.team, 'kind': 'employee', 'value': str(uuid4())}, format='json').status_code, 400)
        self.assertEqual(self.client.post(URL, {'team': self.team, 'kind': 'code', 'value': 'A B C D E F G H I J K L'}, format='json').status_code, 400)

    def test_context_lists_manual_tabs_and_the_product_report_accepts_them(self):
        ReportTab.objects.create(team_uuid=self.team, kind='employee', value=self.test, created_by=self.lead)
        ReportTab.objects.create(team_uuid=self.team, kind='code', value='DAT', created_by=self.lead)
        r = self.client.get('/api/v1/crm/context/')
        self.assertEqual(r.status_code, 200)
        tabs = {t['value']: t for t in r.data['report_tabs']}
        self.assertEqual(tabs['DAT']['uuid'], code_person(self.team, 'DAT'))
        self.assertEqual((tabs[self.test]['uuid'], tabs[self.test]['tab_label']), (self.test, 'Test'))
        from .product_report import parameters
        for employee in (self.test, code_person(self.team, 'DAT')):
            self.assertEqual(parameters({'team': self.team, 'employee': employee, 'from': '2026-12-01', 'to': '2026-12-01'}, {**self.ctx, 'role': 'leader'})[2], employee)
        from rest_framework.exceptions import PermissionDenied
        with self.assertRaises(PermissionDenied):  # a person with no Ads title and no manual tab stays outside
            parameters({'team': self.team, 'employee': self.lead, 'from': '2026-12-01', 'to': '2026-12-01'}, {**self.ctx, 'role': 'leader'})
