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

    def test_leader_adds_lists_and_removes_a_code_with_audit(self):
        r = self.client.get(URL, {'team': self.team})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['suggested'], ['EDUX', 'KHANHDN', 'TULT'])
        self.assertIn(self.gg, {p['uuid'] for p in r.json()['people']})
        r = self.client.post(URL, {'team': self.team, 'code': ' tult ', 'employee': self.gg}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual([(c['code'], c['employee_name']) for c in r.json()['codes']], [('TULT', 'Ads GG')])
        self.assertNotIn('TULT', self.client.get(URL, {'team': self.team}).json()['suggested'])
        uuid = r.json()['codes'][0]['uuid']
        self.assertEqual(self.client.delete(f'{URL}{uuid}/').status_code, 200)
        self.assertFalse(AdsCodeAlias.objects.exists())
        self.assertEqual(sorted(Audit.objects.filter(kind='google').values_list('action', flat=True)), ['ads_code_added', 'ads_code_removed'])

    def test_duplicate_code_outsider_and_bad_code_are_refused(self):
        AdsCodeAlias.objects.create(team_uuid=self.other, code='TULT', employee_uuid=self.edu, created_by=self.lead)
        # 26/11/2026: the same code in another Team is fine; twice in one Team is refused.
        self.assertEqual(self.client.post(URL, {'team': self.team, 'code': 'TULT', 'employee': self.gg}, format='json').status_code, 201)
        self.assertEqual(self.client.post(URL, {'team': self.team, 'code': 'TULT', 'employee': self.gg}, format='json').status_code, 400)
        self.assertEqual(self.client.post(URL, {'team': self.team, 'code': 'DONGNT', 'employee': self.edu}, format='json').status_code, 400)
        self.assertEqual(self.client.post(URL, {'team': self.team, 'code': 'A', 'employee': self.gg}, format='json').status_code, 400)
        self.assertEqual(self.client.post(URL, {'team': self.team, 'code': 'X-Y', 'employee': self.gg}, format='json').status_code, 400)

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
        self.assertEqual(r.status_code, 400)
        self.assertIn('xóa sổ', str(r.content.decode()))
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


class NewCodeRowTests(Base):
    """User 26/11/2026: each unmapped Ads code gets its own "Nhân sự mới · CODE" row in the GG table instead of one
    shared "Chưa phân bổ" row; the costs of the rows still add up to the same Team total."""
    def gg_report(self):
        from . import cpqc
        def sheet(params, ctx, details=True):
            return {'groups': {'employee_uuid': [], 'employee_date': []}}
        with patch.object(cpqc, 'report_sheet', sheet), \
                patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            return cpqc._report_cpqc({'team': self.team, 'from': '2026-11-19', 'to': '2026-11-19', 'unit': 'GG'}, {**self.ctx, 'role': 'leader'})

    def test_each_unmapped_code_is_its_own_row_and_totals_do_not_change(self):
        AdsCodeAlias.objects.create(team_uuid=self.team, code='TULT', employee_uuid=self.gg, created_by=self.lead)
        GoogleAdsCampaignDay.objects.create(account=self.account, campaign_id='4', name=' - VIT - NO CODE',
                                            status='ENABLED', date=date(2026, 11, 19), cost_micros=1_000_000, currency='USD',
                                            source_revision='r' * 64, fetched_at=timezone.now())
        result = self.gg_report()
        rows = {p['name']: p for p in result['groups']['employee_uuid']}
        self.assertIn('Nhân sự mới · EDUX', rows)
        self.assertIn('Nhân sự mới · KHANHDN', rows)
        self.assertEqual((rows['Nhân sự mới · EDUX']['new_code'], rows['Nhân sự mới · EDUX']['new_since']), ('EDUX', '2026-11-19'))
        # ADR-0122: the row carries the code's stand-in person, so orders counted under the code land on it.
        from .ads_code_fix import code_person
        self.assertEqual(rows['Nhân sự mới · EDUX']['employee_uuid'], code_person(self.team, 'EDUX'))
        self.assertEqual(Decimal(rows['Nhân sự mới · EDUX']['ad_cost']), Decimal('262500'))
        # A campaign name without a code cannot name anyone: it stays in "Chưa phân bổ".
        self.assertEqual(Decimal(rows['Chưa phân bổ']['ad_cost']), Decimal('26250'))
        total = sum(Decimal(p['ad_cost'] or '0') for p in result['groups']['employee_uuid'])
        self.assertEqual(total, Decimal(str(result['metrics']['ad_cost'])))
        self.assertEqual(total, Decimal('262500') * 3 + Decimal('26250'))

    def test_mapping_the_code_moves_the_row_to_the_person(self):
        AdsCodeAlias.objects.create(team_uuid=self.team, code='EDUX', employee_uuid=self.gg, created_by=self.lead)
        names = {p['name'] for p in self.gg_report()['groups']['employee_uuid']}
        self.assertNotIn('Nhân sự mới · EDUX', names)
        self.assertIn('Nhân sự mới · KHANHDN', names)

    def test_new_code_fields_survive_the_sales_and_history_steps(self):
        """Regression 26/11/2026: the Webcake sales and Sheet history steps rebuild each person row; they used five
        fixed keys and dropped new_code / new_since, so the screen showed no ERP picker. Both now use person_refs."""
        import inspect
        from . import sheet_history, webcake_reporting
        from .sheet_metrics import person_refs
        row = next(p for p in self.gg_report()['groups']['employee_uuid'] if p.get('new_code') == 'EDUX')
        kept = next(p for p in person_refs([row, {'key': 'k', 'employee_uuid': 'e', 'team_uuid': 't', 'employee_code': 'C', 'name': 'N'}]) if p['key'] == row['key'])
        self.assertEqual((kept['new_code'], kept['new_since']), ('EDUX', '2026-11-19'))
        self.assertIn('person_refs(', inspect.getsource(webcake_reporting.apply_report_sales))
        self.assertIn('person_refs(', inspect.getsource(sheet_history.apply))

    def test_new_code_rows_reach_the_web_response(self):
        """Regression 26/11/2026: the report view's last filter (filter_ads_report) drops rows without an ERP person,
        which removed the "Nhân sự mới" rows before they reached the screen. Tested through the real endpoint."""
        from . import cpqc
        def sheet(params, ctx, details=True):
            return {'groups': {'employee_uuid': [], 'employee_date': []}}
        with patch.object(cpqc, 'report_sheet', sheet):
            r = self.client.get('/api/v1/crm/reports/', {'report_source': 'facebook_sheet', 'team': self.team, 'unit': 'GG',
                                                          'from': '2026-11-19', 'to': '2026-11-19'})
        self.assertEqual(r.status_code, 200, r.content)
        people = {p['name']: p for p in r.data['groups']['employee_uuid']}
        self.assertEqual((people['Nhân sự mới · EDUX']['new_code'], people['Nhân sự mới · EDUX']['new_since']), ('EDUX', '2026-11-19'))
        self.assertIn('Nhân sự mới · KHANHDN', people)
        days = [d for d in r.data['groups']['employee_date'] if d.get('new_code') == 'EDUX']
        self.assertEqual(len(days), 1)
        self.assertNotIn('Chưa phân bổ', people)  # the shared unassigned row stays hidden, as before
