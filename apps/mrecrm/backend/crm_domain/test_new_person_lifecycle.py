"""User 26/11/2026: "giả định trường hợp có nhân sự mới luôn" — every Team, GG and FB, through the web report.

Life of a new Ads person, as it really happens:
1. they start a campaign before anyone knows them -> the report shows "Nhân sự mới · CODE" with the picker;
2. HR creates their ERP profile (code MRE…, an Ads title, maybe a join day after the first campaign day);
3. the Leader picks them on the row (or the campaign already starts with their MRE code) -> their own row.
At every step the Team total never changes and no money disappears from the visible rows.
"""
from datetime import datetime
from decimal import Decimal
from uuid import uuid4

from . import google_sync
from . import test_team_onboarding_simulation as sim
from . import test_multi_team_simulation as multi  # module import: its tests are not collected again here

VN, TEAMS, BY_CODE, PEOPLE = sim.VN, sim.TEAMS, sim.BY_CODE, sim.PEOPLE
GG_ACCOUNT = {'TREND_ADS': '5551000001', 'THAILAND': '6661000001', 'MALAYSIA': '7771000001'}
FB_ACCOUNT = {'TREND_ADS': 'act_501', 'THAILAND': 'act_601', 'MALAYSIA': 'act_701'}
FB_RATE = {'TREND_ADS': Decimal(26250), 'THAILAND': Decimal(720), 'MALAYSIA': Decimal(5600)}
GG_RATE = {'TREND_ADS': Decimal(26638), 'THAILAND': Decimal(26000), 'MALAYSIA': Decimal(25500)}


class NewPersonLifecycleTests(multi.MultiTeamTests):
    def hire(self, team, code, title, joined_on=None, rank='staff'):
        """HR creates the ERP profile: from now on it is in the Leader's context (no CRM step)."""
        p = {**sim.person(team, code, title, rank), 'name': 'Người mới ' + code}
        if joined_on:
            p['joined_on'] = joined_on
        PEOPLE.append(p); BY_CODE[code] = p
        self.addCleanup(lambda: (PEOPLE.remove(p), BY_CODE.pop(code, None)))
        return p

    def rows(self, team, unit):
        data = self.report(team, unit)
        return {r['name']: r for r in data['groups']['employee_uuid']}, data

    def total(self, data):
        return Decimal(str(data['metrics']['ad_cost'] or 0))

    def visible(self, data):
        return sum((Decimal(r['ad_cost']) for r in data['groups']['employee_uuid'] if r.get('ad_cost') is not None), Decimal(0))

    def picker_people(self, team):
        self.ctx = sim.leader_ctx(team)
        r = self.client.get('/api/v1/crm/google/ads-codes/', {'team': TEAMS[team]})
        self.assertEqual(r.status_code, 200, r.content)
        return {p['uuid'] for p in r.data['people'] if not p['former']}

    def pick(self, team, code, person):
        self.ctx = sim.leader_ctx(team)
        return self.client.post('/api/v1/crm/google/ads-codes/', {'team': TEAMS[team], 'code': code, 'employee': person['uuid']}, format='json')

    def spend_gg(self, team, name, usd, read=True):
        self.sim.cost[(GG_ACCOUNT[team], '2026-11-19', name)] = usd * 1_000_000
        if read:
            google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))

    def spend_fb(self, team, rows):
        self.read_fb(TEAMS[team], FB_ACCOUNT[team], rows)

    def assert_full(self, data, expected, label):
        self.assertEqual(self.total(data), expected, (label, 'Team total'))
        self.assertEqual(self.visible(data), expected, (label, 'every đồng is on a visible row'))

    # --- the normal path, every Team, both units -------------------------------------------------------------
    def test_gg_new_person_every_team_row_then_hr_then_pick(self):
        self.setup_three_teams()
        for team in TEAMS:
            self.spend_gg(team, f'NEW{team[:2]} - VIT - BAG', 4, read=False)
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        for team in TEAMS:
            code = 'NEW' + team[:2]
            expected = 4 * GG_RATE[team]
            people, data = self.rows(team, 'GG')
            self.assertEqual(Decimal(people[f'Nhân sự mới · {code}']['ad_cost']), expected, team)
            self.assert_full(data, expected, (team, 'before HR'))
            hired = self.hire(team, 'MRE5' + str(len(PEOPLE)).zfill(2), 'Ads Google')
            self.assertIn(hired['uuid'], self.picker_people(team), (team, 'the new profile is in the picker at once'))
            people, data = self.rows(team, 'GG')
            self.assertIn(f'Nhân sự mới · {code}', people, (team, 'still new until the Leader picks'))
            self.assertEqual(self.pick(team, code, hired).status_code, 201)
            people, data = self.rows(team, 'GG')
            self.assertNotIn(f'Nhân sự mới · {code}', people)
            self.assertEqual(Decimal(people[hired['name']]['ad_cost']), expected, team)
            self.assert_full(data, expected, (team, 'after pick'))

    def test_fb_new_person_every_team_row_then_hr_then_pick(self):
        self.setup_three_teams()
        for team in TEAMS:
            code = 'FBN' + team[:2]
            self.spend_fb(team, [('9', f'{code}-VIT-LAMP', '10', code)])
            expected = 10 * FB_RATE[team]
            people, data = self.rows(team, 'FB')
            self.assertEqual(Decimal(people[f'Nhân sự mới · {code}']['ad_cost']), expected, team)
            self.assert_full(data, expected, (team, 'before HR'))
            hired = self.hire(team, 'MRE6' + str(len(PEOPLE)).zfill(2), 'Ads Facebook')
            self.assertIn(hired['uuid'], self.picker_people(team))
            self.assertEqual(self.pick(team, code, hired).status_code, 201)
            people, data = self.rows(team, 'FB')
            self.assertNotIn(f'Nhân sự mới · {code}', people)
            self.assertEqual(Decimal(people[hired['name']]['ad_cost']), expected, team)
            self.assert_full(data, expected, (team, 'after pick'))

    # --- campaign already named with the MRE code HR gives later: no pick needed -----------------------------
    def test_gg_campaign_named_with_the_future_erp_code_needs_no_pick(self):
        self.setup_three_teams()
        self.spend_gg('MALAYSIA', 'MRE777 - VIT - LAMP', 2)
        people, _ = self.rows('MALAYSIA', 'GG')
        self.assertIn('Nhân sự mới · MRE777', people)
        hired = self.hire('MALAYSIA', 'MRE777', 'Ads Google')
        people, data = self.rows('MALAYSIA', 'GG')
        self.assertEqual(Decimal(people[hired['name']]['ad_cost']), 2 * GG_RATE['MALAYSIA'])
        self.assert_full(data, 2 * GG_RATE['MALAYSIA'], 'GG MRE code')

    def test_fb_campaign_read_before_the_profile_existed_follows_the_erp_code(self):
        """The Facebook read stored the row with no person (profile not created yet); HR creates MRE778 later."""
        self.setup_three_teams()
        self.spend_fb('MALAYSIA', [('9', 'MRE778 - VIT - LAMP', '3', 'MRE778')])
        people, _ = self.rows('MALAYSIA', 'FB')
        self.assertIn('Nhân sự mới · MRE778', people)
        hired = self.hire('MALAYSIA', 'MRE778', 'Ads Facebook')
        people, data = self.rows('MALAYSIA', 'FB')
        self.assertEqual(Decimal(people.get(hired['name'], {}).get('ad_cost') or 0), 3 * FB_RATE['MALAYSIA'])
        self.assert_full(data, 3 * FB_RATE['MALAYSIA'], 'FB MRE code')

    # --- HR mistakes that must not lose money ---------------------------------------------------------------
    def test_join_day_after_the_first_campaign_day_keeps_the_cost(self):
        self.setup_three_teams()
        self.spend_gg('TREND_ADS', 'LATEGG - VIT - BAG', 1)
        self.spend_fb('TREND_ADS', [('9', 'LATEFB-VIT-SOCK', '1', 'LATEFB')])
        gg = self.hire('TREND_ADS', 'MRE801', 'Ads Google', joined_on='2026-11-25')
        fb = self.hire('TREND_ADS', 'MRE802', 'Ads Facebook', joined_on='2026-11-25')
        self.assertEqual(self.pick('TREND_ADS', 'LATEGG', gg).status_code, 201)
        self.assertEqual(self.pick('TREND_ADS', 'LATEFB', fb).status_code, 201)
        self.assert_full(self.report('TREND_ADS', 'GG'), GG_RATE['TREND_ADS'], 'GG late join')
        self.assert_full(self.report('TREND_ADS', 'FB'), FB_RATE['TREND_ADS'], 'FB late join')

    def test_profile_without_an_ads_title_cannot_swallow_the_cost(self):
        """HR forgot the Ads title: the picker must not offer a person whose row the report hides."""
        self.setup_three_teams()
        self.spend_fb('THAILAND', [('9', 'NOTITLE-VIT-FAN', '5', 'NOTITLE')])
        clerk = self.hire('THAILAND', 'MRE803', 'Nhân viên')
        r = self.pick('THAILAND', 'NOTITLE', clerk)
        if r.status_code == 201:
            self.assert_full(self.report('THAILAND', 'FB'), 5 * FB_RATE['THAILAND'], 'mapped to a non-Ads profile')
        else:
            self.assertEqual(r.status_code, 400)
            people, data = self.rows('THAILAND', 'FB')
            self.assertIn('Nhân sự mới · NOTITLE', people)  # stays visible until HR fixes the title
            self.assertNotIn(clerk['uuid'], self.picker_people_for_codes('THAILAND'))

    def picker_people_for_codes(self, team):
        self.ctx = sim.leader_ctx(team)
        r = self.client.get('/api/v1/crm/google/ads-codes/', {'team': TEAMS[team]})
        return {p['uuid'] for p in r.data['people'] if not p['former'] and p.get('pickable', True)}

    def test_leader_cannot_pick_a_person_of_another_team(self):
        self.setup_three_teams()
        self.spend_gg('TREND_ADS', 'XTEAM - VIT - BAG', 1)
        other = self.hire('THAILAND', 'MRE804', 'Ads Google')
        self.assertEqual(self.pick('TREND_ADS', 'XTEAM', other).status_code, 400)
        self.assertNotIn(other['uuid'], self.picker_people('TREND_ADS'))

    def test_fb_late_joiner_recognised_by_the_erp_code_at_read_time(self):
        """HR created MRE807 (join day 25/11) before the read, so the Facebook read itself named the person."""
        self.setup_three_teams()
        hired = self.hire('MALAYSIA', 'MRE807', 'Ads Facebook', joined_on='2026-11-25')
        self.spend_fb('MALAYSIA', [('9', 'MRE807 - VIT - LAMP', '2', 'MRE807')])
        self.assert_full(self.report('MALAYSIA', 'FB'), 2 * FB_RATE['MALAYSIA'], 'FB late joiner by ERP code')

    # --- same nickname in two Teams --------------------------------------------------------------------------
    # Closed 26/11/2026 (user: "Đồng ý, làm đi"): each Team has its own Ads code table.
    def test_same_nickname_in_two_teams(self):
        """Two different new people, both called GIANG on their campaigns, in Trend and in Malaysia."""
        self.setup_three_teams()
        self.spend_gg('TREND_ADS', 'GIANG - VIT - BAG', 1, read=False)
        self.spend_gg('MALAYSIA', 'GIANG - VIT - LAMP', 1)
        trend = self.hire('TREND_ADS', 'MRE805', 'Ads Google')
        malay = self.hire('MALAYSIA', 'MRE806', 'Ads Google')
        self.assertEqual(self.pick('MALAYSIA', 'GIANG', malay).status_code, 201)
        second = self.pick('TREND_ADS', 'GIANG', trend)
        data = self.report('TREND_ADS', 'GG')
        self.assert_full(data, GG_RATE['TREND_ADS'], ('Trend keeps its GIANG money', second.status_code))
        self.assertEqual(second.status_code, 201, 'Trend Leader can map its own GIANG')
