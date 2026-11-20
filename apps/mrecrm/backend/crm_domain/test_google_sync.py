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
from .models import CpqcPolicy, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsSync, SalesExchangeRate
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
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', rate=25000)  # the GG unit's PhP/VND box
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000, ('2026-11-19', '8', 'DONGNT - TEST - GLUE'): 1_000_000,
                       ('2026-11-19', '7', 'XYZ - VIT - GLOVES'): 2_000_000})
        refs = [e for e in self.ctx['employees']]
        costs, issues, _, traces = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), refs, include_unassigned=True)
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('312500'))  # 12.5 USD x 25000, TEST left out
        self.assertEqual(Decimal(costs[(UNASSIGNED, '2026-11-19')]['ad_cost']), Decimal('50000'))  # unknown code
        self.assertEqual(costs[(self.fb, '2026-11-19')]['ad_cost'], None)  # zero while the day is not complete
        self.assertEqual(traces[(self.gg, '2026-11-19')][0]['platform'], 'google')

    def test_default_rate_400_and_unread_day_is_missing_not_zero(self):
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000})  # no CPQC rule, no box set: VIT only, default 398
        refs = self.ctx['employees']
        costs, issues, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 18), date(2026, 11, 19), refs)
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('4975'))  # 12.5 x default 398
        self.assertIsNone(costs[(self.gg, '2026-11-18')]['ad_cost'])  # never read
        self.assertTrue(any('lượt đọc Google' in i for i in issues))

    def test_the_gg_box_is_its_own_the_fb_box_and_other_teams_never_change_it(self):
        # User 20/11/2026: Trend GG and Trend FB each have their own PhP/VND box; EDU is unrelated.
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='FB', month='2026-11', rate=401)
        SalesExchangeRate.objects.create(team_uuid=self.other, unit='', month='2026-11', rate=26250)
        self.read_day({('2026-11-19', '9', GOOD): 10_000_000, ('2026-11-19', '8', 'DONGNT - TEST - GLUE'): 1_000_000})
        costs, _, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('3980'))  # 10 x 398, TEST left out
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', rate=400)
        costs, _, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('4000'))

    def test_other_team_never_sees_these_costs(self):
        self.policy()
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000})
        costs, _, _, _ = google_cost.converted(self.ctx, self.other, date(2026, 11, 19), date(2026, 11, 19), [], include_unassigned=True)
        self.assertFalse(any(v['ad_cost'] for v in costs.values()))

    def test_unrecognised_google_campaigns_are_labelled_with_their_code(self):
        # User 19/11/2026: a new hire not yet in ERP shows as "Chưa nhận diện · CODE"; a badly named campaign says so.
        self.read_day({('2026-11-19', '7', 'NOBODY - VIT - GLOVES - 19/11'): 2_000_000, ('2026-11-19', '6', 'gloves campaign test'): 1_000_000})
        self.policy(mode='all_recognized')
        result = self.report('GG', 'product_day')['product_costs']
        self.assertEqual(sorted((r['employee_name'], Decimal(r['ad_cost'])) for r in result['details']),
                         [('Chưa nhận diện · NOBODY', Decimal('796')), ('Chưa nhận diện · tên sai quy tắc', Decimal('398'))])
        self.assertEqual(result['unrecognized_codes'], ['NOBODY'])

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
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', rate=25000)  # the GG unit's PhP/VND box
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000})
        google = self.report('GG', 'product_day')
        people = {p['employee_uuid']: p for p in google['groups']['employee_uuid']}
        self.assertIn(self.gg, people)  # the owner appears even if absent from the Sheet roster
        detail = google['product_costs']['details'][0]
        self.assertEqual((detail['product'], detail['account_name'], Decimal(detail['ad_cost'])),
                         ('ANTI-RUST PAINT IMPORTED FROM GERMANY', 'MRE COM - B1', Decimal('312500')))
        unassigned = self.report('GG', 'product_day')['product_costs']['details']
        self.assertTrue(all(r['employee_name'] != 'Chưa phân bổ' for r in unassigned))  # everything here was recognised
        whole = self.report()
        self.assertEqual(whole['cost_source'], 'facebook')
        self.assertNotIn(self.gg, {p['employee_uuid'] for p in whole['groups']['employee_uuid'] if p.get('ad_cost')})

    def test_saving_the_gg_box_changes_only_the_gg_unit(self):
        from rest_framework.test import APIClient
        admin = {**self.ctx, 'role': 'ceo', 'mkt_sales_gross': True}
        client = APIClient()
        with patch('crm_domain.identity.fetch_context', side_effect=lambda request: admin):
            q = {'team': self.team, 'month': '2026-11'}
            self.assertEqual(client.get('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'GG'}).json()['rate'], '398')
            r = client.put('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'GG', 'rate': '400', 'version': 0}, format='json')
            self.assertEqual(r.status_code, 200, r.content)
            self.assertEqual(Decimal(client.get('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'GG'}).json()['rate']), Decimal('400'))
            self.assertEqual(client.get('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'FB'}).json()['rate'], '398')
            self.assertEqual(client.get('/api/v1/crm/reports/sales-fx/', q).json()['rate'], '398')
