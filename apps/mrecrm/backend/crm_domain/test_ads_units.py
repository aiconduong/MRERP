"""ADR-0092: Ads units (Facebook / Google) inside a split Team."""
from datetime import date
from uuid import uuid4
from unittest.mock import patch
from django.test import TestCase
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.test import APIClient
from .ads_units import selected_unit, unit_people, unit_filter
from .models import Order


def split_context(role='leader', me=None):
    team, other = str(uuid4()), str(uuid4())
    fb, gg, test, lead = (str(uuid4()) for _ in range(4))
    people = [
        {'uuid': fb, 'code': 'FB1', 'name': 'Ads FB', 'job_title': 'Ads Facebook', 'rank': 'staff', 'team_uuid': team},
        {'uuid': gg, 'code': 'GG1', 'name': 'Ads GG', 'job_title': 'Ads Google', 'rank': 'staff', 'team_uuid': team},
        {'uuid': test, 'code': 'TE1', 'name': 'Test', 'job_title': 'Test', 'rank': 'staff', 'team_uuid': team},
        {'uuid': lead, 'code': 'LD1', 'name': 'Leader', 'job_title': '', 'rank': 'leader', 'team_uuid': team},
    ]
    ctx = {'employee_uuid': me or lead, 'role': role, 'team_uuid': team, 'company_scope': False,
           'team_read_access': True, 'scope_version': 2, 'can_read_contacts': True,
           'teams': [{'uuid': team, 'code': 'TREND_ADS', 'name': 'Trend Ads', 'units': ['FB', 'GG']},
                     {'uuid': other, 'code': 'EDU', 'name': 'EDU', 'units': []}],
           'write_teams': [], 'employees': people, 'performance_employees': people, 'unit_scope': {}}
    return ctx, team, other, fb, gg, test, lead


class UnitRuleTests(TestCase):
    def test_units_follow_job_titles_and_viewer_scope(self):
        ctx, team, other, fb, gg, test, lead = split_context()
        self.assertIsNone(unit_people(ctx, team))  # no unit: the whole Team
        self.assertEqual(unit_people(ctx, team, 'fb'), {fb})
        self.assertEqual(unit_people(ctx, team, 'GG'), {gg})
        with self.assertRaises(ValidationError):
            unit_people(ctx, other, 'FB')  # EDU is not split
        with self.assertRaises(ValidationError):
            unit_people(ctx, team, 'TT')
        ctx['unit_scope'] = {team: 'FB'}  # an Ads Facebook employee
        self.assertEqual(selected_unit(ctx, team), 'FB')  # forced even without asking
        self.assertEqual(unit_people(ctx, team), {fb})
        with self.assertRaises(PermissionDenied):
            unit_people(ctx, team, 'GG')
        self.assertIsNone(unit_people(ctx, other))  # other Teams untouched


class UnitOrdersTests(TestCase):
    def setUp(self):
        self.ctx, self.team, self.other, self.fb, self.gg, self.test, self.lead = split_context()
        patcher = patch('crm_domain.identity.fetch_context', side_effect=lambda request: self.ctx)
        patcher.start(); self.addCleanup(patcher.stop)
        self.client = APIClient()
        day = date.today().replace(day=1)
        for code, team, employee in [('A', self.team, self.fb), ('B', self.team, self.gg), ('C', self.team, None),
                                     ('D', self.other, str(uuid4()))]:
            Order.objects.create(code=code, team_uuid=team, team_name='x', employee_uuid=employee, date=day,
                                 source='QA', processing='x', delivery='x', payment='x')

    def codes(self, **params):
        response = self.client.get('/api/v1/crm/orders/', params)
        self.assertEqual(response.status_code, 200, response.data)
        return sorted(r['code'] for r in response.data['results'])

    def test_leader_sees_each_unit_and_the_whole_team(self):
        self.assertEqual(self.codes(team=self.team), ['A', 'B', 'C'])
        self.assertEqual(self.codes(team=self.team, unit='FB'), ['A'])
        self.assertEqual(self.codes(team=self.team, unit='GG'), ['B'])

    def test_ads_facebook_is_limited_to_its_unit(self):
        self.ctx['unit_scope'] = {self.team: 'FB'}
        self.assertEqual(self.codes(team=self.team), ['A'])
        self.assertEqual(self.client.get('/api/v1/crm/orders/', {'team': self.team, 'unit': 'GG'}).status_code, 403)
        self.assertNotIn('B', self.codes())  # no Team selected: still only its unit in that Team
        self.assertIn('D', self.codes())

    def test_combined_team_value_from_a_unit_selector(self):
        self.assertEqual(self.codes(team=f'{self.team}:GG'), ['B'])
        self.ctx['unit_scope'] = {self.team: 'FB'}
        self.assertEqual(self.client.get('/api/v1/crm/orders/', {'team': f'{self.team}:GG'}).status_code, 403)

    def test_unit_needs_a_team(self):
        self.assertEqual(self.client.get('/api/v1/crm/orders/', {'unit': 'FB'}).status_code, 400)
        qs = unit_filter(Order.objects.all(), self.ctx, {'team': self.team, 'unit': 'GG'})
        self.assertEqual([o.code for o in qs], ['B'])


class UnitReportTests(TestCase):
    def test_cpqc_report_keeps_only_unit_people_and_drops_unassigned(self):
        ctx, team, other, fb, gg, test, lead = split_context()
        period = ['2026-11-01']
        def sheet(params, ctx, details=True):
            people = [{'key': f'{team}/{u}', 'employee_uuid': u, 'team_uuid': team, 'name': n, 'employee_code': n}
                      for u, n in [(fb, 'FB1'), (gg, 'GG1')]]
            daily = [{**p, 'date': period[0], 'count': 1, 'value': '100'} for p in people]
            return {'groups': {'employee_uuid': people, 'employee_date': daily}}
        captured = {}
        def converted(team_, start, end, refs, *a, **k):
            captured['refs'] = {r['uuid'] for r in refs}; captured['unassigned'] = k.get('include_unassigned')
            return {}, [], 'sig', {}
        from . import cpqc
        with patch.object(cpqc, 'report_sheet', sheet), patch.object(cpqc, 'converted', converted), \
                patch.object(cpqc, 'report_accounts', return_value=([], None)), \
                patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            result = cpqc._report_cpqc({'team': team, 'from': '2026-11-01', 'to': '2026-11-01', 'unit': 'GG'}, ctx)
            self.assertEqual(captured, {'refs': {gg}, 'unassigned': False})
            self.assertEqual([p['employee_uuid'] for p in result['groups']['employee_uuid']], [gg])
            self.assertEqual(result['metrics']['count'], 1)
            whole = cpqc._report_cpqc({'team': team, 'from': '2026-11-01', 'to': '2026-11-01'}, ctx)
            self.assertEqual(whole['metrics']['count'], 2)
            self.assertTrue(captured['unassigned'])
