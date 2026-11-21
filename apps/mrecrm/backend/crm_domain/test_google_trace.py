"""ADR-0096: the CPQC detail of a GG unit cell lists the stored Google campaigns (user 21/11/2026)."""
from datetime import date, datetime
from decimal import Decimal
from uuid import uuid4
from zoneinfo import ZoneInfo

from types import SimpleNamespace
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate

from .cpqc import TraceView
from .models import CpqcPolicy, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsSync, SalesExchangeRate
from .test_ads_units import split_context

VN = ZoneInfo('Asia/Ho_Chi_Minh')
GOOD = 'DONGNT - VIT - ANTI-RUST PAINT - 18/11 - VD1'


class GoogleTraceTests(TestCase):
    def setUp(self):
        self.ctx, self.team, self.other, self.fb, self.gg, self.test, self.lead = split_context()
        for person in self.ctx['employees']:
            if person['uuid'] == self.gg:
                person['code'] = 'DONGNT'
        connection = GoogleAdsConnection.objects.create(team_uuid=self.team, source_id='gteam-0123456789ab', source_revision='r' * 64, mcc_id='1234567890')
        self.account = GoogleAdsAccount.objects.create(connection=connection, customer_id='2222222222', name='MRE COM - B1', currency='USD', timezone='Asia/Manila')
        CpqcPolicy.objects.create(team_uuid=self.team, actor_uuid=uuid4(), date_from=date(2026, 11, 1), date_to=date(2026, 11, 30),
            rules={'accounts': [], 'mode': 'vit_only', 'campaigns': []}, evidence='qa', baseline='x', committed_at=timezone.now())
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', usd_rate=25000)
        finished = datetime(2026, 11, 21, 10, 3, tzinfo=VN)
        GoogleAdsSync.objects.create(account=self.account, kind='schedule', state='ok', date_from=date(2026, 11, 21), date_to=date(2026, 11, 21), started_at=finished, finished_at=finished)
        for cid, name, micros in (('9', GOOD, 12_500_000), ('8', 'DONGNT - TEST - GLUE', 1_000_000), ('7', 'DONGNT - VIT - ZERO', 0)):
            GoogleAdsCampaignDay.objects.create(account=self.account, campaign_id=cid, name=name, date=date(2026, 11, 21), cost_micros=micros,
                                                currency='USD', source_revision='a' * 64, fetched_at=finished)

    def trace(self, ctx=None, **query):
        request = APIRequestFactory().get('/api/v1/crm/cpqc/trace/', {'team': self.team, 'employee': self.gg, 'date': '2026-11-21', **query})
        force_authenticate(request, user=SimpleNamespace(is_authenticated=True), token=ctx or self.ctx)
        return TraceView.as_view()(request)

    def test_gg_cell_lists_google_campaigns_with_the_gg_rate(self):
        response = self.trace(unit='GG')
        self.assertEqual(response.status_code, 200)
        data = response.data
        self.assertEqual(data['source'], 'google')
        self.assertEqual([r['campaign_id'] for r in data['rows']], ['9'])  # TEST and zero spend left out, as in the table
        self.assertEqual(Decimal(data['rows'][0]['amount']), Decimal('312500'))
        self.assertEqual(Decimal(data['calculation']['ad_cost']), Decimal('312500'))
        self.assertEqual((data['source_status']['published'], data['source_status']['expected']), (1, 1))
        self.assertIsNotNone(data['source_status']['last_fetched_at'])
        self.assertFalse(data['can_refresh'])

    def test_closed_accounts_are_not_counted_unless_read(self):
        conn = self.account.connection
        GoogleAdsAccount.objects.create(connection=conn, customer_id='3333333333', name='Đã đóng', currency='USD', status='CANCELED')
        GoogleAdsAccount.objects.create(connection=conn, customer_id='4444444444', name='Chưa đọc', currency='USD', status='ENABLED')
        status = self.trace(unit='GG').data['source_status']
        self.assertEqual((status['published'], status['expected']), (1, 2))  # the closed one is left out

    def test_google_account_filter_and_outside_account(self):
        self.assertEqual(self.trace(unit='GG', account=str(self.account.pk)).data['count'], 1)
        self.assertEqual(self.trace(unit='GG', account=str(uuid4())).status_code, 403)

    def test_ads_google_staff_is_forced_to_gg_and_sees_only_own_cell(self):
        ctx = {**self.ctx, 'role': 'ads', 'team_read_access': False, 'employee_uuid': self.gg, 'unit_scope': {self.team: 'GG'}}
        self.assertEqual(self.trace(ctx).data['source'], 'google')  # no unit sent: forced to their own unit
        self.assertEqual(self.trace(ctx, employee=self.fb).status_code, 403)
        fb_ctx = {**self.ctx, 'role': 'ads', 'team_read_access': False, 'employee_uuid': self.fb, 'unit_scope': {self.team: 'FB'}}
        self.assertEqual(self.trace(fb_ctx, unit='GG', employee=self.fb).status_code, 403)

    def test_former_person_keeps_the_detail_of_days_they_ran(self):
        gone = {'uuid': str(uuid4()), 'code': 'KHANHDN', 'name': 'Khánh', 'team_uuid': self.team, 'left_on': '2026-11-30'}
        ctx = {**self.ctx, 'former_employees': [gone]}
        GoogleAdsCampaignDay.objects.create(account=self.account, campaign_id='5', name='KHANHDN - VIT - BOARD', date=date(2026, 11, 21),
                                            cost_micros=2_000_000, currency='USD', source_revision='a' * 64, fetched_at=timezone.now())
        data = self.trace(ctx, unit='GG', employee=gone['uuid']).data
        self.assertEqual([r['campaign_id'] for r in data['rows']], ['5'])
        self.assertEqual(self.trace(ctx, employee=gone['uuid']).status_code, 403)  # not a GG cell: Facebook rules apply

    def test_other_team_and_invalid_unit_are_refused(self):
        self.assertEqual(self.trace(unit='GG', team=self.other).status_code, 400)  # EDU has no GG unit
        self.assertEqual(self.trace(unit='GG', page='0').status_code, 400)
