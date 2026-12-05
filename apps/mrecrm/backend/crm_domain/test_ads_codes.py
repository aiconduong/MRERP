"""ADR-0096 (user 20/11/2026): Ads codes on Google campaign names -> the Team's people (GG unit only)."""
from datetime import date
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import google_cost
from .cpqc import UNASSIGNED
from .models import AdsCodeAlias, Audit, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsSync
from .test_ads_units import split_context

URL = '/api/v1/crm/google/ads-codes/'


class Base(TestCase):
    def setUp(self):
        self.ctx, self.team, self.other, self.fb, self.gg, self.test, self.lead = split_context()
        self.edu = str(uuid4())
        self.ctx['employees'].append({'uuid': self.edu, 'code': 'MRE200', 'name': 'EDU Ads', 'job_title': 'Ads Google',
                                      'rank': 'staff', 'team_uuid': self.other})
        connection = GoogleAdsConnection.objects.create(team_uuid=self.team, source_id='gteam-0123456789ab', source_revision='r' * 64, mcc_id='1234567890')
        self.account = GoogleAdsAccount.objects.create(connection=connection, customer_id='2222222222', name='MRE COM - LINHTHU - B2',
                                                       currency='USD', timezone='Asia/Manila')
        GoogleAdsSync.objects.create(account=self.account, kind='backfill', date_from=date(2026, 11, 1), date_to=date(2026, 11, 30),
                                     state='ok', started_at=timezone.now(), finished_at=timezone.now())
        for cid, name in [('1', 'TULT - VIT - TOILET BRUSH - 15/11 - C1'), ('2', 'EDUX - VIT - GLOVES'), ('3', 'KHANHDN - VIT - OATS')]:
            GoogleAdsCampaignDay.objects.create(account=self.account, campaign_id=cid, name=name, status='ENABLED', date=date(2026, 11, 19),
                                                cost_micros=10_000_000, currency='USD', source_revision='r' * 64, fetched_at=timezone.now())
        self.client = APIClient()
        self.as_role('leader')

    def as_role(self, role):
        ctx = {**self.ctx, 'role': role, 'write_teams': [{'uuid': self.team}] if role == 'leader' else []}
        patcher = patch('crm_domain.identity.fetch_context', side_effect=lambda request: ctx)
        patcher.start(); self.addCleanup(patcher.stop)

    def costs(self):
        return google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'], include_unassigned=True)


class AdsCodeTests(Base):

    def test_a_mapped_code_puts_the_campaign_on_its_person(self):
        AdsCodeAlias.objects.create(team_uuid=self.team, code='TULT', employee_uuid=self.gg, created_by=self.lead)
        costs, _, _, traces = self.costs()
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('262500'))  # 10 USD x default 26250
        self.assertEqual({t['unknown_code'] for t in traces[(UNASSIGNED, '2026-11-19')]}, {'EDUX', 'KHANHDN'})

    def test_another_teams_ads_code_does_not_hide_this_teams_campaigns(self):
        # User 26/11/2026: each Team has its own code table; EDUX mapped in another Team is still this Team's money.
        costs, _, _, traces = self.costs()
        before = Decimal(costs[(UNASSIGNED, '2026-11-19')]['ad_cost'])
        AdsCodeAlias.objects.create(team_uuid=self.other, code='EDUX', employee_uuid=self.edu, created_by=self.lead)
        costs, _, _, traces = self.costs()
        self.assertEqual({t['unknown_code'] for t in traces[(UNASSIGNED, '2026-11-19')]}, {'TULT', 'KHANHDN', 'EDUX'})
        self.assertEqual(Decimal(costs[(UNASSIGNED, '2026-11-19')]['ad_cost']), before)
        self.assertGreater(before, Decimal('525000'))

    def test_crm_lists_codes_but_no_longer_adds_or_removes_one(self):
        """ADR-0128 (user 03/12/2026): the Ads code is filled on the ERP profile only; the CRM table is read-only and
        the codes already in it stay (removing one would move its past numbers)."""
        r = self.client.get(URL, {'team': self.team})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['suggested'], ['EDUX', 'KHANHDN', 'TULT'])
        r = self.client.post(URL, {'team': self.team, 'code': ' tult ', 'employee': self.gg}, format='json')
        self.assertEqual(r.status_code, 403, r.content)
        self.assertIn('hồ sơ nhân sự ERP', r.content.decode())
        self.assertFalse(AdsCodeAlias.objects.exists())
        row = AdsCodeAlias.objects.create(team_uuid=self.team, code='TULT', employee_uuid=self.gg, created_by=self.lead)
        self.assertEqual([(c['code'], c['employee_name']) for c in self.client.get(URL, {'team': self.team}).json()['codes']], [('TULT', 'Ads GG')])
        self.assertEqual(self.client.delete(f'{URL}{row.pk}/').status_code, 403)
        self.assertTrue(AdsCodeAlias.objects.filter(pk=row.pk).exists())
        self.assertFalse(Audit.objects.filter(kind='google').exists())

    def test_another_teams_leader_is_refused_before_anything(self):
        self.assertEqual(self.client.post(URL, {'team': self.other, 'code': 'TULT', 'employee': self.edu}, format='json').status_code, 403)
        self.assertFalse(AdsCodeAlias.objects.exists())

    def test_ads_staff_read_but_cannot_change(self):
        self.as_role('ads')
        self.assertIn(self.client.get(URL, {'team': self.team}).status_code, {200, 403})
        self.assertEqual(self.client.post(URL, {'team': self.team, 'code': 'TULT', 'employee': self.gg}, format='json').status_code, 403)
        row = AdsCodeAlias.objects.create(team_uuid=self.team, code='TULT', employee_uuid=self.gg, created_by=self.lead)
        self.assertEqual(self.client.delete(f'{URL}{row.pk}/').status_code, 403)
        self.assertTrue(AdsCodeAlias.objects.exists())


class FormerPeopleTests(Base):
    """Plan approved 20/11/2026: people who left keep their past costs; their code is retired, never moved."""
    def setUp(self):
        super().setUp()
        self.gone = str(uuid4())
        self.ctx['former_employees'] = [{'uuid': self.gone, 'code': 'MRE020', 'name': 'Khánh DN', 'job_title': 'Ads Google',
                                         'team_uuid': self.team, 'status': 'terminated', 'left_on': '2026-11-14'},
                                        {'uuid': str(uuid4()), 'code': 'MRE300', 'name': 'EDU cũ', 'job_title': 'Ads Google',
                                         'team_uuid': self.other, 'status': 'terminated', 'left_on': '2026-10-01'}]
        AdsCodeAlias.objects.create(team_uuid=self.team, code='KHANHDN', employee_uuid=self.gone, created_by=self.lead)
        self.as_role('leader')  # the request context now carries the former people too

    def test_former_person_keeps_costs_and_late_spend_is_flagged(self):
        refs = self.ctx['employees'] + self.ctx['former_employees'][:1]
        costs, issues, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), refs, include_unassigned=True)
        self.assertEqual(Decimal(costs[(self.gone, '2026-11-19')]['ad_cost']), Decimal('262500'))
        self.assertTrue(any('đã nghỉ' in i and 'sau ngày nghỉ' in i for i in issues))  # 19/11 is after the 14/11 leave day

    def test_report_row_is_labelled_and_the_code_is_locked(self):
        from . import cpqc
        def sheet(params, ctx, details=True):
            return {'groups': {'employee_uuid': [], 'employee_date': []}}
        with patch('crm_domain.identity.fetch_context', side_effect=lambda request: self.ctx), patch.object(cpqc, 'report_sheet', sheet), \
                patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            result = cpqc._report_cpqc({'team': self.team, 'from': '2026-11-19', 'to': '2026-11-19', 'unit': 'GG'}, {**self.ctx, 'role': 'leader'})
        names = {p['employee_uuid']: p['name'] for p in result['groups']['employee_uuid']}
        self.assertEqual(names.get(self.gone), 'Khánh DN · đã nghỉ 14/11')
        listing = self.client.get(URL, {'team': self.team}).json()
        row = next(c for c in listing['codes'] if c['code'] == 'KHANHDN')
        self.assertEqual((row['former'], row['locked'], row['active']), (True, True, False))
        self.assertIn(self.gone, {p['uuid'] for p in listing['people'] if p['former']})
        self.assertNotIn('EDU cũ', {p['name'] for p in listing['people']})  # another Team's former people stay out
        r = self.client.delete(f"{URL}{row['uuid']}/")
        self.assertEqual(r.status_code, 403)
        self.assertTrue(AdsCodeAlias.objects.filter(code='KHANHDN').exists())


class FormerPeopleReportFilterTests(TestCase):
    def test_report_filter_keeps_former_ads_people_and_ranking_does_not(self):
        from .ads_participation import filter_ads_ranking, filter_ads_report
        ctx = {'performance_employees': [{'uuid': 'a', 'job_title': 'Ads Google', 'rank': 'staff'}],
               'former_employees': [{'uuid': 'gone', 'job_title': 'Ads Google', 'status': 'terminated'},
                                    {'uuid': 'hr', 'job_title': 'HR', 'status': 'terminated'}]}
        rows = [{'employee_uuid': u, 'key': f't/{u}'} for u in ('a', 'gone', 'hr')]
        report = filter_ads_report({'groups': {'employee_uuid': rows, 'employee_date': rows}}, ctx)
        self.assertEqual([r['employee_uuid'] for r in report['groups']['employee_uuid']], ['a', 'gone'])
        ranking = filter_ads_ranking({'results': [{'employee_uuid': 'a', 'rank': 1}, {'employee_uuid': 'gone', 'rank': 2}]}, ctx)
        self.assertEqual([r['employee_uuid'] for r in ranking['results']], ['a'])


class UnrecognizedRowTests(Base):
    """ADR-0128 (user 03/12/2026): every Ads code no ERP profile holds yet is in the Team's one "Chưa nhận diện" row
    (no row per code any more); the rows still add up to the same Team total."""
    def gg_report(self):
        from . import cpqc
        def sheet(params, ctx, details=True):
            return {'groups': {'employee_uuid': [], 'employee_date': []}}
        with patch.object(cpqc, 'report_sheet', sheet), \
                patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            return cpqc._report_cpqc({'team': self.team, 'from': '2026-11-19', 'to': '2026-11-19', 'unit': 'GG'}, {**self.ctx, 'role': 'leader'})

    def test_unknown_codes_share_one_row_and_totals_do_not_change(self):
        AdsCodeAlias.objects.create(team_uuid=self.team, code='TULT', employee_uuid=self.gg, created_by=self.lead)
        GoogleAdsCampaignDay.objects.create(account=self.account, campaign_id='4', name=' - VIT - NO CODE',
                                            status='ENABLED', date=date(2026, 11, 19), cost_micros=1_000_000, currency='USD',
                                            source_revision='r' * 64, fetched_at=timezone.now())
        result = self.gg_report()
        rows = {p['name']: p for p in result['groups']['employee_uuid']}
        self.assertFalse(any(n.startswith('Nhân sự mới') for n in rows))
        self.assertFalse(any(p.get('new_code') for p in result['groups']['employee_uuid']))
        self.assertIsNone(rows['Chưa nhận diện']['employee_uuid'])
        self.assertEqual(Decimal(rows['Chưa nhận diện']['ad_cost']), Decimal('262500') * 2 + Decimal('26250'))  # EDUX, KHANHDN, no code
        total = sum(Decimal(p['ad_cost'] or '0') for p in result['groups']['employee_uuid'])
        self.assertEqual(total, Decimal(str(result['metrics']['ad_cost'])))
        self.assertEqual(total, Decimal('262500') * 3 + Decimal('26250'))

    def test_the_erp_code_moves_the_cost_out_of_the_row(self):
        from .test_team_onboarding_simulation import erp_code
        erp_code(self.team, 'EDUX', self.gg)
        rows = {p['name']: p for p in self.gg_report()['groups']['employee_uuid']}
        self.assertEqual(Decimal(rows['Chưa nhận diện']['ad_cost']), Decimal('262500') * 2)  # KHANHDN, TULT

    def test_the_row_reaches_the_web_response(self):
        """filter_ads_report drops rows without an ERP person; the Team's "Chưa nhận diện" row is kept (ADR-0128)."""
        from . import cpqc
        def sheet(params, ctx, details=True):
            return {'groups': {'employee_uuid': [], 'employee_date': []}}
        with patch.object(cpqc, 'report_sheet', sheet):
            r = self.client.get('/api/v1/crm/reports/', {'report_source': 'facebook_sheet', 'team': self.team, 'unit': 'GG',
                                                          'from': '2026-11-19', 'to': '2026-11-19'})
        self.assertEqual(r.status_code, 200, r.content)
        people = {p['name']: p for p in r.data['groups']['employee_uuid']}
        self.assertEqual(Decimal(people['Chưa nhận diện']['ad_cost']), Decimal('262500') * 3)
        self.assertEqual(len([d for d in r.data['groups']['employee_date'] if d['key'].endswith('/__unassigned__')]), 1)

    def test_ads_staff_never_get_the_row(self):
        from . import cpqc
        def sheet(params, ctx, details=True):
            return {'groups': {'employee_uuid': [], 'employee_date': []}}
        ctx = {**self.ctx, 'role': 'ads', 'employee_uuid': self.gg, 'team_read_access': False}
        with patch.object(cpqc, 'report_sheet', sheet), \
                patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            result = cpqc._report_cpqc({'team': self.team, 'from': '2026-11-19', 'to': '2026-11-19', 'unit': 'GG'}, ctx)
        self.assertNotIn('Chưa nhận diện', {p['name'] for p in result['groups']['employee_uuid']})
