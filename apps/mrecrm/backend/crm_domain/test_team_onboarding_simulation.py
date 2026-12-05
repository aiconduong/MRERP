"""Simulation (user 21/11/2026): Leaders of Trend, Thái Lan and Malaysia plug their BM / MCC / Webcake into
"Cấu hình kết nối" exactly as on screen, then open the cost report. No new feature is tested here; each test
states what a Leader must see. Tests marked `expectedFailure` are KNOWN GAPS found by this simulation
(they fail today on purpose and are listed in the report to the user):

- GAP-1 (closed by ADR-0108, see test_brand_new_team_end_to_end): THB/MYR orders become revenue once the month's
  rate box of that currency is set.
- GAP-2 (closed by ADR-0108): a THB/MYR Google account is counted at the month's rate box of that currency.
- GAP-3 Webcake orders ignore the Ads code table (TULT -> MRE009): GG revenue stays unassigned.
"""
from datetime import date, datetime
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import google_cost, google_sync
from .models import (AdsCodeAlias, CampaignAccount, CampaignConnection, CampaignCoverage, CampaignDay, CampaignReset,
                     GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsMcc, SalesExchangeRate,
                     WebcakeReportOrder, WebcakeWebhookInbox)
from .test_google_ads import ENVELOPE
from . import test_webcake_webhook as webhook_helpers  # module import: its tests are not collected again here

VN = ZoneInfo('Asia/Ho_Chi_Minh')
TEAMS = {code: str(uuid4()) for code in ('TREND_ADS', 'THAILAND', 'MALAYSIA')}
MARKET = {'TREND_ADS': 'PH', 'THAILAND': 'TH', 'MALAYSIA': 'MY'}


def person(team, code, title, rank='staff'):
    return {'uuid': str(uuid4()), 'code': code, 'name': code, 'job_title': title, 'rank': rank, 'market': MARKET[team],
            'team_uuid': TEAMS[team], 'webcake_eligible': True}


PEOPLE = [person('TREND_ADS', 'MRE009', 'Ads Google'), person('TREND_ADS', 'MRE071', 'Ads Google'),
          person('TREND_ADS', 'MRE050', 'Ads Facebook'), person('THAILAND', 'MRE300', 'Ads Google'),
          person('THAILAND', 'MRE301', 'Ads Facebook'), person('MALAYSIA', 'MRE400', 'Ads Google'),
          person('MALAYSIA', 'MRE401', 'Ads Facebook')]
BY_CODE = {p['code']: p for p in PEOPLE}


def leader_ctx(team_code, role='leader'):
    teams = [{'uuid': TEAMS[c], 'code': c, 'name': c, 'units': ['FB', 'GG'], 'market': MARKET[c]}
             for c in (TEAMS if role == 'ceo' else [team_code])]
    ids = {t['uuid'] for t in teams}
    staff = [p for p in PEOPLE if p['team_uuid'] in ids]
    return {'employee_uuid': str(uuid4()), 'display_name': role, 'role': role, 'team_uuid': TEAMS[team_code],
            'company_scope': role == 'ceo', 'team_read_access': True, 'mkt_sales_gross': False, 'scope_version': 2,
            'can_read_contacts': True, 'can_open_connections': True, 'teams': teams, 'write_teams': teams,
            'webcake_teams': teams, 'employees': staff, 'performance_employees': staff, 'former_employees': [],
            'unit_scope': {}}


class GoogleSim:
    """Fake Google reader: each MCC lists accounts (any currency); costs come from `cost`."""
    def __init__(self):
        self.lists, self.cost, self.calls = {}, {}, []

    def configure(self, operation, body):
        if operation == 'challenge':
            return {'nonce': 'n' * 20, 'revision': '', 'public_key': 'AAAA', 'expires_in': 300}
        if operation == 'status':
            return {'configured': True, 'previous': None}
        first = next(iter(self.lists))
        return {'configured': True, 'revision': 'a' * 64, 'mcc': first, 'identity': 'crm-reader@x.iam.gserviceaccount.com',
                'accounts': self.rows(first)}

    def rows(self, mcc):
        return [{'customer_id': cid, 'name': name, 'currency': cur, 'timezone': tz, 'manager': False, 'status': status}
                for cid, name, cur, tz, status in self.lists[mcc]]

    def read(self, source, operation, **q):
        mcc = q.get('mcc') or next(iter(self.lists))
        self.calls.append((operation, mcc, q.get('account')))
        if mcc not in self.lists:
            from .google_ads import ReaderError
            raise ReaderError('permission')
        if operation == 'status':
            return {'revision': 'a' * 64, 'configured': True, 'mcc': mcc}
        if operation == 'accounts':
            return {'revision': 'a' * 64, 'data': self.rows(mcc)}
        account = next(a for m in self.lists.values() for a in m if a[0] == q['account'])
        rows = [{'campaign_id': str(i), 'name': name, 'status': 'ENABLED', 'date': d, 'cost_micros': str(micros)}
                for i, ((acc, d, name), micros) in enumerate(self.cost.items()) if acc == q['account'] and q['from'] <= d <= q['to']]
        return {'revision': 'a' * 64, 'account': {'currency': account[2]}, 'data': rows, 'operations': 1}


def erp_code(team, code, employee):
    """What the ERP sync does when a profile gets the Ads code (keeps the Team's other ERP codes)."""
    from .erp_ads_codes import ERP_SOURCE, apply
    keep = {(str(r.team_uuid), r.code): str(r.employee_uuid)
            for r in AdsCodeAlias.objects.filter(team_uuid=team, created_by=ERP_SOURCE)}
    keep[(str(team), str(code).upper())] = str(employee)
    return apply({str(team)}, keep)


class GoogleOnboardingTests(TestCase):
    """A Leader saves the company JSON key + MCC, adds more MCCs, maps Ads codes, and reads the GG unit."""
    cfg = '/api/v1/crm/google/configuration/'

    def setUp(self):
        self.sim = GoogleSim()
        self.ctx = leader_ctx('TREND_ADS')
        for target, fn in [('crm_domain.identity.fetch_context', lambda r, **k: self.ctx),
                           ('crm_domain.google_ads.configure', self.sim.configure), ('crm_domain.google_ads.read', self.sim.read)]:
            patch(target, side_effect=fn).start()
        self.addCleanup(patch.stopall)
        self.client = APIClient()

    def connect(self, team_code, lists):
        self.ctx = leader_ctx(team_code)
        self.sim.lists = lists
        team = TEAMS[team_code]
        ch = self.client.post(self.cfg, {'team': team, 'action': 'challenge'}, format='json')
        self.assertEqual(ch.status_code, 200, ch.content)
        r = self.client.post(self.cfg, {'team': team, 'action': 'rotate', 'envelope': ENVELOPE, 'source': ch.data['source']}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        for mcc in list(lists)[1:]:
            add = self.client.post('/api/v1/crm/google/mccs/', {'team': team, 'mcc': mcc, 'name': 'MCC ' + mcc[-4:]}, format='json')
            self.assertEqual(add.status_code, 201, add.content)
        return team

    def gg_cost(self, team_code, day='2026-11-19'):
        team = TEAMS[team_code]
        ctx = leader_ctx(team_code)
        refs = [p for p in PEOPLE if p['team_uuid'] == team]
        costs, issues, _, _ = google_cost.converted(ctx, team, date.fromisoformat(day), date.fromisoformat(day), refs, include_unassigned=True)
        return costs, issues

    def code(self, team_code, code, erp):
        """ADR-0128: HR/Leader fills the Ads code on the ERP profile; the ERP sync writes the Team's code table."""
        erp_code(TEAMS[team_code], code, BY_CODE[erp]['uuid'])

    def test_trend_gg_two_mccs_usd_codes_closed_account_and_backfill(self):
        team = self.connect('TREND_ADS', {
            '5859212691': [('1110000001', 'MRE COM - TULT C9', 'USD', 'Asia/Manila', 'ENABLED')],
            '6941502692': [('1110000002', 'MRE COM - LINHTHU - B2', 'USD', 'Asia/Manila', 'ENABLED'),
                           ('1110000003', 'MRE COM - OLD', 'USD', 'Asia/Manila', 'CANCELED')]})
        self.assertEqual(GoogleAdsMcc.objects.filter(connection__team_uuid=team).count(), 2)
        self.code('TREND_ADS', 'TULT', 'MRE009'); self.code('TREND_ADS', 'THUONGPH', 'MRE071')
        self.sim.cost = {('1110000001', '2026-11-03', 'TULT - VIT - BRUSH'): 10_000_000,
                         ('1110000002', '2026-11-19', 'THUONGPH - VIT - BAG'): 4_000_000,
                         ('1110000002', '2026-11-19', 'NEWBIE - VIT - BAG'): 1_000_000}
        SalesExchangeRate.objects.create(team_uuid=team, unit='GG', month='2026-11', usd_rate=26638)
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        self.assertNotIn('1110000003', {a for _, _, a in self.sim.calls})  # closed account never read
        self.assertIn(('costs', '5859212691', '1110000001'), self.sim.calls)
        self.assertTrue(GoogleAdsCampaignDay.objects.filter(date='2026-11-03').exists())  # first read starts on day 1
        costs, issues = self.gg_cost('TREND_ADS', '2026-11-03')
        self.assertEqual(Decimal(costs[(BY_CODE['MRE009']['uuid'], '2026-11-03')]['ad_cost']), Decimal('266380'))
        costs, issues = self.gg_cost('TREND_ADS')
        self.assertEqual(Decimal(costs[(BY_CODE['MRE071']['uuid'], '2026-11-19')]['ad_cost']), Decimal('106552'))
        self.assertEqual(Decimal(costs[('__unassigned__', '2026-11-19')]['ad_cost']), Decimal('26638'))  # NEWBIE: unrecognised
        self.assertFalse(issues)

    def test_one_mcc_cannot_be_plugged_into_two_teams(self):
        self.connect('TREND_ADS', {'1234567890': [('2220000001', 'A', 'USD', 'Asia/Manila', 'ENABLED')]})
        self.ctx = leader_ctx('THAILAND')
        ch = self.client.post(self.cfg, {'team': TEAMS['THAILAND'], 'action': 'challenge'}, format='json')
        self.client.post(self.cfg, {'team': TEAMS['THAILAND'], 'action': 'rotate', 'envelope': ENVELOPE, 'source': ch.data['source']}, format='json')
        r = self.client.post('/api/v1/crm/google/mccs/', {'team': TEAMS['THAILAND'], 'mcc': '1234567890'}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_leader_of_one_team_cannot_configure_another(self):
        self.ctx = leader_ctx('THAILAND')
        r = self.client.post('/api/v1/crm/google/ads-codes/', {'team': TEAMS['TREND_ADS'], 'code': 'TULT', 'employee': BY_CODE['MRE009']['uuid']}, format='json')
        self.assertIn(r.status_code, {403, 400})
        self.assertFalse(AdsCodeAlias.objects.exists())

    def test_thailand_gg_usd_account_is_counted(self):
        team = self.connect('THAILAND', {'3330000000': [('3330000001', 'TH - GG 1', 'USD', 'Asia/Bangkok', 'ENABLED')]})
        self.code('THAILAND', 'THGG', 'MRE300')
        self.sim.cost = {('3330000001', '2026-11-19', 'THGG - VIT - PILLOW'): 2_000_000}
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        costs, issues = self.gg_cost('THAILAND')
        self.assertEqual(Decimal(costs[(BY_CODE['MRE300']['uuid'], '2026-11-19')]['ad_cost']), Decimal('52500'))  # default 26 250
        self.assertFalse(issues)

    def test_GAP2_thailand_gg_account_billed_in_thb_is_counted(self):
        self.connect('THAILAND', {'3330000000': [('3330000002', 'TH - GG THB', 'THB', 'Asia/Bangkok', 'ENABLED')]})
        self.code('THAILAND', 'THGG', 'MRE300')
        self.sim.cost = {('3330000002', '2026-11-19', 'THGG - VIT - PILLOW'): 700_000_000}  # 700 THB
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        costs, issues = self.gg_cost('THAILAND')  # no THB box yet: not guessed, the report says why
        self.assertTrue(any('chưa có tỷ giá' in i for i in issues))
        SalesExchangeRate.objects.create(team_uuid=TEAMS['THAILAND'], unit='GG', month='2026-11', rate=398, rates={'THB': '720'})
        costs, issues = self.gg_cost('THAILAND')
        self.assertEqual(Decimal(costs[(BY_CODE['MRE300']['uuid'], '2026-11-19')]['ad_cost']), Decimal(700 * 720))
        self.assertFalse(issues)

    def test_GAP2_malaysia_gg_account_billed_in_myr_is_counted(self):
        self.connect('MALAYSIA', {'4440000000': [('4440000001', 'MY - GG MYR', 'MYR', 'Asia/Kuala_Lumpur', 'ENABLED')]})
        self.code('MALAYSIA', 'MYGG', 'MRE400')
        self.sim.cost = {('4440000001', '2026-11-19', 'MYGG - VIT - LAMP'): 50_000_000}
        google_sync.tick(datetime(2026, 11, 19, 9, 5, tzinfo=VN))
        SalesExchangeRate.objects.create(team_uuid=TEAMS['MALAYSIA'], unit='', month='2026-11', rate=398, rates={'MYR': '5800'})
        costs, issues = self.gg_cost('MALAYSIA')  # the GG unit has no box of its own: the whole Team's MYR box
        self.assertEqual(Decimal(costs[(BY_CODE['MRE400']['uuid'], '2026-11-19')]['ad_cost']), Decimal(50 * 5800))


class FacebookOnboardingTests(TestCase):
    """A Leader creates the Team's own Facebook source (BM token), the CEO commits the first CPQC rule, costs show."""
    def setUp(self):
        self.ctx = leader_ctx('TREND_ADS')
        patch('crm_domain.identity.fetch_context', side_effect=lambda r, **k: self.ctx).start()
        self.addCleanup(patch.stopall)
        self.client = APIClient()

    def plug_bm(self, team_code, accounts, revision='c'):
        """First time: create the Team's own source. Later: the Leader pastes a new token (rotate, no create)."""
        self.ctx = leader_ctx(team_code)
        team = TEAMS[team_code]
        existing = CampaignConnection.objects.filter(team_uuid=team).first()
        with patch('crm_domain.facebook_configuration.configuration_call') as call:
            call.return_value = {'nonce': 'n' * 20, 'public_key': 'AAAA', 'revision': existing.source_revision if existing else '', 'expires_in': 300}
            body = {'team': team, 'action': 'challenge', **({} if existing else {'mode': 'create'})}
            ch = self.client.post('/api/v1/crm/facebook/configuration/', body, format='json')
            self.assertEqual(ch.status_code, 200, ch.content)
            source = existing.source_id if existing else ch.data['source']
            call.return_value = {'configured': True, 'revision': revision * 64, 'source': source,
                                 'accounts': [{'id': a, 'name': a, 'currency': cur, 'timezone_name': tz} for a, cur, tz in accounts]}
            body = {'team': team, 'action': 'rotate', 'envelope': {'nonce': 'abc', 'key': 'YWJj', 'iv': 'YWJj', 'ciphertext': 'YWJj'},
                    **({} if existing else {'source': source})}
            r = self.client.post('/api/v1/crm/facebook/configuration/', body, format='json')
            self.assertEqual(r.status_code, 200, r.content)
        return team

    def read(self, team, account_id, rows, day='2026-11-19'):
        account = CampaignAccount.objects.get(connection__team_uuid=team, account_id=account_id)
        job = CampaignReset.objects.create(account=account, revision=1, actor_uuid=uuid4(), date_from=day, date_to=day, currency=account.currency,
                                           timezone=account.timezone, status='complete', fetched_at=timezone.now())
        for cid, name, spend, code in rows:
            emp = BY_CODE.get(code)
            CampaignDay.objects.create(reset=job, campaign_id=cid, name=name, source_status='ACTIVE', date=day, spend=spend,
                                       employee_uuid=emp['uuid'] if emp else None, team_uuid=team if emp else None,
                                       employee_code=code if emp else '', basis='initial')
        CampaignCoverage.objects.update_or_create(account=account, date=day, defaults={'reset': job})

    def ceo_rule(self, team_code, accounts):
        self.ctx = leader_ctx(team_code, role='ceo')
        body = {'team': TEAMS[team_code], 'from': '2026-11-01', 'to': '2026-11-30', 'evidence': 'Simulation: rates confirmed by CEO',
                'inventory_complete': True, 'rules': {'accounts': [{'account_id': a, 'currency': c, 'rate': r} for a, c, r in accounts],
                                                       'mode': 'vit_only', 'campaigns': []}}
        p = self.client.post('/api/v1/crm/cpqc/policies/', body, format='json')
        self.assertEqual(p.status_code, 201, p.content)
        c = self.client.post(f"/api/v1/crm/cpqc/policies/{p.data['uuid']}/commit/", {'confirmed': True}, format='json')
        self.assertEqual(c.status_code, 200, c.content)

    def report(self, team_code, unit='FB'):
        self.ctx = leader_ctx(team_code)
        with patch('crm_domain.cpqc.report_sheet', return_value={'groups': {'employee_uuid': [], 'employee_date': []}}):
            r = self.client.get('/api/v1/crm/reports/', {'report_source': 'facebook_sheet', 'team': TEAMS[team_code], 'unit': unit,
                                                         'from': '2026-11-19', 'to': '2026-11-19'})
        self.assertEqual(r.status_code, 200, r.content)
        return r.data

    def test_leader_plugs_bm_and_the_leader_cannot_commit_the_first_rule(self):
        team = self.plug_bm('TREND_ADS', [('act_501', 'USD', 'Asia/Manila')])
        self.assertTrue(CampaignAccount.objects.filter(connection__team_uuid=team, account_id='act_501').exists())
        self.read(team, 'act_501', [('1', 'MRE050 - VIT - SOCK', '10', 'MRE050')])
        data = self.report('TREND_ADS')
        # ADR-0108: no rule needed; like Google the default counts VIT campaigns at the Team's USD box (26 250).
        self.assertEqual(Decimal(data['metrics']['ad_cost']), Decimal(10 * 26250))
        self.assertFalse(any('quy tắc CPQC' in i for i in data['issues']))
        r = self.client.post('/api/v1/crm/cpqc/policies/', {'team': team}, format='json')
        self.assertEqual(r.status_code, 403)  # a rule that replaces the default is still the CEO's

    def test_trend_fb_cost_after_ceo_rule_and_new_account_joins_it(self):
        team = self.plug_bm('TREND_ADS', [('act_501', 'USD', 'Asia/Manila')])
        self.ceo_rule('TREND_ADS', [('act_501', 'USD', '26250')])
        self.plug_bm('TREND_ADS', [('act_501', 'USD', 'Asia/Manila'), ('act_502', 'USD', 'Asia/Manila')], revision='d')
        self.read(team, 'act_501', [('1', 'MRE050 - VIT - SOCK', '10', 'MRE050')])
        self.read(team, 'act_502', [('2', 'MRE050 - VIT - HAT', '2', 'MRE050')])
        data = self.report('TREND_ADS')
        row = next(p for p in data['groups']['employee_uuid'] if p['employee_uuid'] == BY_CODE['MRE050']['uuid'])
        self.assertEqual(Decimal(row['ad_cost']), Decimal(12 * 26250))

    def test_thailand_fb_thb_account_cost_with_ceo_rate(self):
        team = self.plug_bm('THAILAND', [('act_601', 'THB', 'Asia/Bangkok')])
        self.ceo_rule('THAILAND', [('act_601', 'THB', '720')])
        self.read(team, 'act_601', [('1', 'MRE301 - VIT - FAN', '1000', 'MRE301')])
        data = self.report('THAILAND')
        row = next(p for p in data['groups']['employee_uuid'] if p['employee_uuid'] == BY_CODE['MRE301']['uuid'])
        self.assertEqual(Decimal(row['ad_cost']), Decimal(1000 * 720))

    def test_malaysia_fb_myr_account_cost_with_ceo_rate(self):
        team = self.plug_bm('MALAYSIA', [('act_701', 'MYR', 'Asia/Kuala_Lumpur')])
        self.ceo_rule('MALAYSIA', [('act_701', 'MYR', '5600')])
        self.read(team, 'act_701', [('1', 'MRE401 - VIT - LAMP', '100', 'MRE401')])
        data = self.report('MALAYSIA')
        row = next(p for p in data['groups']['employee_uuid'] if p['employee_uuid'] == BY_CODE['MRE401']['uuid'])
        self.assertEqual(Decimal(row['ad_cost']), Decimal(100 * 5600))

    def test_every_team_and_unit_opens_without_sources(self):
        for code in TEAMS:
            for unit in ('FB', 'GG'):
                data = self.report(code, unit)
                self.assertIsNone(data['metrics']['ad_cost'])


class WebcakeOnboardingTests(TestCase):
    """Orders arriving from the Team's Webcake pages become revenue in the report."""
    send = webhook_helpers.WebhookTests.send
    process = webhook_helpers.WebhookTests.process

    def setUp(self):
        webhook_helpers.WebhookTests.setUp(self)

    def accepted(self):
        return WebcakeReportOrder.objects.filter(state='accepted')

    def test_vnd_order_becomes_revenue(self):
        self.send(display_id=11, total_price=150000); self.process()
        self.assertEqual(self.accepted().count(), 1)

    def test_order_before_the_connection_start_day_is_not_counted(self):
        binding = self.c['report_webhook']['report_binding']
        binding.update(date_from='2026-11-21', new_orders_from='2026-11-21T00:00:00+07:00')
        self.send(display_id=14, inserted_at='2026-11-05T10:00:00+07:00'); self.process()
        self.assertEqual(self.accepted().count(), 0)  # a connection made on the 21st never counts the 5th


class WebcakeAdsCodeTests(TestCase):
    """GAP-3: the Ads code chosen on the order form vs the Ads code table set up in Kết nối Google."""
    send = webhook_helpers.WebhookTests.send
    process = webhook_helpers.WebhookTests.process

    def setUp(self):
        webhook_helpers.WebhookTests.setUp(self)
        team = self.c['report_webhook']['team_uuid']
        self.person = str(uuid4())
        self.ctx.update(employee_uuid=str(uuid4()), write_teams=[{'uuid': team}])
        self.ctx['employees'] = [{'uuid': self.person, 'team_uuid': team, 'name': 'Tú', 'code': 'MRE009', 'webcake_eligible': True},
                                 {'uuid': str(uuid4()), 'team_uuid': team, 'name': 'Khác', 'code': 'MRE010', 'webcake_eligible': True}]
        self.ctx['performance_employees'] = list(self.ctx['employees'])
        AdsCodeAlias.objects.create(team_uuid=team, code='TULT', employee_uuid=self.person, created_by=uuid4())

    def order(self, display, radio):
        self.send(display_id=display, phone_number='09000' + str(display).zfill(5))
        row = WebcakeWebhookInbox.objects.get(display_id=str(display))
        row.payload['fields'] = {'radio_input_3': radio}
        from .webcake_webhook import digest
        row.payload_hash = digest(row.payload); row.attribution = {'version': 1}; row.save()

    def test_form_code_equal_to_the_erp_code_is_assigned(self):
        self.order(21, 'MRE009'); self.process(); self.process()
        rows = WebcakeReportOrder.objects.filter(state='accepted')
        self.assertEqual([str(r.binding.employee_uuid) for r in rows], [self.person])

    # Closed 25/11 (user: "Có, nhận luôn"): the Team's Ads code table names the person for Webcake orders.
    def test_GAP3_form_code_from_the_ads_code_table_is_assigned(self):
        self.order(22, 'TULT'); self.process(); self.process()
        rows = WebcakeReportOrder.objects.filter(state='accepted')
        self.assertEqual([str(r.binding.employee_uuid) for r in rows], [self.person])
