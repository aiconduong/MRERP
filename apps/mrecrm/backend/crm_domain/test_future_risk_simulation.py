"""25/11/2026: simulations of incidents that can happen later (tests only, no product change).

Each test states what the system does today, so a surprise shows up as a failing test instead of in a report.
"""
from datetime import date, timedelta
from decimal import Decimal
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.utils import timezone

from . import google_cost, google_sync
from .google_ads import ReaderError
from .models import GoogleAdsAccount, GoogleAdsSync, SalesExchangeRate, WebcakeReportOrder, WebcakeWebhookInbox
from . import test_google_sync as google_base, test_webcake_rejections as pull_base, test_webcake_webhook as webhook_base

GOOD, at, A = google_base.GOOD, google_base.at, pull_base.A

VN = ZoneInfo('Asia/Ho_Chi_Minh')


class LateWebcakeDeliveryTests(webhook_base.WebhookTests):
    """Like 25/11 morning: Webcake sends orders 1–2 hours late, sometimes after midnight."""
    def setUp(self):
        super().setUp()
        self.c['source_timezone'] = 'Asia/Ho_Chi_Minh'
        self.c['report_webhook']['source_timezone'] = 'Asia/Ho_Chi_Minh'

    def test_order_made_before_midnight_and_sent_after_counts_on_its_own_day(self):
        yesterday = timezone.now().astimezone(VN).date() - timedelta(days=1)
        self.assertEqual(self.send(inserted_at=f'{yesterday}T23:59:00').status_code, 202)
        self.process()
        order = WebcakeReportOrder.objects.get()
        self.assertEqual((order.state, order.date), ('accepted', yesterday))

    def test_late_resend_of_the_same_order_after_two_hours_is_one_order(self):
        early = (timezone.now() - timedelta(hours=2)).astimezone(VN).replace(tzinfo=None).isoformat(timespec='seconds')
        self.send(inserted_at=early); self.process()
        self.send(inserted_at=early); self.send(inserted_at=early); self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)
        self.assertEqual(WebcakeWebhookInbox.objects.get().receive_count, 3)


class PausedPullRiskTests(pull_base.PullPauseTests):
    """A pull left paused for days, or a read key changed while it is paused."""
    def test_resume_after_the_read_key_changed_is_refused(self):
        run = self.make_run(['101'], state='paused', rows=['99'])
        with patch('crm_domain.webcake_history.history_config', return_value=self.key), \
                patch('crm_domain.webcake_history.revision', return_value='changed'):
            r = self.client.post('/api/v1/crm/webcake/manage/history/', {'team_uuid': A, 'action': 'resume', 'run_uuid': str(run.pk)}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('Kết nối đã thay đổi', str(r.data))
        run.refresh_from_db()
        self.assertEqual(run.state, 'paused')

    def test_old_paused_pull_keeps_blocking_until_someone_resumes(self):
        run = self.make_run(['101'], state='paused', rows=['99'])
        type(run).objects.filter(pk=run.pk).update(created_at=timezone.now() - timedelta(days=5))
        with patch('crm_domain.webcake_history.history_config', return_value=self.key):
            self.assertEqual(self.pull(['102']).status_code, 400)
        self.assertTrue(self.get().data['pull']['paused'])


class GoogleAccountRiskTests(google_base.GoogleCostTests):
    def failing_reader(self, refused):
        original = self.reader.read

        def read(source, operation, **q):
            if q['account'] in refused:
                self.reader.calls.append((q['account'], q['from'], q['to']))
                raise ReaderError('permission')
            return original(source, operation, **q)
        return read

    def test_suspended_account_never_read_marks_the_day_incomplete(self):
        """SUSPENDED is not treated as closed: if it was never read, the GG day stays 'thiếu' (known risk)."""
        GoogleAdsAccount.objects.create(connection=self.connection, customer_id='4444444444', name='MRE COM - SUSP',
                                        currency='USD', timezone='Asia/Manila', status='SUSPENDED')
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', usd_rate=25000)
        self.reader.cost = {('2026-11-19', '9', GOOD): 10_000_000}
        with patch('crm_domain.google_ads.read', side_effect=self.failing_reader({'4444444444'})):
            google_sync.tick(at(19, 9, 5))
        self.assertTrue(GoogleAdsSync.objects.filter(account__customer_id='4444444444', state='error').exists())
        costs, issues, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        cell = costs[(self.gg, '2026-11-19')]
        self.assertEqual(Decimal(cell['ad_cost']), Decimal('250000'))  # the money that was read still shows
        self.assertFalse(cell['cost_complete'])
        self.assertTrue(any('lượt đọc Google' in i for i in issues))

    def test_suspended_account_read_once_keeps_its_money_and_later_failures_do_not_erase_it(self):
        susp = GoogleAdsAccount.objects.create(connection=self.connection, customer_id='4444444444', name='MRE COM - SUSP',
                                               currency='USD', timezone='Asia/Manila')
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', usd_rate=25000)
        self.reader.cost = {('2026-11-19', '9', GOOD): 10_000_000}
        google_sync.tick(at(19, 9, 5))
        GoogleAdsAccount.objects.filter(pk=susp.pk).update(status='SUSPENDED')
        with patch('crm_domain.google_ads.read', side_effect=self.failing_reader({'4444444444'})):
            google_sync.tick(at(19, 10, 5))
        costs, _, _, _ = google_cost.converted(self.ctx, self.team, date(2026, 11, 19), date(2026, 11, 19), self.ctx['employees'])
        self.assertEqual(Decimal(costs[(self.gg, '2026-11-19')]['ad_cost']), Decimal('500000'))  # both accounts' reads kept

    def test_account_added_to_mcc_but_not_refreshed_is_not_read(self):
        """The account list changes only on 'Làm mới': CRM cannot know about a new account before that."""
        self.read_day({('2026-11-19', '9', GOOD): 10_000_000})
        self.assertEqual({c[0] for c in self.reader.calls}, {'2222222222'})

    def test_december_without_a_box_carries_novembers_gg_rate(self):
        SalesExchangeRate.objects.create(team_uuid=self.team, unit='GG', month='2026-11', usd_rate=25000)
        from .sales_amount import rate_config
        self.assertEqual(Decimal(str(rate_config(self.team, '2026-12', 'GG')['usd_rate'])), Decimal('25000'))


from . import test_ads_codes as ads_codes_base


class FormerPersonNextMonthTests(ads_codes_base.FormerPeopleTests):
    """User 26/11/2026: is Đào Ngọc Khánh (left 19/11, last spend 14/11) dropped from the GG table of December?"""
    def gg_rows(self, start, end):
        from . import cpqc
        def sheet(params, ctx, details=True):
            return {'groups': {'employee_uuid': [], 'employee_date': []}}
        with patch('crm_domain.identity.fetch_context', side_effect=lambda request: self.ctx), patch.object(cpqc, 'report_sheet', sheet), \
                patch('crm_domain.webcake_reporting.apply_report_sales', side_effect=lambda r, *a, **k: r), \
                patch('crm_domain.sheet_history.apply', side_effect=lambda r, *a, **k: r):
            result = cpqc._report_cpqc({'team': self.team, 'from': start, 'to': end, 'unit': 'GG'}, {**self.ctx, 'role': 'leader'})
        return result

    def test_december_without_spend_does_not_list_the_former_person(self):
        self.ctx['former_employees'][0]['left_on'] = '2026-11-19'
        names = {p['employee_uuid'] for p in self.gg_rows('2026-12-01', '2026-12-05')['groups']['employee_uuid']}
        self.assertNotIn(self.gone, names)
        names = {p['employee_uuid'] for p in self.gg_rows('2026-11-19', '2026-11-19')['groups']['employee_uuid']}
        self.assertIn(self.gone, names)  # November still shows the days they ran

    def test_december_spend_on_the_old_code_keeps_the_row_and_warns(self):
        from .models import GoogleAdsCampaignDay, GoogleAdsSync
        self.ctx['former_employees'][0]['left_on'] = '2026-11-19'
        GoogleAdsSync.objects.create(account=self.account, kind='schedule', date_from=date(2026, 12, 1), date_to=date(2026, 12, 2),
                                     state='ok', started_at=timezone.now(), finished_at=timezone.now())
        GoogleAdsCampaignDay.objects.create(account=self.account, campaign_id='9', name='KHANHDN - VIT - OATS', status='ENABLED',
                                            date=date(2026, 12, 2), cost_micros=5_000_000, currency='USD', source_revision='r' * 64,
                                            fetched_at=timezone.now())
        result = self.gg_rows('2026-12-01', '2026-12-02')
        names = {p['employee_uuid']: p['name'] for p in result['groups']['employee_uuid']}
        self.assertIn('đã nghỉ 19/11', names.get(self.gone, ''))
        self.assertTrue(any('sau ngày nghỉ' in i for i in result['issues']))
