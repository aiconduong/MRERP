"""26/11/2026 simulation (tests only): what the GG table of a split Team shows in December / January when
someone joins or leaves. The roster comes from ERP (current staff) plus anyone with Google cost in the period."""
from datetime import date
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone

from .models import AdsCodeAlias, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsSync
from .test_ads_units import split_context


class RosterMonthTests(TestCase):
    def setUp(self):
        self.ctx, self.team, self.other, self.fb, self.gg, self.test, self.lead = split_context()
        self.ctx['former_employees'] = []
        connection = GoogleAdsConnection.objects.create(team_uuid=self.team, source_id='gteam-0123456789ab', source_revision='r' * 64, mcc_id='1234567890')
        self.account = GoogleAdsAccount.objects.create(connection=connection, customer_id='2222222222', name='MRE COM - B1',
                                                       currency='USD', timezone='Asia/Manila')
        GoogleAdsSync.objects.create(account=self.account, kind='backfill', date_from=date(2026, 11, 1), date_to=date(2027, 1, 31),
                                     state='ok', started_at=timezone.now(), finished_at=timezone.now())
        self.new, self.leaver = str(uuid4()), str(uuid4())
        AdsCodeAlias.objects.create(team_uuid=self.team, code='GG1', employee_uuid=self.gg, created_by=uuid4())

    def staff(self, uuid, code, name, joined_on=None):
        person = {'uuid': uuid, 'code': code, 'name': name, 'job_title': 'Ads Google', 'rank': 'staff', 'team_uuid': self.team,
                  'joined_on': joined_on}
        self.ctx['employees'].append(person)
        return person

    def leave(self, person, day):
        self.ctx['employees'].remove(person)
        self.ctx['former_employees'].append({**person, 'status': 'terminated', 'left_on': day})

    def spend(self, code, day, usd):
        GoogleAdsCampaignDay.objects.create(account=self.account, campaign_id=f'{code}{day}', name=f'{code} - VIT - OATS', status='ENABLED',
                                            date=day, cost_micros=usd * 1_000_000, currency='USD', source_revision='r' * 64, fetched_at=timezone.now())

    def table(self, start, end):
        from . import cpqc
        self.ctx['performance_employees'] = list(self.ctx['employees'])
        with patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            result = cpqc._report_cpqc({'team': self.team, 'from': start, 'to': end, 'unit': 'GG'}, {**self.ctx, 'role': 'leader'})
        return {p['employee_uuid']: p['name'] for p in result['groups']['employee_uuid']}, result

    def test_new_person_joined_in_december_is_not_listed_in_november(self):
        self.staff(self.new, 'NEW1', 'Người mới', joined_on='2026-12-01')
        AdsCodeAlias.objects.create(team_uuid=self.team, code='NEWA', employee_uuid=self.new, created_by=uuid4())
        self.spend('NEWA', date(2026, 12, 10), 5)
        self.assertIn(self.new, self.table('2026-12-01', '2026-12-31')[0])
        self.assertIn(self.new, self.table('2026-12-01', '2026-12-01')[0])  # the join day itself lists them
        self.assertNotIn(self.new, self.table('2026-11-01', '2026-11-30')[0])

    def test_without_a_join_day_the_person_stays_in_every_month(self):
        self.staff(self.new, 'NEW1', 'Người mới')
        self.assertIn(self.new, self.table('2026-11-01', '2026-11-30')[0])

    def test_wrong_join_day_never_hides_money(self):
        """Join day typed as December, but the person has Google cost / Webcake sales in November: the row stays."""
        self.staff(self.new, 'NEW1', 'Người mới', joined_on='2026-12-01')
        AdsCodeAlias.objects.create(team_uuid=self.team, code='NEWA', employee_uuid=self.new, created_by=uuid4())
        self.spend('NEWA', date(2026, 11, 20), 3)
        self.assertIn(self.new, self.table('2026-11-01', '2026-11-30')[0])

    def test_wrong_join_day_keeps_webcake_sales(self):
        from . import sheet_metrics
        from .models import WebcakeReportOrder
        self.staff(self.new, 'NEW1', 'Người mới', joined_on='2026-12-01')
        self.ctx['performance_employees'] = list(self.ctx['employees'])
        with patch.object(WebcakeReportOrder.objects, 'filter') as orders:
            orders.return_value.values_list.return_value = [self.new]
            result = sheet_metrics.report_sheet({'team': self.team, 'from': '2026-11-01', 'to': '2026-11-30'}, self.ctx, False)
        self.assertIn(self.new, {p['employee_uuid'] for p in result['groups']['employee_uuid']})

    def test_person_leaving_in_december_then_january(self):
        person = self.staff(self.leaver, 'OUT1', 'Người nghỉ')
        AdsCodeAlias.objects.create(team_uuid=self.team, code='OUTA', employee_uuid=self.leaver, created_by=uuid4())
        self.spend('OUTA', date(2026, 12, 5), 7)
        self.leave(person, '2026-12-10')
        dec, _ = self.table('2026-12-01', '2026-12-31')
        jan, _ = self.table('2027-01-01', '2027-01-31')
        nov, _ = self.table('2026-11-01', '2026-11-30')
        self.assertNotIn(self.leaver, nov)  # known: no Google cost in November -> the row (and its Webcake sales) is not listed
        self.assertIn('đã nghỉ 10/12', dec.get(self.leaver, ''))
        self.assertNotIn(self.leaver, jan)
