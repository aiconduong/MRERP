"""25/11/2026 simulation (user request): a split Team (Thái Lan, Trend Ads) whose Google and Facebook orders arrive
mixed through the same Webcake pages. Checks person recognition, keys and how revenue is shown per unit.

These tests pin today's behaviour; the comments say which part the user should know about."""
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase
from .ads_units import unit_filter
from .models import CampaignAccount, CampaignConnection, Order, WebcakeReportOrder, WebcakeWebhookInbox
from .reader_client import MetaError
from . import test_ads_units, test_webcake_order_attribution
from .test_ads_units import split_context

# Reuse the attribution fixture's functions, not its class (a TestCase here would run its tests again).
_attribution = {k: getattr(test_webcake_order_attribution.AttributionTests, k) for k in ('setUp', 'send', 'process', 'receipt')}


class MixedOrderAttributionTests(TestCase):
    """Who an order belongs to when Google and Facebook orders share the pages and the key."""
    send = _attribution['send']
    process = _attribution['process']
    receipt = _attribution['receipt']

    def setUp(self):
        _attribution['setUp'](self)
        self.person_a = self.ctx['employees'][0]['uuid']

    def order(self, display, query, radio='AAA'):
        row = self.receipt(display, radio=radio, ad=False)
        row.payload['location'] += query
        from .webcake_webhook import digest
        from .ads_platform import platform_of
        row.payload_hash = digest(row.payload); row.platform = platform_of(row.payload['location']); row.save()
        return row

    def settle(self, row, lookup=None):
        with patch('crm_domain.webcake_order_attribution.lookup', side_effect=lookup or MetaError('invalid_data')) as called:
            self.process()
        row.refresh_from_db()
        return row, called

    def test_google_order_goes_to_the_form_code_person(self):
        row, called = self.settle(self.order(401, '?gclid=g1'))
        self.assertEqual((row.platform, row.state), ('google', 'accepted'))
        self.assertEqual(str(Order.objects.get().employee_uuid), self.person_a)
        called.assert_not_called()  # no campaign number in the link: Facebook is never asked

    def test_google_campaign_number_is_never_asked_because_the_form_code_decides(self):
        # A Google link carrying {campaignid} in utm_id. ADR-0122: an order with a form code never asks Facebook;
        # the form code (ADR-0098) decides the person and the order is not held.
        row, called = self.settle(self.order(402, '?gclid=g2&utm_id=22334455667'))
        called.assert_not_called()
        self.assertEqual((row.platform, row.state), ('google', 'accepted'))
        self.assertEqual(str(Order.objects.get().employee_uuid), self.person_a)

    def test_team_without_facebook_key_still_counts_facebook_orders_by_form_code(self):
        # Thái Lan / Trend Ads have no Facebook key in CRM: the ad account looks "outside the Team",
        # but the form code still decides.
        CampaignAccount.objects.all().delete(); CampaignConnection.objects.all().delete()
        evidence = {'ad_id': '123', 'campaign_id': '456', 'account_id': 'act_12', 'campaign_name': 'BBB-VIT-X'}
        row, called = self.settle(self.order(403, '?fbclid=f3&utm_content=123&utm_id=456'), lookup=lambda q: evidence)
        self.assertEqual((row.platform, row.state), ('facebook', 'accepted'))
        self.assertEqual(str(Order.objects.get().employee_uuid), self.person_a)

    def test_code_of_someone_outside_the_key_team_is_never_counted_for_this_team(self):
        # A Trend Ads page that picked the EDU key: the Trend person's code is unknown in EDU, so the
        # order waits for review instead of landing on an EDU person.
        # ADR-0122: TULT is in Trend's Ads code table, so it is someone's code: never counted under the code in EDU.
        from .models import AdsCodeAlias
        AdsCodeAlias.objects.create(team_uuid=uuid4(), code='TULT', employee_uuid=uuid4(), created_by=uuid4())
        row, _ = self.settle(self.order(404, '?gclid=g4', radio='TULT'))
        self.assertNotEqual(row.state, 'accepted')
        self.assertFalse(Order.objects.exists())
        self.assertFalse(WebcakeReportOrder.objects.filter(state='accepted').exists())

    def test_one_page_mixing_both_platforms_splits_each_order_by_its_own_click(self):
        g, _ = self.settle(self.order(405, '?gclid=g5'))
        f, _ = self.settle(self.order(406, '?fbclid=f6'))
        n, _ = self.settle(self.order(407, ''))
        self.assertEqual(g.page_id, f.page_id)
        self.assertEqual([g.platform, f.platform, n.platform], ['google', 'facebook', ''])
        self.assertEqual(WebcakeWebhookInbox.objects.filter(state='accepted').count(), 3)


class MixedOrderListTests(TestCase):
    """Order list / review: each order follows its own click (fbclid / gclid), then the person's title."""
    setUp = test_ads_units.UnitOrdersTests.setUp

    def test_list_follows_the_order_click(self):
        # E = Ads Facebook person, Google click -> GG; F = Ads Google person, Facebook click -> FB.
        gg = unit_filter(Order.objects.all(), self.ctx, {'team': self.team, 'unit': 'GG'})
        fb = unit_filter(Order.objects.all(), self.ctx, {'team': self.team, 'unit': 'FB'})
        self.assertEqual(sorted(o.code for o in gg), ['B', 'E'])
        self.assertEqual(sorted(o.code for o in fb), ['A', 'C', 'F'])


class MixedCpqcTests(TestCase):
    """CPQC rows from the accounting Sheet (months before Webcake) carry no click, so they stay per person.
    User 01/12/2026 ("Chuyển theo nền tảng", replacing "Giữ theo người" of 25/11): Webcake/LadiPage/POS orders are
    split by their click instead; see test_platform_sales.py. These tests pin the Sheet-only behaviour."""
    def run_cpqc(self, google_spenders=()):
        ctx, team, other, fb, gg, test, lead = split_context()
        day = '2026-11-01'

        def sheet(params, ctx_, details=True):
            # FB1 sold 3 orders for 300 (1 came from a Google click); GG1 sold 2 for 200 (1 from a Facebook click).
            people = [{'key': f'{team}/{u}', 'employee_uuid': u, 'team_uuid': team, 'name': n, 'employee_code': n}
                      for u, n in [(fb, 'FB1'), (gg, 'GG1')]]
            daily = [{**people[0], 'date': day, 'count': 3, 'value': '300'}, {**people[1], 'date': day, 'count': 2, 'value': '200'}]
            return {'groups': {'employee_uuid': people, 'employee_date': daily}}

        def google_converted(ctx_, team_, start, end, refs, *a, **k):
            ids = {'fb': fb, 'gg': gg}
            return {(ids[s], day): {'ad_cost': '10', 'cost_complete': True} for s in google_spenders}, [], 'g', {}
        from . import cpqc, google_cost
        with patch.object(cpqc, 'report_sheet', sheet), \
                patch.object(cpqc, 'converted', lambda *a, **k: ({}, [], 's', {})), \
                patch.object(google_cost, 'converted', google_converted), patch.object(google_cost, 'team_accounts', return_value=[]), \
                patch.object(cpqc, 'report_accounts', return_value=([], None)), \
                patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            query = {'team': team, 'from': day, 'to': day}
            out = {u: cpqc._report_cpqc({**query, 'unit': u}, ctx) for u in ('GG', 'FB')}
            out['whole'] = cpqc._report_cpqc(query, ctx)
        return out

    def test_revenue_follows_the_person_not_the_click(self):
        r = self.run_cpqc()
        # The GG table shows GG1's 2 orders, including the one from a Facebook click; the FB table shows
        # FB1's 3, including the one from a Google click. The order list (above) splits them the other way.
        self.assertEqual((r['GG']['metrics']['count'], Decimal(r['GG']['metrics']['value'])), (2, Decimal(200)))
        self.assertEqual((r['FB']['metrics']['count'], Decimal(r['FB']['metrics']['value'])), (3, Decimal(300)))
        self.assertEqual(r['whole']['metrics']['count'], 5)

    def test_facebook_person_with_google_cost_shows_in_both_tables(self):
        r = self.run_cpqc(google_spenders=('fb', 'gg'))
        gg_people = [p['name'] for p in r['GG']['groups']['employee_uuid']]
        fb_people = [p['name'] for p in r['FB']['groups']['employee_uuid']]
        self.assertIn('FB1', gg_people)
        self.assertIn('FB1', fb_people)
        # FB1's whole revenue (3 orders) is shown in both tables: GG + FB = 8 orders while the Team has 5.
        self.assertEqual(r['GG']['metrics']['count'] + r['FB']['metrics']['count'], 8)
        self.assertEqual(r['whole']['metrics']['count'], 5)
