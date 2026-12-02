"""ADR-0109 simulation (user 26/11): "điền API vào LadiPage → nhận được số đơn + doanh số của từng nhân sự ứng với
từng page". Not a regular test (no test_ prefix); run it on purpose:

    CRM_DB_ENGINE=sqlite python manage.py test crm_domain.sim_ladipage -v 0

It plays a Leader who pasted the CRM URL + Team key into LadiPage (Tích hợp → API, header Authorization), then
customers submitting forms on 3 LadiPage pages, JSON and form-urlencoded, exactly as LadiPage posts them (system
fields link, message_time, ladi_form_id, IP, utm…). Everything goes through the real receiving URL, the real Team
key check and the real order rules. Synthetic data only.
"""
import json
from collections import defaultdict
from decimal import Decimal
from unittest.mock import patch
from urllib.parse import urlencode
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import test_webcake_teams as team_fixtures  # module import: its tests are not collected again
from .models import WebcakeConnectedPage, WebcakeReportOrder, WebcakeWebhookInbox

URL = '/api/v1/crm/webcake-test/receive/'
PAGES = {'den-ngu': 'https://denngu.mrecom.store/den-ngu-tre-em',
         'sofa': 'https://sofa-xinh.ladi.site/sofa-mini',
         'sach': 'https://sach.mrecom.store/combo-sach'}
REASONS = {'accepted': 'Đã ghi nhận', 'form_submitted': 'Đã ghi nhận', 'ads_code_missing_excluded': 'Loại: form thiếu mã Ads',
           'invalid_phone_auto_excluded': 'Loại: SĐT sai/giả', 'duplicate_auto_excluded': 'Loại: đơn lặp',
           'radio_identity_unverified': 'Giữ chờ: mã Ads chưa có trong Team', 'conflicting_ads_code': 'Giữ chờ: 2 mã Ads',
           'team_mapping_unavailable': 'Giữ chờ: giá chưa đọc được'}


class LadiPageSimulation(TestCase):
    setUpBase = team_fixtures.fixtures.ApiConfigurationTests.setUp  # used by TeamReceiverTests.setUp
    post = team_fixtures.fixtures.ApiConfigurationTests.post

    def setUp(self):
        team_fixtures.TeamReceiverTests.setUp(self)
        self.people = {}
        for code, name in (('LINHTX', 'Linh'), ('DUONG', 'Dương'), ('TULT', 'Tú')):
            person = {'uuid': str(uuid4()), 'team_uuid': self.team, 'code': code, 'name': name, 'webcake_eligible': True}
            self.ctx['employees'].append(person)
            self.people[code] = person
        self.ctx['performance_employees'] = self.ctx['employees']
        self.sent = []
        from .webcake_test import ZONE
        self.today = timezone.now().astimezone(ZONE).date()  # orders of today (the Team key's report window)

    def ladipage(self, page, ads, choice, phone, minute, form='json', name='Khách', utm=''):
        link = PAGES[page] + (('?' + utm) if utm else '')
        body = {'name': name, 'phone': phone, 'address': 'Số 1, Quận 1', 'ads': ads, 'goi_san_pham': choice,
                'link': link, 'message_time': f'{self.today:%d/%m/%Y} 00:{minute:02d}:00', 'ladi_form_id': 'FORM' + page.upper(),
                'IP': '203.0.113.7', 'user-agent': 'Mozilla/5.0', 'event_id': str(uuid4())}
        if utm:
            body.update(utm_source='facebook', utm_campaign='camp-' + ads)
        client = APIClient()
        with patch.dict('os.environ', {'CRM_ENV': 'test', 'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}):
            if form == 'json':
                r = client.post(URL, body, format='json', HTTP_AUTHORIZATION=self.shared)
            else:
                r = client.generic('POST', URL, urlencode(body), content_type='application/x-www-form-urlencoded',
                                   HTTP_AUTHORIZATION=self.shared)
        self.sent.append((page, ads or '(trống)', choice.split('=')[0].strip()[:22], phone, form, r.status_code))
        return r

    def process(self):
        from .webcake_webhook import process_pending
        with patch.dict('os.environ', {'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}), \
                patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            for _ in range(3):
                process_pending(self.c)

    def test_simulation(self):
        out = []
        p = out.append
        p('\n=== BƯỚC 1. Leader dán vào LadiPage (Tích hợp → Tài khoản liên kết → API) ===')
        p(f'API URL            : https://mrecom.vn{URL}  (chung với Webcake)')
        p('API content type   : application/json  (form-urlencoded cũng nhận)')
        p('API Request Header : {"Authorization": "Bearer ••••" }  (khóa Team, che 4 ký tự)')
        p('Khớp tên ô         : Họ tên→name · SĐT→phone · Mã Ads→ads · Gói sản phẩm→goi_san_pham')

        p('\n=== BƯỚC 2. Khách gửi form trên 3 page LadiPage ===')
        cases = [
            ('den-ngu', 'LINHTX', 'Buy 1 = 599 PHP + Free shipping', '09171000001', 1, 'json', 'utm_source=facebook&fbclid=abc'),
            ('den-ngu', 'LINHTX', 'Buy 2 = 1099 PHP + Free shipping', '09171000002', 2, 'form', ''),
            ('den-ngu', 'DUONG', 'Buy 1 = 599 PHP + Free shipping', '09171000003', 3, 'json', 'gclid=xyz'),
            ('sofa', 'DUONG', 'Combo 3 = 1599 PHP + 80 PHP Shipping', '09171000004', 4, 'json', ''),
            ('sofa', 'TULT', 'Buy 1 = 899 PHP + Free shipping', '09171000005', 5, 'form', ''),
            ('sofa', 'TULT', 'Buy 1 = 899 PHP + Free shipping', '09171000006', 6, 'json', ''),
            ('sach', 'LINHTX', 'Buy 3 Books = 1299 PHP + Free shipping', '09171000007', 7, 'json', ''),
            ('sach', 'TULT', 'Buy 1 Book = 499 PHP + 80 PHP Shipping', '09171000008', 8, 'json', ''),
            # what must NOT become money:
            ('sach', 'LINHTX', 'Buy 3 Books = 1299 PHP + Free shipping', '09171000007', 7, 'json', ''),   # LadiPage resend
            ('sofa', '', 'Buy 1 = 899 PHP + Free shipping', '09171000009', 9, 'json', ''),                 # empty Ads code
            ('den-ngu', 'MINH', 'Buy 1 = 599 PHP + Free shipping', '09171000010', 10, 'json', ''),         # code not in Team
            ('sofa', 'DUONG', 'Buy 1 = 899 PHP + Free shipping', '0999999999', 11, 'json', ''),            # fake phone
        ]
        for page, ads, choice, phone, minute, form, utm in cases:
            self.ladipage(page, ads, choice, phone, minute, form, utm=utm)
        p(f"{'Page':9} {'Mã Ads':8} {'Lựa chọn':23} {'Kiểu':5} HTTP")
        for page, ads, choice, phone, form, status in self.sent:
            p(f'{page:9} {ads:8} {choice:23} {form:5} {status}')

        p('\n=== BƯỚC 3. Không có Leader nào phải đăng ký page: CRM tự ghi nhận page vào khóa Team ===')
        for page in WebcakeConnectedPage.objects.filter(location__contains='mrecom.store').union(
                WebcakeConnectedPage.objects.filter(location__contains='ladi.site')):
            p(f'- {page.name}  (page_id {str(page.pk)[:8]}…)')

        self.process()

        p('\n=== BƯỚC 4. Kết quả từng lượt gửi ===')
        rows = list(WebcakeWebhookInbox.objects.order_by('received_at', 'display_id'))
        for r in rows:
            page = next(k for k, v in PAGES.items() if r.payload['location'].startswith(v))
            p(f"{page:9} {str((r.payload.get('fields') or {}).get('radio', {}).get('ads') or '(trống)'):8} "
              f"#{r.display_id[:6]}…  lần nhận {r.receive_count}  nền tảng {r.platform or '-':8}  → {REASONS.get(r.reason, r.reason)}")

        p('\n=== BƯỚC 5. Số đơn + doanh số của từng nhân sự theo từng page (đơn đã ghi nhận) ===')
        table = defaultdict(lambda: [0, Decimal(0)])
        by_code = {v['uuid']: k for k, v in self.people.items()}
        for order in WebcakeReportOrder.objects.filter(state='accepted').select_related('source', 'binding'):
            loc = order.source.details.get('location') or ''
            page = next((k for k, v in PAGES.items() if (order.source.page_name or '') in v or loc.startswith(v)), order.source.page_name)
            ship = Decimal(str((order.source.details.get('normalized') or {}).get('shipping') or 0))
            cell = table[(page, by_code.get(str(order.binding.employee_uuid), '?'))]
            cell[0] += 1
            cell[1] += order.amount + ship
        rate = Decimal('398')
        p(f"{'Page':9} {'Nhân sự':8} {'Số đơn':>6} {'Doanh số PHP':>13} {'Quy VND (×398)':>15}")
        total = [0, Decimal(0)]
        for (page, code), (count, money) in sorted(table.items()):
            p(f'{page:9} {code:8} {count:>6} {money:>13,.0f} {money * rate:>15,.0f}')
            total[0] += count; total[1] += money
        p(f"{'TỔNG':18} {total[0]:>6} {total[1]:>13,.0f} {total[1] * rate:>15,.0f}")
        p('(Báo cáo CRM tính 90% doanh số theo quy định công ty; bảng này là doanh số gốc.)')
        print('\n'.join(out))

        # The simulation is also a check: 8 real orders, 4 that must not count.
        self.assertEqual(total[0], 8, [(r.display_id, r.reason) for r in rows])
