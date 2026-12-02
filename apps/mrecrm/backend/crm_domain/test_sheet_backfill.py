"""ADR-0119 (user 01/12/2026): "các đơn đã nằm trong sheet nhưng CRM không nhận được (lỗi, bị từ chối, chưa gắn
webhook) đều phải được cộng tự động doanh số và ghi nhận đơn cho nhân sự đó"."""
import os
from copy import deepcopy
from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone

from . import sheet_backfill as sb
from . import test_webcake_teams as fixtures
from .models import (Audit, WebcakeConnectedPage, WebcakeEmployeeConnection, WebcakeHistoryRun, WebcakeSheetSource,
                     WebcakeWebhookInbox)

SHEET = '1dSvudM6wxB7I5IcKQElebYa4TQE7De39hWU2JkgBbA8'
LINK = f'https://docs.google.com/spreadsheets/d/{SHEET}/edit?pli=1&gid=0#gid=0'
URL = 'https://www.hdglab1137.online/Usb-Sketchup?utm_source=QA_A-VIT-SKETCHUP+LIBRARY+USB-30.11'


def vn(dt):
    return dt.astimezone(sb.ZONE).strftime('%Y-%m-%d %H:%M:%S')


class SheetBackfillTests(TestCase):
    """A Team with its receiving key and the Ads attribution switch on (the "Tự đọc đơn" tests these borrowed from
    were removed with that feature on 02/12/2026)."""
    send, post, setUpBase = fixtures.TeamReceiverTests.send, fixtures.TeamReceiverTests.post, fixtures.TeamReceiverTests.setUpBase

    def setUp(self):
        fixtures.TeamReceiverTests.setUp(self)
        self.addCleanup(patch.stopall)
        patch('crm_domain.webcake_history.context', return_value=self.ctx).start()
        patch.dict(os.environ, {'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}).start()
        policy = deepcopy(self.anchor.policy); policy['team_receiver'] = True
        self.receiver = WebcakeEmployeeConnection.objects.create(key_digest='r' * 64, organization_id=self.anchor.organization_id,
                                                                 team_uuid=self.team, employee_uuid=None, policy=policy)
        self.sheet_rows = []
        patch('crm_domain.sheet_backfill.read_sheet', side_effect=lambda team, sid, gid: {'title': 'T12 EDU', 'rows': self.sheet_rows}).start()
        patch('crm_domain.sheet_backfill.google_source', return_value=('gteam-0123456789ab', 'crm-reader@x.iam.gserviceaccount.com')).start()
        self.sheet_url = self.base + 'sheets/'

    def row(self, at, phone='639171110050', code='QA_A', option='Buy Combo 2 Books = 1199 PHP + Freeship', url=URL):
        return [vn(at), 'QA Khách', phone, 'Purok 1', 'Rizal', 'Tanay', 'Sampaloc', '63', option, 'SKETCHUP LIBRARY USB',
                code, phone, url]

    def add_sheet(self):
        r = self.client.post(self.sheet_url, {'team': self.team, 'link': LINK}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        return WebcakeSheetSource.objects.get()

    def test_a_sheet_order_the_crm_never_received_is_added_for_the_person_of_its_ads_code(self):
        at = timezone.now() - timedelta(minutes=45)
        self.sheet_rows = [['Thời gian', 'Tên'], self.row(at)]
        src = self.add_sheet()
        self.assertEqual((src.gid, src.title, src.rows_seen), ('0', 'T12 EDU', 1))
        self.assertTrue(sb.auto_backfill())
        receipt = WebcakeWebhookInbox.objects.get()
        self.assertTrue(receipt.last_trace_id.startswith('sheet-'))
        self.assertEqual(receipt.payload['fields']['radio']['ads'], 'QA_A')
        self.assertEqual(receipt.payload['company_sheet']['spreadsheet_id'], SHEET)
        self.assertIsNotNone(receipt.next_attempt_at)  # then the normal webhook rules (code -> person, price)
        page = WebcakeConnectedPage.objects.get(pk=receipt.page_id)
        self.assertEqual(page.connection_id, self.receiver.pk)  # joins the Team key like a new Webcake page
        src.refresh_from_db()
        self.assertEqual((src.added_today, src.last_error), (1, ''))
        self.assertFalse(WebcakeHistoryRun.objects.exclude(state='sheet').exists())
        # Next round: the same row is the CRM's own order now, never added twice.
        with patch('crm_domain.sheet_backfill.EVERY', timedelta(0)):
            self.assertTrue(sb.auto_backfill())
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 1)

    def test_the_added_order_counts_for_the_person_with_the_price_of_the_chosen_option(self):
        """TRUNGHM 01/12 (#59633): combo chosen on the form = 1699 PHP, the code on the form owns the sale."""
        from .models import Order
        from .webcake_webhook import process_pending
        self.sheet_rows = [self.row(timezone.now() - timedelta(minutes=45),
                                    option='Buy Combo: 1 SketchUp Library USB + 1 Book = 1699 PHP, Free Shipping')]
        self.add_sheet(); sb.auto_backfill()
        receipt = WebcakeWebhookInbox.objects.get()
        receipt.next_attempt_at = timezone.now() - timedelta(seconds=1); receipt.save()
        with patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            process_pending(self.c)
        receipt.refresh_from_db()
        self.assertEqual(receipt.state, 'accepted', receipt.reason)
        order = Order.objects.get()
        self.assertEqual(str(order.employee_uuid), self.owner['uuid'])
        self.assertEqual(order.webcake_report.amount, 1699)
        from .views import payload as order_payload
        self.assertEqual(order_payload(order, self.ctx)['source_platform'], 'Sheet')

    def test_the_skipped_number_of_an_added_order_leaves_the_list(self):
        from .webcake_rejections import gap_states
        at = timezone.now() - timedelta(minutes=45)
        self.sheet_rows = [self.row(at)]
        self.add_sheet(); sb.auto_backfill()
        receipt = WebcakeWebhookInbox.objects.get()
        gaps = [{'display_id': '59633', 'from': at - timedelta(seconds=30), 'to': at + timedelta(seconds=20), 'recovered_at': None, 'recovered_by': None},
                {'display_id': '59727', 'from': at + timedelta(hours=1), 'to': at + timedelta(hours=1, minutes=3), 'recovered_at': None, 'recovered_by': None}]
        gap_states(gaps, {receipt.organization_id}, self.team, receipt.source_day, {})
        self.assertEqual([(g['state'], g['state_label']) for g in gaps], [('sheet', 'Đã bổ sung từ Sheet'), ('missing', 'Chưa vào CRM')])

    def test_an_order_webcake_already_sent_is_not_added_again(self):
        self.payload['fields']['radio']['ads'] = 'QA_A'
        r = self.send(self.shared); self.assertEqual(r.status_code, 202, r.data)
        got = WebcakeWebhookInbox.objects.get()
        at = timezone.now() - timedelta(minutes=45)
        got.payload['inserted_at'] = vn(at); got.save()  # Webcake sends Vietnam time without a zone
        self.sheet_rows = [self.row(at + timedelta(seconds=1), phone=got.payload['phone_number'])]
        self.add_sheet(); sb.auto_backfill()
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 1)
        self.assertEqual(Audit.objects.get(action='sheet_backfill.read').after['outcome'], {'in_crm': 1})

    def test_the_last_30_minutes_wait_for_webcake(self):
        self.sheet_rows = [self.row(timezone.now() - timedelta(minutes=5))]
        self.add_sheet(); sb.auto_backfill()
        self.assertFalse(WebcakeWebhookInbox.objects.exists())

    def test_a_code_of_no_team_person_is_not_added(self):
        """Same rule as a Webcake order (THANHNN without an ERP profile stays as it is)."""
        self.sheet_rows = [self.row(timezone.now() - timedelta(minutes=45), code='THANHNN')]
        self.add_sheet(); sb.auto_backfill()
        self.assertFalse(WebcakeWebhookInbox.objects.exists())

    def test_link_is_checked_and_only_leaders_of_the_team_add_it(self):
        bad = self.client.post(self.sheet_url, {'team': self.team, 'link': 'https://example.com/x'}, format='json')
        self.assertEqual(bad.status_code, 400)
        self.sheet_rows = [['a', 'b', 'c']]
        layout = self.client.post(self.sheet_url, {'team': self.team, 'link': LINK}, format='json')
        self.assertEqual(layout.status_code, 400)
        self.assertIn('mẫu cột', str(layout.data))
        self.ctx['role'] = 'ads'
        self.sheet_rows = [self.row(timezone.now())]
        self.assertEqual(self.client.post(self.sheet_url, {'team': self.team, 'link': LINK}, format='json').status_code, 403)
        self.assertFalse(WebcakeSheetSource.objects.exists())

    def test_status_names_the_service_account_and_removal_keeps_orders(self):
        self.sheet_rows = [self.row(timezone.now() - timedelta(minutes=45))]
        src = self.add_sheet(); sb.auto_backfill()
        data = self.client.get(self.sheet_url, {'team': self.team}).data
        self.assertEqual(data['service_account'], 'crm-reader@x.iam.gserviceaccount.com')
        self.assertEqual(data['sources'][0]['added_today'], 1)
        r = self.client.delete(self.sheet_url + str(src.pk) + '/')
        self.assertEqual((r.status_code, r.data['sources']), (200, []))
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 1)

    def test_a_sheet_not_shared_is_reported_on_the_row(self):
        self.sheet_rows = [self.row(timezone.now() - timedelta(minutes=45))]
        src = self.add_sheet()
        from rest_framework.exceptions import ValidationError
        with patch('crm_domain.sheet_backfill.read_sheet', side_effect=ValidationError({'code': 'sheet_permission'})):
            sb.auto_backfill()
        src.refresh_from_db()
        self.assertEqual(src.last_error, 'sheet_permission')
        self.assertIn('Người xem', self.client.get(self.sheet_url, {'team': self.team}).data['sources'][0]['error'])



    def test_cost_sheet_is_saved_for_comparison_and_never_adds_orders(self):
        # User 02/12/2026: "cho nhập nhiều sheet như sheet đơn hàng, sheet chi phí"; a cost Sheet is only compared.
        self.sheet_rows = [['Ngày', 'Mã', 'Chi phí'], ['01/12', 'QA_A', '1.000.000']]
        r = self.client.post(self.sheet_url, {'team': self.team, 'link': LINK.replace('gid=0', 'gid=7'), 'kind': 'costs'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([(x['kind'], x['kind_label'], x['rows_seen']) for x in r.data['sources']], [('costs', 'Chi phí', 2)])
        self.assertFalse(sb.auto_backfill())  # never read for orders
        self.assertFalse(WebcakeWebhookInbox.objects.exists())
        bad = self.client.post(self.sheet_url, {'team': self.team, 'link': LINK, 'kind': 'other'}, format='json')
        self.assertEqual(bad.status_code, 400)

    def test_order_and_cost_sheets_side_by_side(self):
        self.sheet_rows = [self.row(timezone.now() - timedelta(minutes=45))]
        self.add_sheet()
        self.client.post(self.sheet_url, {'team': self.team, 'link': LINK.replace('gid=0', 'gid=7'), 'kind': 'costs'}, format='json')
        kinds = sorted(x['kind'] for x in self.client.get(self.sheet_url, {'team': self.team}).data['sources'])
        self.assertEqual(kinds, ['costs', 'orders'])

    def test_sheets_api_off_is_named(self):
        from rest_framework.exceptions import ValidationError
        with patch('crm_domain.sheet_backfill.read_sheet', side_effect=ValidationError({'code': 'sheet_api_disabled', 'detail': sb.ERRORS['sheet_api_disabled']})):
            r = self.client.post(self.sheet_url, {'team': self.team, 'link': LINK}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('Sheets API', str(r.data))

    def test_the_removed_screen_key_route_is_gone(self):
        self.assertEqual(self.client.get(self.base + 'sweep/', {'team': self.team}).status_code, 404)
