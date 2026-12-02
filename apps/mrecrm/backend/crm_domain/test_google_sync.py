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
        # The first read of an account covers the month from day 1 (plan approved 20/11/2026); later slots, today only.
        self.assertEqual(self.reader.calls, [('2222222222', '2026-11-01', '2026-11-19')])
        google_sync.tick(at(19, 10, 5))
        self.assertEqual(self.reader.calls[-1], ('2222222222', '2026-11-19', '2026-11-19'))
        self.assertEqual(google_sync.tick(at(19, 10, 40)), 0)  # same slot: nothing owed
        google_sync.tick(at(19, 20, 1))
        self.assertEqual(self.reader.calls[-1], ('2222222222', '2026-11-17', '2026-11-19'))
        sync = GoogleAdsSync.objects.get(kind='schedule', slot=at(19, 20))
        self.assertEqual((sync.state, sync.operations), ('ok', 4))

    def test_end_never_passes_the_reader_utc_day_and_stays_in_the_month(self):
        google_sync.tick(at(20, 3, 0))  # 04:00 in Manila, but still the 19th in UTC
        self.assertEqual(self.reader.calls[-1], ('2222222222', '2026-11-01', '2026-11-19'))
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
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', usd_rate=25000)  # the GG unit's USD/VND box
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000, ('2026-11-19', '8', 'DONGNT - TEST - GLUE'): 1_000_000,
                       ('2026-11-19', '7', 'XYZ - VIT - GLOVES'): 2_000_000})
        refs = [e for e in self.ctx['employees']]
        costs, issues, _, traces = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), refs, include_unassigned=True)
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('312500'))  # 12.5 USD x 25000, TEST left out
        self.assertEqual(Decimal(costs[(UNASSIGNED, '2026-11-19')]['ad_cost']), Decimal('50000'))  # unknown code
        self.assertEqual(costs[(self.fb, '2026-11-19')]['ad_cost'], None)  # zero while the day is not complete
        self.assertEqual(traces[(self.gg, '2026-11-19')][0]['platform'], 'google')

    def test_default_usd_rate_and_unread_day_is_missing_not_zero(self):
        self.read_day({('2026-11-19', '9', GOOD): 12_500_000})  # no CPQC rule, no box set: VIT only, USD default 26250
        refs = self.ctx['employees']
        costs, issues, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 18), date(2026, 11, 19), refs)
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('328125'))  # 12.5 x default 26250
        GoogleAdsSync.objects.filter(date_from__lt=date(2026, 11, 19)).update(date_from=date(2026, 11, 19))
        costs, issues, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 18), date(2026, 11, 19), refs)
        self.assertIsNone(costs[(self.gg, '2026-11-18')]['ad_cost'])  # no read covered it
        self.assertTrue(any('lượt đọc Google' in i for i in issues))

    def test_the_gg_usd_box_is_its_own_and_php_fb_and_other_teams_never_change_it(self):
        # User 20/11/2026: Google accounts bill in USD -> the GG unit's USD/VND box; PhP/VND is for sales only.
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='FB', month='2026-11', rate=401, usd_rate=30000)
        SalesExchangeRate.objects.create(team_uuid=self.other, unit='GG', month='2026-11', rate=26250, usd_rate=20000)
        self.read_day({('2026-11-19', '9', GOOD): 10_000_000, ('2026-11-19', '8', 'DONGNT - TEST - GLUE'): 1_000_000})
        costs, _, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('262500'))  # 10 x 26250, TEST left out
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', rate=400, usd_rate=26638)
        costs, _, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('266380'))  # PhP 400 is not used

    def test_vnd_account_is_not_multiplied_and_unknown_currency_is_left_out(self):
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', usd_rate=26638)
        self.account.currency = 'VND'; self.account.save()
        GoogleAdsCampaignDay.objects.create(account=self.account, campaign_id='9', name=GOOD, status='ENABLED', date=date(2026, 11, 19),
                                            cost_micros=150_000 * 1_000_000, currency='VND', source_revision='r' * 64, fetched_at=timezone.now())
        GoogleAdsSync.objects.create(account=self.account, kind='backfill', date_from=date(2026, 11, 1), date_to=date(2026, 11, 19),
                                     state='ok', started_at=timezone.now(), finished_at=timezone.now())
        costs, _, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('150000'))
        self.account.currency = 'EUR'; self.account.save()
        GoogleAdsCampaignDay.objects.update(currency='EUR')
        costs, issues, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        self.assertIsNone(costs[(self.gg, '2026-11-19')]['ad_cost'])
        self.assertTrue(any('loại tiền chưa có tỷ giá' in i for i in issues))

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
                         [('Chưa nhận diện · NOBODY', Decimal('52500')), ('Chưa nhận diện · tên sai quy tắc', Decimal('26250'))])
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
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', usd_rate=25000)  # the GG unit's USD/VND box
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

    def test_usd_box_saves_alone_keeps_php_and_carries_to_the_next_month(self):
        from rest_framework.test import APIClient
        admin = {**self.ctx, 'role': 'ceo', 'mkt_sales_gross': True}
        client = APIClient()
        with patch('crm_domain.identity.fetch_context', side_effect=lambda request: admin):
            q = {'team': self.team, 'month': '2026-11'}
            SalesExchangeRate.objects.create(team_uuid=self.team, unit='', month='2026-11', rate=405)
            first = client.get('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'GG'}).json()
            self.assertEqual((first['usd_rate'], first['usd_default'], Decimal(first['rate'])), ('26250', True, Decimal('405')))
            r = client.put('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'GG', 'usd_rate': '26638', 'version': 0}, format='json')
            self.assertEqual(r.status_code, 200, r.content)
            saved = client.get('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'GG'}).json()
            self.assertEqual((Decimal(saved['usd_rate']), Decimal(saved['rate']), saved['usd_default']), (Decimal('26638'), Decimal('405'), False))
            nxt = client.get('/api/v1/crm/reports/sales-fx/', {'team': self.team, 'month': '2026-12', 'unit': 'GG'}).json()
            self.assertEqual((Decimal(nxt['usd_rate']), nxt['usd_carried_from']), (Decimal('26638'), '2026-11'))
            self.assertTrue(client.get('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'FB'}).json()['usd_default'])
            # ADR-0108: every unit has a USD box now (Facebook USD accounts use it too); saving FB leaves GG alone.
            fb = client.put('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'FB', 'usd_rate': '26700', 'version': 0}, format='json')
            self.assertEqual(fb.status_code, 200, fb.content)
            self.assertEqual(Decimal(client.get('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'GG'}).json()['usd_rate']), Decimal('26638'))
            low = client.put('/api/v1/crm/reports/sales-fx/', {**q, 'unit': 'GG', 'usd_rate': '400', 'version': saved['version']}, format='json')
            self.assertEqual(low.status_code, 400)
        ads = {**self.ctx, 'role': 'ads', 'mkt_sales_gross': False}
        with patch('crm_domain.identity.fetch_context', side_effect=lambda request: ads):
            r = client.put('/api/v1/crm/reports/sales-fx/', {'team': self.team, 'month': '2026-11', 'unit': 'GG', 'usd_rate': '27000', 'version': 1}, format='json')
            self.assertEqual(r.status_code, 403)

    def test_backfill_reads_every_account_from_the_given_day(self):
        self.reader.cost = {('2026-11-03', '9', GOOD): 1_000_000, ('2026-11-19', '9', GOOD): 2_000_000}
        self.assertEqual(google_sync.backfill(date(2026, 11, 1), now=at(19, 15)), (1, 0))
        self.assertEqual(self.reader.calls, [('2222222222', '2026-11-01', '2026-11-19')])
        self.assertEqual(GoogleAdsCampaignDay.objects.count(), 2)
        self.assertEqual(GoogleAdsSync.objects.get().kind, 'backfill')
        google_sync.tick(at(19, 15, 5))  # month start now covered: the slot reads today only
        self.assertEqual(self.reader.calls[-1], ('2222222222', '2026-11-19', '2026-11-19'))

    def test_closed_account_is_not_read_and_never_makes_a_day_incomplete(self):
        # User 21/11/2026: 42 CANCELED Trend accounts kept failing every slot and flagged the GG unit as incomplete.
        closed = GoogleAdsAccount.objects.create(connection=self.connection, customer_id='3333333333', name='MRE COM - OLD',
                                                 currency='USD', timezone='Asia/Manila', status='CANCELED')
        self.read_day({('2026-11-19', '9', GOOD): 10_000_000})
        self.assertEqual({c[0] for c in self.reader.calls}, {'2222222222'})  # the closed account is never asked for
        self.assertFalse(GoogleAdsSync.objects.filter(account=closed).exists())
        costs, issues, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        self.assertTrue(costs[(self.gg, '2026-11-19')]['cost_complete'])
        self.assertFalse(any('lượt đọc Google' in i for i in issues))
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('262500'))
