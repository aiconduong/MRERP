"""Many Teams connected at once (ADR-0080/0090/0091): each Team's sources stay its own, every role sees
only what it may, and each Team's report returns that Team's numbers.

Setup, day 2026-10-01, rate 25 000 VND/USD:
- Team A (own Facebook source): act_111 "NV001 - VIT - A" 10 USD (A's person a1).
- Team B (shared source):        act_222 "NV002 - VIT - B" 20 USD (B's person b1).
- act_999 is granted to BOTH Teams: NV001-VIT-X 3 USD and NV002-VIT-Y 4 USD. Each Team's read
  recognises only its own people, so the other Team's campaign is unassigned there.
- Sheet sales: A NV001 10 000 000, B NV002 20 000 000.
- Google: each Team saves its own MCC key; previews stay per Team.
"""
import json
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import (CampaignAccount, CampaignConnection, CampaignCoverage, CampaignDay, CampaignReset,
                     GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection)
from .sheet_metrics import commit_sheet, preview_sheet

RATE = Decimal('25000')
A, B, BO = str(uuid4()), str(uuid4()), str(uuid4())
A1, B1, BO1 = str(uuid4()), str(uuid4()), str(uuid4())
TEAMS = {A: {'uuid': A, 'code': 'T_A', 'name': 'Team A'}, B: {'uuid': B, 'code': 'T_B', 'name': 'Team B'},
         BO: {'uuid': BO, 'code': 'BACKOFFICE', 'name': 'BackOffice'}}
PEOPLE = {A1: {'uuid': A1, 'code': 'NV001', 'name': 'Người A', 'job_title': 'Ads Facebook', 'rank': 'staff', 'team_uuid': A},
          B1: {'uuid': B1, 'code': 'NV002', 'name': 'Người B', 'job_title': 'Ads Facebook', 'rank': 'staff', 'team_uuid': B}}


def ctx(role, teams, me=None, home=None, write=None, read_access=False, superuser=False):
    people = [p for p in PEOPLE.values() if p['team_uuid'] in teams]
    if role == 'ads':
        people = [PEOPLE[me]]
    return {'employee_uuid': me or str(uuid4()), 'display_name': role, 'role': role, 'team_uuid': home,
            'company_scope': role in {'ceo', 'accountant'}, 'team_read_access': read_access, 'mkt_sales_gross': superuser,
            'teams': [TEAMS[t] for t in teams], 'write_teams': [TEAMS[t] for t in (write if write is not None else teams)],
            'webcake_teams': [TEAMS[t] for t in teams if t != BO],
            'employees': people, 'performance_employees': [p for p in PEOPLE.values() if p['team_uuid'] in teams]}


ROLES = {
    'ceo': lambda: ctx('ceo', [A, B, BO], home=BO),
    'admin': lambda: ctx('viewer', [A, B], read_access=True, superuser=True, write=[]),
    'leader_a': lambda: ctx('leader', [A], home=A),
    'leader_b': lambda: ctx('leader', [B], home=B),
    'ads_a1': lambda: ctx('ads', [A], me=A1, home=A),
    'viewer_a': lambda: ctx('viewer', [A], home=A, read_access=True, write=[]),
    'accountant': lambda: ctx('accountant', [A, B], home=A),
    'backoffice_leader': lambda: ctx('leader', [BO], home=BO),
}


class MultiTeamTests(TestCase):
    def setUp(self):
        self.ctx = ROLES['ceo']()
        patch('crm_domain.identity.fetch_context', side_effect=lambda r: self.ctx).start()
        self.addCleanup(patch.stopall)
        self.client = APIClient()
        self.conn_a = CampaignConnection.objects.create(team_uuid=A, source_id='team-aaaaaaaaaaaa', source_revision='a' * 64)
        self.conn_b = CampaignConnection.objects.create(team_uuid=B, source_revision='b' * 64)
        acct = lambda conn, aid: CampaignAccount.objects.create(connection=conn, account_id=aid, name=aid, currency='USD', timezone='Asia/Ho_Chi_Minh')
        self.a111, self.a999 = acct(self.conn_a, 'act_111'), acct(self.conn_a, 'act_999')
        self.b222, self.b999 = acct(self.conn_b, 'act_222'), acct(self.conn_b, 'act_999')
        self.read(self.a111, [('1', 'NV001 - VIT - A', '10', A1, A)])
        self.read(self.a999, [('9', 'NV001-VIT-X', '3', A1, A), ('8', 'NV002-VIT-Y', '4', None, None)])
        self.read(self.b222, [('2', 'NV002 - VIT - B', '20', B1, B)])
        self.read(self.b999, [('9', 'NV001-VIT-X', '3', None, None), ('8', 'NV002-VIT-Y', '4', B1, B)])
        for team, accounts in [(A, ['act_111', 'act_999']), (B, ['act_222', 'act_999'])]:
            self.policy(team, accounts)
            self.sheet(team, 'NV001' if team == A else 'NV002', '10.000.000' if team == A else '20.000.000')

    # ---- fixture helpers ----
    def read(self, account, rows, day='2026-10-01'):
        job = CampaignReset.objects.create(account=account, revision=1, actor_uuid=uuid4(), date_from=day, date_to=day, currency='USD',
                                           timezone='Asia/Ho_Chi_Minh', status='complete', fetched_at=timezone.now())
        for cid, name, spend, emp, team in rows:
            CampaignDay.objects.create(reset=job, campaign_id=cid, name=name, source_status='ACTIVE', date=day, spend=spend,
                                       employee_uuid=emp, team_uuid=team, employee_code=name.split('-')[0].strip() if emp else '', basis='initial')
        CampaignCoverage.objects.update_or_create(account=account, date=day, defaults={'reset': job})

    def policy(self, team, accounts):
        body = {'team': team, 'from': '2026-10-01', 'to': '2026-10-31', 'evidence': 'QA multi-team fixture: rate and rule confirmed',
                'inventory_complete': True, 'mode': None,
                'rules': {'accounts': [{'account_id': a, 'currency': 'USD', 'rate': str(RATE)} for a in accounts], 'mode': 'all_recognized', 'campaigns': []}}
        body.pop('mode')
        p = self.client.post('/api/v1/crm/cpqc/policies/', body, format='json')
        assert p.status_code == 201, p.data
        r = self.client.post(f"/api/v1/crm/cpqc/policies/{p.data['uuid']}/commit/", {'confirmed': True}, format='json')
        assert r.status_code == 200, r.data

    def sheet(self, team, code, value):
        payload = {'kind': 'sheet_metrics', 'team_uuid': team, 'from': '2026-10-01', 'to': '2026-10-01',
                   'orders_tsv': f'Ngày\tMã nhân sự\tDoanh số\n01/10\t{code}\t{value}', 'costs_tsv': f'Ngày\tMã nhân sự\tCPQC\n01/10\t{code}\t1'}
        p = preview_sheet(payload, self.ctx)
        commit_sheet(p['uuid'], {'version': p['version'], 'complete': True, 'reason': 'QA multi-team'}, self.ctx)

    def as_(self, role):
        self.ctx = ROLES[role]()

    def report(self, team, **extra):
        return self.client.get('/api/v1/crm/reports/', {'report_source': 'facebook_sheet', 'team': team, 'from': '2026-10-01', 'to': '2026-10-31', **extra})

    @staticmethod
    def person(data, employee):
        return [r for r in data['groups']['employee_uuid'] if r.get('employee_uuid') == employee]

    # ---- reports: each Team gets its own numbers ----
    def test_each_team_report_has_only_its_people_costs_and_sales(self):
        a, b = self.report(A).data, self.report(B).data
        a1, b1 = self.person(a, A1), self.person(b, B1)
        self.assertEqual(Decimal(a1[0]['ad_cost']), (10 + 3) * RATE)  # act_111 + its own campaign on the shared account
        self.assertEqual(Decimal(b1[0]['ad_cost']), (20 + 4) * RATE)
        self.assertFalse(self.person(a, B1))  # B's person never appears in A
        self.assertFalse(self.person(b, A1))
        self.assertGreater(Decimal(b['metrics']['value']), Decimal(a['metrics']['value']))  # each Team's own Sheet sales
        self.assertEqual(Decimal(b['metrics']['value']), 2 * Decimal(a['metrics']['value']))
        # The shared account's other-Team campaign is "Chưa phân bổ" in each Team, never another person's cost.
        self.assertEqual(Decimal(a['unassigned_ad_cost']), 4 * RATE)
        self.assertEqual(Decimal(b['unassigned_ad_cost']), 3 * RATE)
        self.assertEqual({x['account_id'] for x in a['accounts']}, {'act_111', 'act_999'})
        self.assertEqual({x['account_id'] for x in b['accounts']}, {'act_222', 'act_999'})

    def test_report_rights_by_role(self):
        expect = {  # role: (Team A, Team B)
            'ceo': (200, 200), 'leader_a': (200, 403), 'leader_b': (403, 200), 'ads_a1': (200, 403),
            'accountant': (200, 200),
        }
        for role, (code_a, code_b) in expect.items():
            self.as_(role)
            with self.subTest(role=role):
                self.assertEqual(self.report(A).status_code, code_a)
                self.assertEqual(self.report(B).status_code, code_b)

    def test_ads_person_sees_own_cost_and_not_the_unassigned_bucket(self):
        self.as_('ads_a1')
        data = self.report(A).data
        self.assertEqual(Decimal(self.person(data, A1)[0]['ad_cost']), (10 + 3) * RATE)
        self.assertNotIn('unassigned_ad_cost', data)

    def test_leader_a_report_matches_ceo_view_of_team_a(self):
        ceo = self.report(A).data
        self.as_('leader_a')
        leader = self.report(A).data
        self.assertEqual(self.person(leader, A1)[0]['ad_cost'], self.person(ceo, A1)[0]['ad_cost'])
        self.assertEqual(leader['metrics']['value'], ceo['metrics']['value'])

    # ---- connection settings: each role does only what it may, Team by Team ----
    def test_connection_screen_rights_by_role_and_team(self):
        from .webcake_manage import can_open_connections
        reader = lambda op, body: {'configured': False, 'revision': '', 'previous': None} if op == 'status' else {'nonce': 'n' * 20, 'revision': '', 'public_key': 'AAAA'}
        with patch('crm_domain.google_ads.configure', side_effect=reader), patch('crm_domain.facebook_configuration.configuration_call', side_effect=reader):
            # role: (open screen, google GET A, google GET B, google write A, google write B, facebook write A, facebook write B)
            expect = {
                'ceo': (True, 200, 200, 200, 200, 200, 200),
                'admin': (True, 200, 200, 403, 403, 403, 403),
                'leader_a': (True, 200, 403, 200, 403, 200, 403),
                'leader_b': (True, 403, 200, 403, 200, 403, 200),
                'ads_a1': (True, 200, 403, 403, 403, 403, 403),
                'viewer_a': (True, 200, 403, 403, 403, 403, 403),
                'accountant': (False, 403, 403, 403, 403, None, None),
                'backoffice_leader': (False, 403, 403, 403, 403, None, None),
            }
            for role, (opens, ga, gb, wa, wb, fa, fb) in expect.items():
                self.as_(role)
                with self.subTest(role=role):
                    self.assertEqual(can_open_connections(self.ctx), opens)
                    self.assertEqual(self.client.get('/api/v1/crm/context/').data['can_open_connections'], opens)
                    if not opens:
                        self.assertEqual(self.client.get('/api/v1/crm/webcake/manage/').status_code, 403)
                    g = lambda team: self.client.get('/api/v1/crm/google/configuration/', {'team': team}).status_code
                    gw = lambda team: self.client.post('/api/v1/crm/google/configuration/', {'team': team, 'action': 'challenge'}, format='json').status_code
                    self.assertEqual((g(A), g(B), gw(A), gw(B)), (ga, gb, wa, wb))
                    if fa is not None:
                        # Team A already has its own token → "Đổi token" rotates it; Team B is on the shared token → its own token is created.
                        fw = lambda team: self.client.post('/api/v1/crm/facebook/configuration/', {'team': team, 'action': 'challenge', **({} if team == A else {'mode': 'create'})}, format='json').status_code
                        self.assertEqual((fw(A), fw(B)), (fa, fb))

    def test_campaign_sources_list_only_visible_teams(self):
        expect = {'ceo': {A, B}, 'leader_a': {A}, 'leader_b': {B}}
        for role, teams in expect.items():
            self.as_(role)
            with self.subTest(role=role):
                rows = self.client.get('/api/v1/crm/campaigns/source/').data['teams']
                self.assertEqual({r['team'] for r in rows if r.get('configured')}, teams)

    # ---- Google: two Teams, two MCCs, nothing crosses ----
    def test_two_teams_two_mccs_previews_stay_per_team(self):
        accounts = {'gteam-aaaaaaaaaaa1': '1111111111', 'gteam-bbbbbbbbbbb2': '2222222222'}
        calls = []

        def reader(op, body):
            calls.append((op, body.get('source')))
            if op == 'challenge':
                return {'nonce': 'n' * 20, 'revision': '', 'public_key': 'AAAA'}
            if op == 'status':
                return {'configured': True, 'previous': None}
            mcc = '9000000001' if body['source'].startswith('gteam-a') else '9000000002'
            return {'configured': True, 'revision': ('c' if mcc.endswith('1') else 'd') * 64, 'mcc': mcc, 'identity': 'crm-reader@mre.iam.gserviceaccount.com',
                    'accounts': [{'customer_id': mcc, 'name': 'MCC', 'currency': 'PHP', 'timezone': 'Asia/Manila', 'manager': True, 'status': 'ENABLED'},
                                 {'customer_id': accounts[body['source']], 'name': 'Ads ' + mcc[-1], 'currency': 'PHP', 'timezone': 'Asia/Manila', 'manager': False, 'status': 'ENABLED'}]}

        def data(source, op, **q):
            calls.append((op, source))
            return {'revision': 'c' * 64, 'account': {'currency': 'PHP'}, 'data': [
                {'campaign_id': '7', 'name': f'{source}-VIT', 'status': 'ENABLED', 'date': q['from'], 'cost_micros': '5000000' if source.endswith('1') else '9000000'}]}

        envelope = {'nonce': 'n' * 20, 'key': 'k' * 40, 'iv': 'i' * 16, 'ciphertext': 'c' * 80}
        with patch('crm_domain.google_ads.configure', side_effect=reader), patch('crm_domain.google_ads.read', side_effect=data), \
                patch('crm_domain.google_ads.secrets.token_hex', side_effect=['aaaaaaaaaaa1', 'bbbbbbbbbbb2']):
            for role, team in [('leader_a', A), ('leader_b', B)]:
                self.as_(role)
                src = self.client.post('/api/v1/crm/google/configuration/', {'team': team, 'action': 'challenge'}, format='json').data['source']
                r = self.client.post('/api/v1/crm/google/configuration/', {'team': team, 'action': 'rotate', 'envelope': envelope, 'source': src}, format='json')
                self.assertEqual(r.status_code, 200, r.data)
            ga, gb = GoogleAdsConnection.objects.get(team_uuid=A), GoogleAdsConnection.objects.get(team_uuid=B)
            self.assertNotEqual(ga.source_id, gb.source_id)
            self.assertEqual((ga.mcc_id, gb.mcc_id), ('9000000001', '9000000002'))
            day = (timezone.localdate() - timezone.timedelta(days=1)).isoformat()
            self.as_('leader_a')
            self.assertEqual(self.client.post('/api/v1/crm/google/preview/', {'team': A, 'account': '2222222222', 'from': day, 'to': day}, format='json').status_code, 403)
            self.assertEqual(self.client.post('/api/v1/crm/google/preview/', {'team': B, 'account': '2222222222', 'from': day, 'to': day}, format='json').status_code, 403)
            ra = self.client.post('/api/v1/crm/google/preview/', {'team': A, 'account': '1111111111', 'from': day, 'to': day}, format='json').data
            self.as_('leader_b')
            rb = self.client.post('/api/v1/crm/google/preview/', {'team': B, 'account': '2222222222', 'from': day, 'to': day}, format='json').data
            self.assertEqual((ra['total'], rb['total']), ('5.00', '9.00'))
            self.assertEqual(GoogleAdsCampaignDay.objects.filter(account__connection=ga).count(), 1)
            self.assertEqual(GoogleAdsCampaignDay.objects.filter(account__connection=gb).count(), 1)
            # The reader was only ever asked about the right Team's source.
            self.assertTrue(all(src in accounts for _, src in calls if src))
            self.as_('ceo')
            self.assertEqual({r['team'] for r in self.client.get('/api/v1/crm/google/sources/').data['teams']}, {A, B})
            self.as_('leader_a')
            self.assertEqual([r['team'] for r in self.client.get('/api/v1/crm/google/sources/').data['teams']], [A])
            self.as_('ads_a1')
            seen = self.client.get('/api/v1/crm/google/preview/', {'team': A, 'account': '1111111111', 'from': day, 'to': day}).data
            self.assertEqual(seen['total'], '5.00')
            self.assertEqual(self.client.get('/api/v1/crm/google/preview/', {'team': B, 'account': '2222222222', 'from': day, 'to': day}).status_code, 403)
        # Google preview never changes the Facebook-based CPQC of either Team.
        self.as_('ceo')
        self.assertEqual(Decimal(self.person(self.report(A).data, A1)[0]['ad_cost']), (10 + 3) * RATE)
        self.assertEqual(Decimal(self.person(self.report(B).data, B1)[0]['ad_cost']), (20 + 4) * RATE)
