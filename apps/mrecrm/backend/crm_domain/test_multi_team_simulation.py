"""25/11/2026 simulation (tests only): Trend, Thái Lan and Malaysia each plug Google AND Facebook at the same time.

Question from the user: do numbers of two Teams, or of the GG and FB units of one Team, mix or conflict, and is an
Ads person still recognised? Each test states what happens today.
"""
from datetime import datetime
from decimal import Decimal
from unittest.mock import patch

from . import google_sync
from .models import SalesExchangeRate
from . import test_team_onboarding_simulation as sim

VN = sim.VN
TEAMS, BY_CODE = sim.TEAMS, sim.BY_CODE


class MultiTeamTests(sim.GoogleOnboardingTests):
    plug_bm = sim.FacebookOnboardingTests.plug_bm
    read_fb = sim.FacebookOnboardingTests.read
    ceo_rule = sim.FacebookOnboardingTests.ceo_rule

    def report(self, team_code, unit):
        self.ctx = sim.leader_ctx(team_code)
        with patch('crm_domain.cpqc.report_sheet', return_value={'groups': {'employee_uuid': [], 'employee_date': []}}):
            r = self.client.get('/api/v1/crm/reports/', {'report_source': 'facebook_sheet', 'team': TEAMS[team_code], 'unit': unit,
                                                         'from': '2026-11-19', 'to': '2026-11-19'})
        self.assertEqual(r.status_code, 200, r.content)
        return r.data

    def as_leader(self, team, alias, erp):
        self.ctx = sim.leader_ctx(team)
        self.code(team, alias, erp)

    def person_cost(self, data, code):
        rows = [p for p in data['groups']['employee_uuid'] if p['employee_uuid'] == BY_CODE[code]['uuid']]
        return Decimal(rows[0]['ad_cost']) if rows and rows[0].get('ad_cost') is not None else None

    def setup_three_teams(self):
        """Each Team: its own MCC + Ads codes + GG box, and its own Facebook BM + CEO rule."""
        lists = {'5550000001': [('5551000001', 'TREND GG', 'USD', 'Asia/Manila', 'ENABLED')],
                 '6660000001': [('6661000001', 'TH GG', 'USD', 'Asia/Bangkok', 'ENABLED')],
                 '7770000001': [('7771000001', 'MY GG', 'USD', 'Asia/Kuala_Lumpur', 'ENABLED')]}
        for code, mcc in [('TREND_ADS', '5550000001'), ('THAILAND', '6660000001'), ('MALAYSIA', '7770000001')]:
            self.connect(code, {mcc: lists[mcc]})
        self.sim.lists = lists
        for team, alias, erp in [('TREND_ADS', 'TULT', 'MRE009'), ('THAILAND', 'THGG', 'MRE300'), ('MALAYSIA', 'MYGG', 'MRE400')]:
            self.as_leader(team, alias, erp)
        for code, rate in [('TREND_ADS', 26638), ('THAILAND', 26000), ('MALAYSIA', 25500)]:
            SalesExchangeRate.objects.create(team_uuid=TEAMS[code], unit='GG', month='2026-11', usd_rate=rate)
        self.plug_bm('TREND_ADS', [('act_501', 'USD', 'Asia/Manila')])
        self.plug_bm('THAILAND', [('act_601', 'THB', 'Asia/Bangkok')])
        self.plug_bm('MALAYSIA', [('act_701', 'MYR', 'Asia/Kuala_Lumpur')])
        self.ceo_rule('TREND_ADS', [('act_501', 'USD', '26250')])
        self.ceo_rule('THAILAND', [('act_601', 'THB', '720')])
        self.ceo_rule('MALAYSIA', [('act_701', 'MYR', '5600')])

    def test_three_teams_gg_and_fb_stay_apart(self):
        self.setup_three_teams()
        self.sim.cost = {('5551000001', '2026-11-19', 'TULT - VIT - BRUSH'): 10_000_000,     # 10 USD Trend GG
                         ('6661000001', '2026-11-19', 'THGG - VIT - PILLOW'): 2_000_000,     # 2 USD Thái GG
                         ('7771000001', '2026-11-19', 'MYGG - VIT - LAMP'): 3_000_000}       # 3 USD Malay GG
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        self.read_fb(TEAMS['TREND_ADS'], 'act_501', [('1', 'MRE050 - VIT - SOCK', '4', 'MRE050')])
        self.read_fb(TEAMS['THAILAND'], 'act_601', [('2', 'MRE301 - VIT - FAN', '100', 'MRE301')])
        self.read_fb(TEAMS['MALAYSIA'], 'act_701', [('3', 'MRE401 - VIT - LAMP', '10', 'MRE401')])
        expected = {('TREND_ADS', 'GG', 'MRE009'): Decimal(10 * 26638), ('THAILAND', 'GG', 'MRE300'): Decimal(2 * 26000),
                    ('MALAYSIA', 'GG', 'MRE400'): Decimal(3 * 25500), ('TREND_ADS', 'FB', 'MRE050'): Decimal(4 * 26250),
                    ('THAILAND', 'FB', 'MRE301'): Decimal(100 * 720), ('MALAYSIA', 'FB', 'MRE401'): Decimal(10 * 5600)}
        for (team, unit, code), amount in expected.items():
            data = self.report(team, unit)
            self.assertEqual(self.person_cost(data, code), amount, (team, unit, code))
            self.assertEqual(Decimal(data['metrics']['ad_cost']), amount, (team, unit, 'unit total has nothing of the others'))

    def test_gg_and_fb_box_of_one_team_do_not_mix(self):
        self.setup_three_teams()
        SalesExchangeRate.objects.create(team_uuid=TEAMS['TREND_ADS'], unit='FB', month='2026-11', rate=400, usd_rate=99999)
        self.sim.cost = {('5551000001', '2026-11-19', 'TULT - VIT - BRUSH'): 10_000_000}
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        self.assertEqual(self.person_cost(self.report('TREND_ADS', 'GG'), 'MRE009'), Decimal(10 * 26638))

    def test_campaign_named_with_another_teams_ads_code_stays_in_its_own_team(self):
        """26/11/2026 (each Team its own code table): a Trend account running "THGG - …" (THGG is a Thái Ads code)
        is Trend money: a Trend "Nhân sự mới · THGG" row, never Thái's."""
        self.setup_three_teams()
        self.sim.cost = {('5551000001', '2026-11-19', 'THGG - VIT - PILLOW'): 5_000_000}
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        trend, thai = self.report('TREND_ADS', 'GG'), self.report('THAILAND', 'GG')
        self.assertEqual(Decimal(trend['metrics']['ad_cost']), Decimal(5 * 26638))
        self.assertIn('Nhân sự mới · THGG', {p['name'] for p in trend['groups']['employee_uuid']})
        self.assertIsNone(self.person_cost(thai, 'MRE300'))

    def test_unknown_code_goes_to_unassigned_of_its_own_team_only(self):
        self.setup_three_teams()
        self.sim.cost = {('5551000001', '2026-11-19', 'NEWBIE - VIT - BAG'): 1_000_000}
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        costs, _ = self.gg_cost('TREND_ADS')
        self.assertEqual(Decimal(costs[('__unassigned__', '2026-11-19')]['ad_cost']), Decimal(26638))
        costs, _ = self.gg_cost('THAILAND')
        self.assertIn(costs[('__unassigned__', '2026-11-19')]['ad_cost'], (None, '0'))

    def test_fb_titled_person_running_a_google_campaign(self):
        """Who sees the money when an Ads Facebook person's code starts a Google campaign."""
        self.setup_three_teams()
        self.as_leader('TREND_ADS', 'MRE050X', 'MRE050')
        self.sim.cost = {('5551000001', '2026-11-19', 'MRE050X - VIT - SOCK'): 2_000_000}
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        gg = self.report('TREND_ADS', 'GG')
        self.assertEqual(self.person_cost(gg, 'MRE050'), Decimal(2 * 26638))  # kept in GG under that person
        self.assertIsNone(self.person_cost(self.report('TREND_ADS', 'FB'), 'MRE050'))  # never counted twice in FB


class FacebookNewCodeTests(sim.FacebookOnboardingTests):
    """User 26/11/2026: like Google, a Facebook campaign whose code no person carries yet (Malaysia GIANG / DAT) shows
    as "Nhân sự mới · CODE" on the web report, and mapping the code in the Team's Ads code table moves its cost
    to that person. Totals never change."""
    def rows(self, team_code):
        data = self.report(team_code)
        return {p['name']: p for p in data['groups']['employee_uuid']}, data

    def test_unknown_facebook_code_is_a_new_person_row_then_follows_the_code_table(self):
        from .models import AdsCodeAlias
        team = self.plug_bm('MALAYSIA', [('act_701', 'USD', 'Asia/Kuala_Lumpur')])
        self.ceo_rule('MALAYSIA', [('act_701', 'USD', '26250')])
        self.read(team, 'act_701', [('1', 'GIANG-VIT-LAMP-22/11', '10', 'GIANG'), ('2', 'MRE401 - VIT - FAN', '2', 'MRE401')])
        people, data = self.rows('MALAYSIA')
        self.assertEqual((people['Nhân sự mới · GIANG']['new_code'], people['Nhân sự mới · GIANG']['new_since']), ('GIANG', '2026-11-19'))
        self.assertEqual(Decimal(people['Nhân sự mới · GIANG']['ad_cost']), Decimal(10 * 26250))
        total = Decimal(str(data['metrics']['ad_cost']))
        self.assertEqual(total, Decimal(12 * 26250))
        AdsCodeAlias.objects.create(team_uuid=team, code='GIANG', employee_uuid=BY_CODE['MRE400']['uuid'], created_by=BY_CODE['MRE400']['uuid'])
        people, data = self.rows('MALAYSIA')
        self.assertNotIn('Nhân sự mới · GIANG', people)
        mapped = next(p for p in data['groups']['employee_uuid'] if p['employee_uuid'] == BY_CODE['MRE400']['uuid'])
        self.assertEqual(Decimal(mapped['ad_cost']), Decimal(10 * 26250))
        self.assertEqual(Decimal(str(data['metrics']['ad_cost'])), total)
