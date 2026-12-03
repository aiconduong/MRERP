"""ADR-0126 (user 03/12/2026): the Sheet tab lists each Sheet's problems, the orders on one side only and why the
sales differ. Read only; the tasks work with no Sheet at all."""
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone

from . import sheet_backfill as sb
from .models import CampaignAccount, CampaignConnection, WebcakeWebhookInbox
from . import test_sheet_backfill as base
from .test_sheet_backfill import LINK, vn


class SheetHealthTests(TestCase):
    send, post, setUpBase = base.SheetBackfillTests.send, base.SheetBackfillTests.post, base.SheetBackfillTests.setUpBase
    row, add_sheet = base.SheetBackfillTests.row, base.SheetBackfillTests.add_sheet

    def setUp(self):
        base.SheetBackfillTests.setUp(self)
        cache.clear()
        self.addCleanup(cache.clear)
        self.health_url = self.sheet_url + 'health/'

    def health(self, month=None):
        cache.clear()
        r = self.client.get(self.health_url, {'team': self.team, **({'month': month} if month else {})})
        self.assertEqual(r.status_code, 200, getattr(r, 'data', r))
        return r.data

    def accept_all(self):
        from .webcake_webhook import process_pending
        WebcakeWebhookInbox.objects.update(next_attempt_at=timezone.now() - timedelta(seconds=1))
        with patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            process_pending(self.c)

    def pending(self, reason, code, n=1):
        for _ in range(n):
            WebcakeWebhookInbox.objects.create(
                organization_id=self.anchor.organization_id, page_id=uuid4(), display_id=str(uuid4())[:8], team_uuid=self.team,
                state='pending', reason=reason, attribution={'radio_code': code}, source_day=timezone.localdate(),
                last_received_at=timezone.now(), payload_hash='x' * 64, config_hash='y' * 64)

    def test_sheet_and_crm_are_paired_and_the_reasons_add_up_to_the_difference(self):
        at = timezone.now() - timedelta(minutes=45)
        both = self.row(at, option='Buy Combo: 1 SketchUp Library USB + 1 Book = 1699 PHP, Free Shipping')
        never = self.row(at - timedelta(minutes=10), phone='639171110077', code='THANHNN')
        self.sheet_rows = [both]
        self.add_sheet(); sb.auto_backfill(); self.accept_all()
        self.sheet_rows.append(never)  # a row the CRM never received (written to the Sheet after the last backfill)
        # An order Webcake sent that is not in the Sheet.
        self.payload['fields']['radio']['ads'] = 'QA_A'
        self.payload['phone_number'] = '639171110099'
        self.payload['inserted_at'] = vn(at - timedelta(minutes=20))
        self.assertEqual(self.send(self.shared).status_code, 202)
        self.accept_all()
        data = self.health(at.astimezone(sb.ZONE).strftime('%Y-%m'))['orders']
        c = data['compare']
        self.assertEqual((c['sheet_orders'], c['crm_orders']), (2, 2))
        self.assertEqual((c['sheet_only_count'], c['crm_only_count']), (1, 1))
        self.assertEqual(c['sheet_only'][0]['why'], 'not_received')
        self.assertEqual(c['sheet_only'][0]['code'], 'THANHNN')
        self.assertNotIn('0171110077', str(c))  # the phone is masked
        self.assertEqual(sum(Decimal(r['amount']) for r in c['reasons']), Decimal(c['difference']))
        self.assertEqual(c['reasons'][0]['kind'], 'rate')
        self.assertIn('Không phải lý do', c['reasons'][0]['detail'])
        self.assertEqual([x['title'] for x in data['sources']], ['T12 EDU'])
        self.assertEqual(data['sheet']['error'], '')

    def test_tasks_need_no_sheet(self):
        """User 03/12: "phải tính luôn trường hợp tương lai công ty không dùng sheet nữa"."""
        self.pending('employee_left_before_order', 'MANHLC', 2)
        self.pending('conflicting_ads_code', 'QA_A', 3)
        self.pending('unknown_or_ambiguous_ads_code', 'BHANH', 4)
        data = self.health()
        tasks = {t['kind']: t for t in data['orders']['tasks']}
        self.assertEqual(tasks['left']['code'], 'MANHLC')
        self.assertEqual(tasks['left']['orders'], 2)
        self.assertEqual(tasks['mismatch']['orders'], 3)
        self.assertEqual(tasks['unowned_codes']['codes'][0], {'code': 'BHANH', 'orders': 4, 'amount': '0'})
        self.assertEqual(data['orders']['sources'], [])
        self.assertIsNone(data['orders']['compare'])
        self.assertIsNone(data['costs']['missing_accounts'])

    def test_a_sheet_google_cannot_read_still_shows_the_tasks(self):
        from rest_framework.exceptions import ValidationError
        self.sheet_rows = [self.row(timezone.now() - timedelta(minutes=45))]
        self.add_sheet()
        self.pending('conflicting_ads_code', 'QA_A')
        with patch('crm_domain.sheet_backfill.read_sheet', side_effect=ValidationError({'code': 'sheet_api_disabled'})):
            data = self.health()['orders']
        self.assertEqual(data['sheet']['error'], 'sheet_api_disabled')
        self.assertIn('Sheets API', data['sheet']['error_text'])
        self.assertIsNone(data['compare'])
        self.assertEqual([t['kind'] for t in data['tasks']], ['mismatch'])

    def test_ad_accounts_in_the_cost_sheet_that_the_crm_does_not_read(self):
        conn = CampaignConnection.objects.create(team_uuid=self.team)
        CampaignAccount.objects.create(connection=conn, account_id='act_111111111111111', name='EDU 1', currency='USD', timezone='UTC')
        CampaignAccount.objects.create(connection=conn, account_id='act_333333333333333', name='EDU 3', currency='USD',
                                       timezone='UTC', available=False)
        self.sheet_rows = [['Ngày', 'Tài khoản', 'Chi phí'], ['01/12', 'act_111111111111111', '10'],
                           ['01/12', '222222222222222', '5'], ['01/12', 'act_333333333333333', '3'], ['01/12', '482-119-7730', '7']]
        r = self.client.post(self.sheet_url, {'team': self.team, 'link': LINK.replace('gid=0', 'gid=7'), 'kind': 'costs'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        missing = self.health()['costs']['missing_accounts']
        self.assertEqual([(m['id'], m['why']) for m in missing],
                         [('act_222222222222222', 'not_added'), ('act_333333333333333', 'removed'), ('482-119-7730', 'not_seen')])

    def test_only_people_of_the_connection_screen_see_it(self):
        self.ctx['role'] = 'ads'
        self.assertEqual(self.client.get(self.health_url, {'team': self.team}).status_code, 403)
        self.ctx['role'] = 'leader'
        self.assertEqual(self.client.get(self.health_url, {'team': str(uuid4())}).status_code, 403)

    def test_nothing_is_written(self):
        self.sheet_rows = [self.row(timezone.now() - timedelta(minutes=45), code='THANHNN')]
        self.add_sheet()
        before = WebcakeWebhookInbox.objects.count()
        self.health()
        self.assertEqual(WebcakeWebhookInbox.objects.count(), before)
