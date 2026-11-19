"""ADR-0096: scheduled Google Ads reads feed the GG unit of the CPQC report (never Team totals)."""
from datetime import date, datetime
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

from django.test import TestCase
from django.utils import timezone

from . import google_cost, google_sync
from .cpqc import UNASSIGNED
from .google_ads import ReaderError
from .models import CpqcPolicy, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsSync
from .test_ads_units import split_context

VN = ZoneInfo('Asia/Ho_Chi_Minh')
GOOD = 'DONGNT - VIT - ANTI-RUST PAINT IMPORTED FROM GERMANY - 18/11 - VD1'


def at(day, hh, mm=0):
    return datetime(2026, 11, day, hh, mm, tzinfo=VN)


class Reader:
    """Fake reader: returns the campaigns of the requested range, or fails on demand."""
    def __init__(self):
        self.calls, self.fail, self.cost = [], None, {}

    def read(self, source, operation, **q):
        self.calls.append((q['account'], q['from'], q['to']))
        if self.fail:
            raise ReaderError(self.fail)
        rows = [{'campaign_id': cid, 'name': name, 'status': 'ENABLED', 'date': d, 'cost_micros': str(micros)}
                for (d, cid, name), micros in self.cost.items() if q['from'] <= d <= q['to']]
        return {'revision': 'a' * 64, 'account': {'currency': 'USD'}, 'data': rows, 'operations': 4}


class GoogleCostTests(TestCase):
    def setUp(self):
        self.ctx, self.team, self.other, self.fb, self.gg, self.test, self.lead = split_context()
        for person in self.ctx['employees']:
            if person['uuid'] == self.gg:
                person['code'] = 'DONGNT'
        self.connection = GoogleAdsConnection.objects.create(team_uuid=self.team, source_id='gteam-0123456789ab', source_revision='r' * 64, mcc_id='1234567890')
        self.account = GoogleAdsAccount.objects.create(connection=self.connection, customer_id='2222222222', name='MRE COM - B1', currency='USD', timezone='Asia/Manila')
        GoogleAdsAccount.objects.create(connection=self.connection, customer_id='1234567890', name='MCC', currency='USD', manager=True)
        self.reader = Reader()
        patcher = patch('crm_domain.google_ads.read', side_effect=self.reader.read)
        patcher.start(); self.addCleanup(patcher.stop)

    def policy(self, mode='vit_only', rate='25000', accounts=None):
        return CpqcPolicy.objects.create(team_uuid=self.team, actor_uuid=uuid4(), date_from=date(2026, 11, 1), date_to=date(2026, 11, 30),
            rules={'accounts': accounts if accounts is not None else [{'account_id': '2222222222', 'currency': 'USD', 'rate': rate}],
                   'mode': mode, 'campaigns': []}, evidence='qa rates', baseline='x', committed_at=timezone.now())

    # ---- schedule ----
    def test_slot_reads_today_once_and_refresh_slots_read_three_days(self):
        self.assertEqual(google_sync.tick(at(19, 2, 59)), 0)  # before the first slot
        self.assertEqual(google_sync.tick(at(19, 9, 5)), 1)
        self.assertEqual(self.reader.calls, [('2222222222', '2026-11-19', '2026-11-19')])
        self.assertEqual(google_sync.tick(at(19, 9, 40)), 0)  # same slot: nothing owed
        google_sync.tick(at(19, 20, 1))
        self.assertEqual(self.reader.calls[-1], ('2222222222', '2026-11-17', '2026-11-19'))
        sync = GoogleAdsSync.objects.get(kind='schedule', slot=at(19, 20))
        self.assertEqual((sync.state, sync.operations), ('ok', 4))

    def test_end_never_passes_the_reader_utc_day_and_stays_in_the_month(self):
        google_sync.tick(at(20, 3, 0))  # 04:00 in Manila, but still the 19th in UTC
        self.assertEqual(self.reader.calls[-1], ('2222222222', '2026-11-17', '2026-11-19'))
        google_sync.tick(datetime(2026, 12, 2, 3, 0, tzinfo=VN))
        self.assertEqual(self.reader.calls[-1], ('2222222222', '2026-12-01', '2026-12-01'))

    def test_failed_read_keeps_earlier_rows_and_records_the_error(self):
        self.reader.cost = {('2026-11-19', '9', GOOD): 12_500_000}
        google_sync.tick(at(19, 9, 5))
        self.reader.fail = 'rate_limit'
        google_sync.tick(at(19, 10, 5))
        self.assertEqual(GoogleAdsCampaignDay.objects.get().cost_micros, 12_500_000)
        self.assertEqual(GoogleAdsSync.objects.get(slot=at(19, 10)).error_code, 'rate_limit')
        self.assertIsNotNone(GoogleAdsSync.objects.get(slot=at(19, 9)).finished_at)

    # ---- conversion ----
    def read_day(self, cost):
        self.reader.cost = cost
        google_sync.tick(at(19, 9, 5))

    def test_owner_by_code_vit_filter_rate_and_unassigned(self):
        self.policy()
        self.connection.rate = 25000; self.connection.save()
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000, ('2026-11-19', '8', 'DONGNT - TEST - GLUE'): 1_000_000,
                       ('2026-11-19', '7', 'XYZ - VIT - GLOVES'): 2_000_000})
        refs = [e for e in self.ctx['employees']]
        costs, issues, _, traces = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), refs, include_unassigned=True)
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('312500'))  # 12.5 USD x 25000, TEST left out
        self.assertEqual(Decimal(costs[(UNASSIGNED, '2026-11-19')]['ad_cost']), Decimal('50000'))  # unknown code
        self.assertEqual(costs[(self.fb, '2026-11-19')]['ad_cost'], None)  # zero while the day is not complete
        self.assertEqual(traces[(self.gg, '2026-11-19')][0]['platform'], 'google')

    def test_default_rate_400_and_unread_day_is_missing_not_zero(self):
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000})  # no CPQC rule at all: VIT only, rate 400
        refs = self.ctx['employees']
        costs, issues, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 18), date(2026, 11, 19), refs)
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('5000'))  # 12.5 USD x 400
        self.assertIsNone(costs[(self.gg, '2026-11-18')]['ad_cost'])  # never read
        self.assertTrue(any('lượt đọc Google' in i for i in issues))

    def test_other_teams_and_the_fb_rule_never_change_the_gg_rate(self):
        # User 19/11/2026: Trend GG 400 x, Trend FB 401 x, EDU unrelated.
        CpqcPolicy.objects.create(team_uuid=self.other, actor_uuid=uuid4(), date_from=date(2026, 11, 1), date_to=date(2026, 11, 30),
            rules={'accounts': [{'account_id': 'act_1', 'currency': 'USD', 'rate': '26250'}], 'mode': 'all_recognized', 'campaigns': []},
            evidence='EDU rule', baseline='x', committed_at=timezone.now())
        self.policy(rate='401', accounts=[{'account_id': 'act_9', 'currency': 'USD', 'rate': '401'}])  # this Team's FB rule
        self.read_day({('2026-11-19', '9', GOOD): 10_000_000, ('2026-11-19', '8', 'DONGNT - TEST - GLUE'): 1_000_000})
        costs, _, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('4000'))  # 10 USD x 400, TEST left out

    def test_other_team_never_sees_these_costs(self):
        self.policy()
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000})
        costs, _, _, _ = google_cost.converted(self.ctx, self.other, date(2026, 11, 19), date(2026, 11, 19), [], include_unassigned=True)
        self.assertFalse(any(v['ad_cost'] for v in costs.values()))

    def test_product_part_keeps_dashes(self):
        self.assertEqual(google_cost.product_reference(GOOD, [])['name'], 'ANTI-RUST PAINT IMPORTED FROM GERMANY')

    # ---- report ----
    def report(self, unit=None, view=None):
        from . import cpqc
        def sheet(params, ctx, details=True):
            return {'groups': {'employee_uuid': [], 'employee_date': []}}
        query = {'team': self.team, 'from': '2026-11-19', 'to': '2026-11-19', **({'unit': unit} if unit else {}), **({'view': view} if view else {})}
        with patch.object(cpqc, 'report_sheet', sheet), \
                patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            return cpqc._report_cpqc(query, self.ctx)

    def test_gg_unit_shows_google_costs_and_the_team_total_stays_facebook(self):
        self.policy()
        self.connection.rate = 25000; self.connection.save()
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000})
        google = self.report('GG', 'product_day')
        people = {p['employee_uuid']: p for p in google['groups']['employee_uuid']}
        self.assertIn(self.gg, people)  # the owner appears even if absent from the Sheet roster
        detail = google['product_costs']['details'][0]
        self.assertEqual((detail['product'], detail['account_name'], Decimal(detail['ad_cost'])),
                         ('ANTI-RUST PAINT IMPORTED FROM GERMANY', 'MRE COM - B1', Decimal('312500')))
        whole = self.report()
        self.assertEqual(whole['cost_source'], 'facebook')
        self.assertNotIn(self.gg, {p['employee_uuid'] for p in whole['groups']['employee_uuid'] if p.get('ad_cost')})

    def test_leader_sets_the_team_rate_ads_cannot_and_it_is_audited(self):
        from rest_framework.test import APIClient
        from .models import Audit
        client = APIClient()
        leader = {**self.ctx, 'write_teams': [{'uuid': self.team}]}
        with patch('crm_domain.identity.fetch_context', side_effect=lambda request: leader), \
                patch('crm_domain.google_ads.configure', return_value={}):  # Leader of this Team; key status not needed here
            got = client.get('/api/v1/crm/google/configuration/', {'team': self.team}).json(); self.assertEqual(got.get('rate'), '400', got)
            self.assertEqual(client.post('/api/v1/crm/google/rate/', {'team': self.team, 'rate': '401'}, format='json').json()['rate'], '401')
            self.assertEqual(client.post('/api/v1/crm/google/rate/', {'team': self.team, 'rate': '-1'}, format='json').status_code, 400)
        ads = {**self.ctx, 'role': 'ads', 'employee_uuid': self.gg}
        with patch('crm_domain.identity.fetch_context', side_effect=lambda request: ads):
            self.assertEqual(client.post('/api/v1/crm/google/rate/', {'team': self.team, 'rate': '9'}, format='json').status_code, 403)
        self.connection.refresh_from_db()
        self.assertEqual(self.connection.rate, Decimal('401'))
        self.assertTrue(Audit.objects.filter(action='google_rate_changed', before={'rate': '400'}, after={'rate': '401'}).exists())
