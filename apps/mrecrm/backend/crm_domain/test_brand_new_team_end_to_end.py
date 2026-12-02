"""ADR-0108 gate (user 26/11/2026): "kể cả ngày mai có một Team mới, người ta chỉ cần điền hết token, API vào là có
ngay chỉ số". A brand-new Team is built ONLY from inputs a Leader/CEO gives on screen:
Facebook token (USD + MYR accounts), Google MCC, Webcake orders in MYR, the month's MYR rate typed once.
No price file, no CPQC rule, no Django admin flag, no developer. If one of these tests fails, the next Team
needs a developer again.
"""
import json
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from rest_framework.test import APIClient

from .models import (CampaignSchedule, CpqcPolicy, GoogleAdsAccount, GoogleAdsConnection, SalesExchangeRate,
                     WebcakeReportOrder, WebcakeWebhookInbox)
from . import test_team_onboarding_simulation as sim
from . import test_webcake_team_mapping as team_mapping_helpers  # module import: its tests are not collected again


def admin_for(team_code):
    ctx = sim.leader_ctx(team_code, role='ceo')
    ctx['mkt_sales_gross'] = True  # the system administrator may set a rate box on any day
    return ctx


def person_row(data, code):
    return next(p for p in data['groups']['employee_uuid'] if p['employee_uuid'] == sim.BY_CODE[code]['uuid'])


class NewTeamFacebookTests(sim.FacebookOnboardingTests):
    """A new Team (MALAYSIA here; any code) pastes its BM token. Cost shows with no rule and no hand setup."""

    def test_token_alone_gives_cost_and_a_read_schedule(self):
        team = self.plug_bm('MALAYSIA', [('act_801', 'USD', 'Asia/Kuala_Lumpur'), ('act_802', 'MYR', 'Asia/Kuala_Lumpur')])
        self.assertTrue(CampaignSchedule.objects.get(connection__team_uuid=team).enabled)  # reads through the day by itself
        self.assertFalse(CpqcPolicy.objects.filter(team_uuid=team).exists())  # no rule invented
        self.read(team, 'act_801', [('1', 'MRE401 - VIT - LAMP', '10', 'MRE401'), ('2', 'MRE401 - TEST - LAMP', '99', 'MRE401')])
        self.read(team, 'act_802', [('3', 'MRE401 - VIT - LAMP', '100', 'MRE401')])
        data = self.report('MALAYSIA', unit='')
        self.assertEqual(Decimal(person_row(data, 'MRE401')['ad_cost']), Decimal(10 * 26250))  # USD default box; TEST left out
        self.assertTrue(any('MYR chưa có tỷ giá' in i for i in data['issues']))  # MYR is never guessed

        # The CEO/accountant types the MYR rate once (the only extra input): MYR spend joins at once.
        self.ctx = admin_for('MALAYSIA')
        put = self.client.put('/api/v1/crm/reports/sales-fx/', {'team': team, 'month': '2026-11', 'rates': {'MYR': '5800'}, 'version': 0}, format='json')
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(Decimal(put.data['rates']['MYR']), Decimal('5800'))
        data = self.report('MALAYSIA', unit='')
        self.assertEqual(Decimal(person_row(data, 'MRE401')['ad_cost']), Decimal(10 * 26250 + 100 * 5800))
        self.assertFalse(any('chưa có tỷ giá' in i for i in data['issues']))

    def test_a_second_team_copied_from_the_first_behaves_the_same(self):
        for code, account, who in (('THAILAND', 'act_901', 'MRE301'), ('TREND_ADS', 'act_902', 'MRE050')):
            team = self.plug_bm(code, [(account, 'USD', 'Asia/Bangkok')])
            self.read(team, account, [('1', f'{who} - VIT - FAN', '4', who)])
            data = self.report(code, unit='')
            self.assertEqual(Decimal(data['metrics']['ad_cost']), Decimal(4 * 26250), code)

    def test_only_the_ceo_replaces_the_default_rule(self):
        team = self.plug_bm('MALAYSIA', [('act_801', 'USD', 'Asia/Kuala_Lumpur')])
        self.read(team, 'act_801', [('1', 'MRE401 - VIT - LAMP', '10', 'MRE401')])
        self.ceo_rule('MALAYSIA', [('act_801', 'USD', '25000')])  # the CEO's own rate wins over the box
        data = self.report('MALAYSIA', unit='')
        self.assertEqual(Decimal(data['metrics']['ad_cost']), Decimal(10 * 25000))


class NewTeamUnitsTests(TestCase):
    def test_a_team_with_google_gets_its_gg_unit_without_django_admin(self):
        from .ads_units import with_google_units
        team = str(uuid4())
        ctx = {'teams': [{'uuid': team, 'code': 'NEW', 'units': []}], 'write_teams': [{'uuid': team, 'code': 'NEW'}]}
        with_google_units(ctx)
        self.assertEqual(ctx['teams'][0]['units'], [])  # nothing connected yet
        connection = GoogleAdsConnection.objects.create(team_uuid=team, source_revision='a' * 64)
        GoogleAdsAccount.objects.create(connection=connection, customer_id='1112223334', name='NEW GG', currency='MYR',
                                        timezone='Asia/Kuala_Lumpur', manager=False)
        with_google_units(ctx)
        self.assertEqual((ctx['teams'][0]['units'], ctx['write_teams'][0]['units']), (['FB', 'GG'], ['FB', 'GG']))


class NewTeamWebcakeTests(TestCase):
    """A new MYR Team plugs its Team key into its pages. No price file on the server for it."""
    send = team_mapping_helpers.BookFlowTests.send
    process = team_mapping_helpers.BookFlowTests.process

    def setUp(self):
        team_mapping_helpers.BookFlowTests.setUp(self)
        (self.root / 'index.json').write_text(json.dumps({'teams': {}}))  # this Team has no price file
        self.payload.update(currency='MYR', fields={'radio': {'choice': 'Buy 1 Lamp = RM59 + Free shipping'}})

    def sales(self, row):
        from .webcake_reporting import apply_report_sales
        day, emp = str(row.source_day), str(row.employee_uuid)
        daily = {'employee_uuid': emp, 'date': day, 'value': None, 'count': None}
        person = {'key': emp, 'employee_uuid': emp, 'team_uuid': self.team, 'employee_code': 'QA', 'name': 'QA'}
        base = {'groups': {'employee_uuid': [person], 'employee_date': [daily]}, 'source': 'test'}
        with patch('crm_domain.webcake_reporting.summarize_report', return_value={}), \
                patch('crm_domain.report_freshness.webcake_version', return_value='test'):
            result = apply_report_sales(base, {}, self.ctx, [row.source_day], self.team)
        return daily, result

    def test_myr_order_becomes_revenue_at_the_myr_box(self):
        self.send(); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual(row.state, 'accepted', (row.reason, row.normalized))
        report = WebcakeReportOrder.objects.get()
        self.assertEqual((report.amount, report.currency), (Decimal('59'), 'MYR'))
        daily, result = self.sales(row)
        self.assertIsNone(daily['value'])  # no MYR box yet: not guessed
        self.assertTrue(any('Chưa có tỷ giá MYR' in i for i in result['issues']))
        SalesExchangeRate.objects.create(team_uuid=self.team, month=str(row.source_day)[:7], rate=398, rates={'MYR': '5800'})
        daily, _ = self.sales(row)
        self.assertEqual(Decimal(str(daily['value'])), Decimal(59 * 5800))

    def test_ringgit_and_baht_prices_are_read(self):
        from .webcake_form_mapping import parse_combo
        for text, currency, amount in [('Buy 2 = RM 109 + Free shipping', 'MYR', '109.00'),
                                       ('Buy 1 = 590 THB + Free shipping', 'THB', '590.00'),
                                       ('Buy 1 = ฿590 + Free shipping', 'THB', '590.00'),
                                       ('Buy 1 = S$25 + Free shipping', 'SGD', '25.00'),
                                       ('Buy 1 = 699 PHP + 80 PHP Shipping', 'PHP', '699.00')]:
            parsed = parse_combo(text)
            self.assertEqual((parsed['currency'], Decimal(parsed['amount']), parsed['ambiguous']), (currency, Decimal(amount), False), text)
        self.assertTrue(parse_combo('Buy 1 = RM 59 or 590 THB')['ambiguous'])  # two currencies: never guessed

    def test_ceo_confirmed_price_releases_an_order_the_generic_reading_held(self):
        self.payload.update(fields={'radio': {'choice': 'Buy 1 Lamp = RM59 or RM69'}})
        self.send(); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual(row.reason, 'team_mapping_unavailable')
        from types import SimpleNamespace
        ceo = {**self.ctx, 'role': 'ceo', 'employee_uuid': str(uuid4())}
        client = APIClient()
        client.force_authenticate(user=SimpleNamespace(is_authenticated=True), token=ceo)
        r = client.post(f'/api/v1/crm/webcake/review/{row.pk}/', {'action': 'confirm_price', 'amount': '59', 'shipping': '0',
                                                                  'currency': 'MYR', 'version': row.review_version,
                                                                  'reason': 'Giá đã hỏi khách: RM59.'}, format='json')
        self.assertIn(r.status_code, {200, 201}, r.content)
        self.process()
        row.refresh_from_db()
        self.assertEqual(row.state, 'accepted', (row.reason, row.normalized))


class ActorReplacementTests(TestCase):
    """ADR-0108: the person who set a job up left or lost CEO/Leader rights; the job keeps running as another
    person who set this Team up and still holds them. ERP decides each time; nobody new gets rights."""

    def setUp(self):
        from .models import CampaignConnection, CampaignSchedule, CpqcPolicy
        self.team, self.gone, self.leader = uuid4(), uuid4(), uuid4()
        connection = CampaignConnection.objects.create(team_uuid=self.team, source_id='team-0123456789ab', source_revision='d' * 64)
        CampaignSchedule.objects.create(connection=connection, actor_uuid=self.gone, enabled=True)
        CpqcPolicy.objects.create(team_uuid=self.team, actor_uuid=self.leader, date_from='2026-11-01', date_to='2026-11-30',
                                  rules={'mode': 'vit_only', 'campaigns': [], 'accounts': []}, evidence='x', baseline='x')

    def fetch_allowing(self, *allowed):
        calls = []
        def fetch(actor, team):
            calls.append(str(actor))
            if str(actor) not in {str(a) for a in allowed}:
                raise PermissionError('ERP refused')
            return {'employee_uuid': str(actor), 'role': 'leader', 'teams': [{'uuid': str(team)}]}
        return fetch, calls

    def test_still_allowed_person_runs_with_one_call(self):
        from .automation_context import team_automation
        fetch, calls = self.fetch_allowing(self.gone)
        self.assertEqual(team_automation(self.gone, self.team, fetch=fetch)['employee_uuid'], str(self.gone))
        self.assertEqual(calls, [str(self.gone)])

    def test_person_who_lost_rights_is_replaced_by_one_who_set_the_team_up(self):
        from .automation_context import team_automation
        fetch, calls = self.fetch_allowing(self.leader)
        self.assertEqual(team_automation(self.gone, self.team, fetch=fetch)['employee_uuid'], str(self.leader))
        self.assertEqual(calls, [str(self.gone), str(self.leader)])

    def test_nobody_with_rights_still_fails(self):
        from .automation_context import team_automation
        fetch, _ = self.fetch_allowing()
        with self.assertRaises(PermissionError):
            team_automation(self.gone, self.team, fetch=fetch)
        outsider = uuid4()  # a person who never set this Team up is never tried
        fetch, calls = self.fetch_allowing(outsider)
        with self.assertRaises(PermissionError):
            team_automation(self.gone, self.team, fetch=fetch)
        self.assertNotIn(str(outsider), calls)
