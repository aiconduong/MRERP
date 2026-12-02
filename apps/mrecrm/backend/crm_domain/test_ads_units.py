"""ADR-0092/0094: Ads units (Facebook / Google) inside a split Team: Team -> platform -> person."""
from datetime import date
from uuid import uuid4
from unittest.mock import patch
from django.test import TestCase
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.test import APIClient
from django.utils import timezone
from .ads_platform import platform_of
from .ads_units import selected_unit, title_people, unit_people, unit_filter
from .models import Order, WebcakeReportBinding, WebcakeReportOrder, WebcakeSourceOrder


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
    def test_who_sees_which_unit_follows_the_title_and_costs_follow_the_source(self):
        ctx, team, other, fb, gg, test, lead = split_context()
        self.assertIsNone(unit_people(ctx, team))  # whole Team
        self.assertIsNone(unit_people(ctx, team, 'fb'))  # FB: the Team's whole Facebook source
        self.assertEqual(unit_people(ctx, team, 'GG'), set())  # no Google cost source in CRM yet
        self.assertEqual(title_people(ctx, team, 'GG'), {gg})
        with self.assertRaises(ValidationError):
            unit_people(ctx, other, 'FB')  # EDU is not split
        with self.assertRaises(ValidationError):
            unit_people(ctx, team, 'TT')
        ctx['unit_scope'] = {team: 'GG'}  # an Ads Google employee
        self.assertEqual(selected_unit(ctx, team), 'GG')  # forced even without asking
        with self.assertRaises(PermissionDenied):
            unit_people(ctx, team, 'FB')
        self.assertIsNone(unit_people(ctx, other))  # other Teams untouched

    def test_platform_comes_only_from_click_identifiers(self):
        self.assertEqual(platform_of('https://x.test/p?fbclid=abc&utm_source=linhtx-piano'), 'facebook')
        self.assertEqual(platform_of('https://x.test/p?gclid=abc'), 'google')
        self.assertEqual(platform_of('https://x.test/p?gbraid=abc'), 'google')
        self.assertEqual(platform_of('https://x.test/p?utm_source=google'), '')  # names, not proof
        self.assertEqual(platform_of('https://x.test/p?gclid=a&fbclid=b'), '')  # unclear
        self.assertEqual(platform_of(None), '')


class UnitOrdersTests(TestCase):
    def setUp(self):
        self.ctx, self.team, self.other, self.fb, self.gg, self.test, self.lead = split_context()
        patcher = patch('crm_domain.identity.fetch_context', side_effect=lambda request: self.ctx)
        patcher.start(); self.addCleanup(patcher.stop)
        self.client = APIClient()
        day = timezone.localdate().replace(day=1)  # the app clock (tests run on a November 2026 clock)
        now = timezone.now()
        # A/B/C: no platform (the person's title decides); E: Ads Facebook person, Google click;
        # F: Ads Google person, Facebook click; D: another Team.
        for code, team, employee, platform in [('A', self.team, self.fb, None), ('B', self.team, self.gg, None),
                                               ('C', self.team, None, None), ('E', self.team, self.fb, 'google'),
                                               ('F', self.team, self.gg, 'facebook'), ('D', self.other, str(uuid4()), None)]:
            order = Order.objects.create(code=code, team_uuid=team, team_name='x', employee_uuid=employee, date=day,
                                         source='QA', processing='x', delivery='x', payment='x')
            if platform:
                binding = WebcakeReportBinding.objects.create(organization_id='o', page_id=uuid4(), employee_uuid=employee,
                    team_uuid=team, employee_code=code, date_from=day, new_orders_from=now, price_mode='source', currency='VND')
                source = WebcakeSourceOrder.objects.create(organization_id='o', source_id=uuid4(), source_created_at=now,
                    source_updated_at=now, last_seen_at=now, platform=platform)
                WebcakeReportOrder.objects.create(order=order, source=source, binding=binding, date=day, state='accepted',
                                                  reason='', currency='VND', business_hash=code)

    def codes(self, **params):
        response = self.client.get('/api/v1/crm/orders/', params)
        self.assertEqual(response.status_code, 200, response.data)
        return sorted(r['code'] for r in response.data['results'])

    def test_platform_first_then_the_person_title(self):
        self.assertEqual(self.codes(team=self.team), ['A', 'B', 'C', 'E', 'F'])
        self.assertEqual(self.codes(team=self.team, unit='FB'), ['A', 'C', 'F'])
        self.assertEqual(self.codes(team=self.team, unit='GG'), ['B', 'E'])

    def test_ads_google_is_limited_to_its_unit(self):
        self.ctx['unit_scope'] = {self.team: 'GG'}
        self.assertEqual(self.codes(team=self.team), ['B', 'E'])
        self.assertEqual(self.client.get('/api/v1/crm/orders/', {'team': self.team, 'unit': 'FB'}).status_code, 403)
        everything = self.codes()  # no Team selected: still only its unit in that Team
        self.assertEqual([c for c in everything if c != 'D'], ['B', 'E'])
        self.assertIn('D', everything)

    def test_combined_team_value_from_a_unit_selector(self):
        self.assertEqual(self.codes(team=f'{self.team}:GG'), ['B', 'E'])
        self.ctx['unit_scope'] = {self.team: 'FB'}
        self.assertEqual(self.client.get('/api/v1/crm/orders/', {'team': f'{self.team}:GG'}).status_code, 403)

    def test_unit_needs_a_team(self):
        self.assertEqual(self.client.get('/api/v1/crm/orders/', {'unit': 'FB'}).status_code, 400)
        qs = unit_filter(Order.objects.all(), self.ctx, {'team': self.team, 'unit': 'FB'})
        self.assertEqual(sorted(o.code for o in qs), ['A', 'C', 'F'])


class UnitReportTests(TestCase):
    def test_cpqc_fb_reads_the_facebook_source_and_gg_reads_google(self):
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

        def google_converted(ctx_, team_, start, end, refs, *a, **k):  # ADR-0096: GG reads Google Ads, not CampaignDay
            captured['google'] = {r['uuid'] for r in refs}; captured['unassigned'] = k.get('include_unassigned')
            return {}, [], 'gsig', {}
        from . import cpqc, google_cost
        with patch.object(cpqc, 'report_sheet', sheet), patch.object(cpqc, 'converted', converted),                 patch.object(google_cost, 'converted', google_converted), patch.object(google_cost, 'team_accounts', return_value=[]), \
                patch.object(cpqc, 'report_accounts', return_value=([], None)), \
                patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            query = {'team': team, 'from': '2026-11-01', 'to': '2026-11-01'}
            google = cpqc._report_cpqc({**query, 'unit': 'GG'}, ctx)
            self.assertNotIn('refs', captured)  # the Facebook conversion is not used for GG
            self.assertEqual(captured['google'], {fb, gg, test, lead})  # owners come from campaign codes, like FB
            self.assertTrue(captured['unassigned'])  # the Google source keeps its unassigned costs
            self.assertEqual(google['cost_source'], 'google')
            # User 19/11/2026: the GG table lists GG staff only, the FB table never lists GG staff.
            self.assertEqual([p['employee_uuid'] for p in google['groups']['employee_uuid']], [gg])
            self.assertEqual(google['metrics']['count'], 1)
            facebook = cpqc._report_cpqc({**query, 'unit': 'FB'}, ctx)
            self.assertTrue(captured['unassigned'])  # the Facebook source keeps its unassigned costs
            self.assertEqual(facebook['cost_source'], 'facebook')
            self.assertEqual([p['employee_uuid'] for p in facebook['groups']['employee_uuid']], [fb])
            self.assertEqual(facebook['metrics']['count'], 1)
            whole = cpqc._report_cpqc(query, ctx)
            self.assertEqual(whole['metrics']['count'], 2)


class PlatformBackfillTests(TestCase):
    def test_existing_orders_get_their_platform_from_the_stored_link(self):
        import importlib
        from django.apps import apps
        now = timezone.now()
        fb = WebcakeSourceOrder.objects.create(organization_id='o', source_id=uuid4(), source_created_at=now, source_updated_at=now,
                                               last_seen_at=now, details={'location': 'https://x.test/p?fbclid=1'})
        plain = WebcakeSourceOrder.objects.create(organization_id='o', source_id=uuid4(), source_created_at=now,
                                                  source_updated_at=now, last_seen_at=now, details={'location': 'https://x.test/p'})
        importlib.import_module('crm_domain.migrations.0045_order_platform').backfill(apps, None)
        fb.refresh_from_db(); plain.refresh_from_db()
        self.assertEqual((fb.platform, plain.platform), ('facebook', ''))
