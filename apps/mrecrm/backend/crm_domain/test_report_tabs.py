"""ADR-0122 (user 02/12/2026, mockup "tab-nhan-su-them-tay"): a Leader/CEO adds report tabs by hand for an ERP person
of any job title; Ads staff only see them. ADR-0128 (user 03/12/2026): no more tabs by Ads code; saved code tabs are
hidden, not deleted."""
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from rest_framework.test import APIClient

from .ads_code_fix import code_person
from .models import Audit, ReportTab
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

    def test_leader_adds_a_non_ads_person_tab_and_removes_it(self):
        r = self.client.post(URL, {'team': self.team, 'kind': 'employee', 'value': self.test}, format='json')  # job title "Test"
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([(t['kind'], t['value'], t['uuid']) for t in r.data['tabs']], [('employee', self.test, self.test)])
        self.assertEqual(r.data['candidates']['codes'], [])
        self.assertTrue(next(p for p in r.data['candidates']['people'] if p['uuid'] == self.test)['has_tab'])
        self.assertEqual(self.client.post(URL, {'team': self.team, 'kind': 'employee', 'value': self.test}, format='json').status_code, 400)
        tab = ReportTab.objects.get()
        r = self.client.delete(f'{URL}{tab.pk}/')
        self.assertEqual((r.status_code, r.data['tabs']), (200, []))
        self.assertEqual(set(Audit.objects.filter(action__startswith='report_tab').values_list('action', flat=True)),
                         {'report_tab_added', 'report_tab_removed'})

    def test_a_code_tab_is_refused(self):
        r = self.client.post(URL, {'team': self.team, 'kind': 'code', 'value': 'DAT'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertFalse(ReportTab.objects.exists())

    def test_ads_staff_see_tabs_but_cannot_add_and_other_teams_are_refused(self):
        ReportTab.objects.create(team_uuid=self.team, kind='employee', value=self.test, created_by=self.lead)
        self.as_role('ads')
        r = self.client.get(URL, {'team': self.team})
        self.assertEqual((r.status_code, r.data['can_edit'], r.data['candidates']), (200, False, None))
        self.assertEqual([t['value'] for t in r.data['tabs']], [self.test])
        self.assertEqual(self.client.post(URL, {'team': self.team, 'kind': 'employee', 'value': self.fb}, format='json').status_code, 403)
        self.as_role('leader')
        self.assertEqual(self.client.post(URL, {'team': str(uuid4()), 'kind': 'employee', 'value': self.fb}, format='json').status_code, 403)
        self.assertEqual(self.client.post(URL, {'team': self.team, 'kind': 'employee', 'value': str(uuid4())}, format='json').status_code, 400)

    def test_saved_code_tabs_are_hidden_and_the_product_report_refuses_them(self):
        ReportTab.objects.create(team_uuid=self.team, kind='employee', value=self.test, created_by=self.lead)
        ReportTab.objects.create(team_uuid=self.team, kind='code', value='DAT', created_by=self.lead)
        r = self.client.get('/api/v1/crm/context/')
        self.assertEqual(r.status_code, 200)
        tabs = {t['value']: t for t in r.data['report_tabs']}
        self.assertNotIn('DAT', tabs)
        self.assertEqual((tabs[self.test]['uuid'], tabs[self.test]['tab_label']), (self.test, 'Test'))
        self.assertEqual([t['value'] for t in self.client.get(URL, {'team': self.team}).data['tabs']], [self.test])
        from .product_report import parameters
        self.assertEqual(parameters({'team': self.team, 'employee': self.test, 'from': '2026-12-01', 'to': '2026-12-01'}, {**self.ctx, 'role': 'leader'})[2], self.test)
        from rest_framework.exceptions import PermissionDenied
        for employee in (self.lead, code_person(self.team, 'DAT')):  # no Ads title and no tab / a code stand-in
            with self.assertRaises(PermissionDenied):
                parameters({'team': self.team, 'employee': employee, 'from': '2026-12-01', 'to': '2026-12-01'}, {**self.ctx, 'role': 'leader'})
