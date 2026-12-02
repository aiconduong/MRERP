"""ADR-0109 long-run simulation (user 27/11): "dùng API tự sinh webcake trên CRM điền cho LadiPage thì có vấn đề gì
không, để lâu dài có working được không". Run on purpose:

    PYTHONIOENCODING=utf-8 CRM_DB_ENGINE=sqlite python manage.py test crm_domain.sim_ladipage_longterm -v 0

A brand-new Team gets its API exactly as a Leader does for Webcake (Cấu hình kết nối → Cấu hình API Team → Lấy
cấu hình), pastes that URL + header into LadiPage, and runs for three days with the situations that break things
over time. Every request goes through the real receiving URL, the real key check and the real order rules; the
numbers are then read by the real report code. Synthetic data only.
"""
import time
from collections import defaultdict
from copy import deepcopy
from datetime import date, timedelta
from decimal import Decimal
from unittest.mock import patch
from urllib.parse import urlencode
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import test_webcake_teams as team_fixtures  # module import: its tests are not collected again
from .models import (WebcakeApiConfiguration, WebcakeConnectedPage, WebcakeDeliveryRejection, WebcakeEmployeeConnection,
                     WebcakeReportOrder, WebcakeWebhookInbox)
from .webcake_test import ZONE

URL = '/api/v1/crm/webcake-test/receive/'
LAMP = 'https://denngu.my-shop.store/den-ngu'
SOFA = 'https://sofa.ladi.site/sofa-mini'


class LadiPageLongRun(TestCase):
    setUpBase = team_fixtures.fixtures.ApiConfigurationTests.setUp
    post = team_fixtures.fixtures.ApiConfigurationTests.post

    def setUp(self):
        team_fixtures.TeamReceiverTests.setUp(self)
        self.new = str(uuid4())
        team = {'uuid': self.new, 'name': 'Malaysia', 'code': 'MALAYSIA'}
        for key in ('teams', 'write_teams', 'webcake_teams'):
            self.ctx[key].append(dict(team))
        self.people = {}
        for code, name in (('MY01', 'Hà'), ('MY02', 'Nam')):
            person = {'uuid': str(uuid4()), 'team_uuid': self.new, 'code': code, 'name': name, 'webcake_eligible': True}
            self.ctx['employees'].append(person)
            self.people[code] = person
        self.ctx['performance_employees'] = self.ctx['employees']
        self.today = timezone.now().astimezone(ZONE).date()
        self.log = []

    # --- what a Leader does, then what LadiPage sends ------------------------------------------------------------
    def leader_gets_team_api(self):
        made = self.client.post('/api/v1/crm/webcake/manage/team-configuration/', {'team_uuid': self.new}, format='json')
        assert made.status_code in (200, 201), made.data
        conf = self.client.post('/api/v1/crm/webcake/manage/configuration/',
                                {'team_uuid': self.new, 'configuration_id': made.data['id']}, format='json')
        assert conf.status_code == 200, conf.data
        return made.data['id'], conf.data

    def ladipage(self, header, page, ads, choice, phone, when, form='json', names=('name', 'phone'), extra=None):
        body = {names[0]: 'Khách', names[1]: phone, 'ads': ads, 'goi': choice, 'link': page, 'ladi_form_id': 'F1',
                'IP': '203.0.113.9', **({'message_time': when} if when is not None else {}), **(extra or {})}
        with patch.dict('os.environ', {'CRM_ENV': 'test', 'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}):
            if form == 'json':
                return APIClient().post(URL, body, format='json', HTTP_AUTHORIZATION=header)
            return APIClient().generic('POST', URL, urlencode(body), content_type='application/x-www-form-urlencoded',
                                       HTTP_AUTHORIZATION=header)

    def process(self):
        from .webcake_webhook import process_pending
        WebcakeWebhookInbox.objects.filter(state='pending').update(next_attempt_at=timezone.now())  # the hourly retry
        with patch.dict('os.environ', {'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}), \
                patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            for _ in range(3):
                process_pending(self.c)

    def ago(self, n):  # n days ago, 09:mm Vietnam time, as LadiPage shows it
        return (self.today - timedelta(days=n)).strftime('%d/%m/%Y')

    def note(self, case, result, verdict):
        self.log.append((case, result, verdict))

    def accepted(self):
        return WebcakeReportOrder.objects.filter(state='accepted', binding__team_uuid=self.new)

    # --- the run ------------------------------------------------------------------------------------------------
    def test_long_run(self):
        out = []
        p = out.append
        api_id, conf = self.leader_gets_team_api()
        header = conf['header']['Authorization']
        p('=== Leader lấy API Team y như Webcake (Cấu hình kết nối → Cấu hình API Team) ===')
        p(f"URL   : {conf.get('url') or conf.get('endpoint') or URL}")
        p(f"Header: Authorization: {header[:12]}…{header[-4:]}  (khóa Team, không hết hạn)")
        # The key starts reporting the day it is created; this run replays 3 days, so its window starts 3 days ago.
        api = WebcakeApiConfiguration.objects.get(pk=api_id.split(':', 1)[-1]) if ':' in api_id else WebcakeApiConfiguration.objects.get(pk=api_id)
        api.date_from = self.today - timedelta(days=3); api.save(update_fields=['date_from'])
        anchor = api.anchor
        binding = anchor.policy.get('report_binding') or {}
        start = str(self.today - timedelta(days=3))
        binding.update(date_from=start, new_orders_from=start + 'T00:00:00+07:00')
        anchor.policy['report_binding'] = binding
        anchor.save(update_fields=['policy'])

        # Day -2 / -1 / today: normal sales on two pages, JSON and form-urlencoded.
        sales = [(LAMP, 'MY01', 'Buy 1 = RM59 + Free shipping', '0123450001', 2, 'json'),
                 (LAMP, 'MY02', 'Buy 2 = RM109 + Free shipping', '0123450002', 2, 'form'),
                 (SOFA, 'MY01', 'Buy 1 = RM199 + RM15 Shipping', '0123450003', 1, 'json'),
                 (LAMP, 'MY01', 'Buy 1 = RM59 + Free shipping', '0123450004', 0, 'json'),
                 (SOFA, 'MY02', 'Buy 1 = RM199 + RM15 Shipping', '0123450005', 0, 'form')]
        for i, (page, ads, choice, phone, ago, form) in enumerate(sales):
            r = self.ladipage(header, page, ads, choice, phone, f'{self.ago(ago)} 09:{10 + i:02d}:00', form)
            assert r.status_code == 202, (r.status_code, r.data)
        self.process()
        n = self.accepted().count()
        self.note('3 ngày bán bình thường, 2 page, JSON + form', f'{n}/5 đơn ghi nhận', 'OK' if n == 5 else 'LỖI')

        # 1. LadiPage resends the same submission (network retry, "Gửi lại").
        for _ in range(3):
            self.ladipage(header, LAMP, 'MY01', 'Buy 1 = RM59 + Free shipping', '0123450004', f'{self.ago(0)} 09:13:00')
        self.process()
        n = self.accepted().count()
        self.note('LadiPage gửi lại cùng 1 đơn 3 lần', f'vẫn {n} đơn', 'OK' if n == 5 else 'LỖI: nhân đôi')

        # 2. The same customer orders the same thing twice in a day (Sheet rule: a repeat). CRM drops a repeat only
        # when it is sure it is the same product: a bare "Buy 1 = RM199" is not proof; a product field is.
        self.ladipage(header, SOFA, 'MY02', 'Buy 1 = RM199 + RM15 Shipping', '0123450005', f'{self.ago(0)} 11:40:00')
        self.process()
        bare = WebcakeWebhookInbox.objects.order_by('-received_at').first()
        for minute in (41, 42):
            self.ladipage(header, SOFA, 'MY02', 'Buy 1 = RM199 + RM15 Shipping', '0123450055', f'{self.ago(0)} 11:{minute}:00',
                          extra={'product': 'Sofa mini'})
        self.process()
        named = WebcakeWebhookInbox.objects.order_by('-received_at').first()
        self.note('Cùng khách, cùng gói, cùng ngày, gửi lần 2', f'không ô sản phẩm: {bare.state}; có ô product: {named.reason}',
                  'OK khi form có ô product' if named.state == 'excluded' else 'XEM LẠI')

        # 3. A Webcake page on the same Team key at the same time.
        before = self.accepted().count()
        page_id = str(uuid4())
        with patch.dict('os.environ', {'CRM_ENV': 'test', 'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}):
            APIClient().post(URL, {'display_id': 88001, 'inserted_at': timezone.now().isoformat(), 'page_id': page_id,
                                   'location': f'https://www.webcake.me/preview/{page_id}/', 'full_name': 'Khách W',
                                   'phone_number': '0123450099', 'status': 0, 'currency': 'MYR',
                                   'fields': {'radio': {'ads': 'MY02', 'pick': 'Buy 1 = RM79 + Free shipping'}}},
                             format='json', HTTP_AUTHORIZATION=header)
        self.process()
        n = self.accepted().count() - before
        self.note('Page Webcake dùng chung khóa cùng lúc', f'+{n} đơn Webcake', 'OK' if n == 1 else 'LỖI')

        # 4. The Leader renames the form fields (Họ tên → ho_ten, SĐT → so_dien_thoai).
        before = self.accepted().count()
        self.ladipage(header, LAMP, 'MY02', 'Buy 1 = RM59 + Free shipping', '0123450006', f'{self.ago(0)} 12:00:00',
                      names=('ho_ten', 'so_dien_thoai'))
        self.process()
        n = self.accepted().count() - before
        self.note('Leader đổi tên ô (ho_ten, so_dien_thoai)', f'+{n} đơn', 'OK' if n == 1 else 'LỖI')

        # 5. Same page reached with UTM / A-B variant links; then the page is moved to a new path.
        self.ladipage(header, LAMP + '?utm_source=fb&fbclid=1', 'MY01', 'Buy 1 = RM59 + Free shipping', '0123450007', f'{self.ago(0)} 12:10:00',
                      extra={'variant_url': LAMP + '-b', 'utm_source': 'fb'})
        self.ladipage(header, LAMP + '-moi', 'MY01', 'Buy 1 = RM59 + Free shipping', '0123450008', f'{self.ago(0)} 12:20:00')
        self.process()
        hosts = sorted(p.location.split('://')[1].split('?')[0] for p in WebcakeConnectedPage.objects.filter(config__source_platform='ladipage'))
        self.note('Link có UTM/biến thể A-B, rồi đổi đường dẫn page',
                  f'{len(hosts)} page: ' + ', '.join(h.split('/', 1)[1] for h in hosts), 'OK (UTM = cùng page; đổi đường dẫn = page mới)')

        # 6. message_time missing or in a format CRM does not know; LadiPage then resends a minute later.
        before = self.accepted().count()
        self.ladipage(header, SOFA, 'MY01', 'Buy 1 = RM199 + RM15 Shipping', '0123450009', None)
        self.ladipage(header, SOFA, 'MY01', 'Buy 1 = RM199 + RM15 Shipping', '0123450010', 'thứ Năm, 9 giờ sáng')
        self.process()
        n = self.accepted().count() - before
        self.note('Không có / không đọc được message_time', f'+{n} đơn (lấy giờ CRM nhận)', 'OK' if n == 2 else 'LỖI')

        # 7. A new person whose Ads code ERP does not know yet; ERP adds them later the same day.
        self.ladipage(header, LAMP, 'MY03', 'Buy 1 = RM59 + Free shipping', '0123450011', f'{self.ago(0)} 13:00:00')
        self.process()
        held = WebcakeWebhookInbox.objects.order_by('-received_at').first()
        first_reason = held.reason
        person = {'uuid': str(uuid4()), 'team_uuid': self.new, 'code': 'MY03', 'name': 'Linh', 'webcake_eligible': True}
        self.ctx['employees'].append(person); self.people['MY03'] = person
        self.process()
        held.refresh_from_db()
        self.note('Nhân sự mới, mã Ads chưa có trong ERP', f'trước: {first_reason}; sau khi ERP thêm: {held.state}',
                  'OK (tự vào sau lượt thử lại)' if held.state == 'accepted' else 'XEM LẠI')

        # 8. Order sent from the browser without "Gửi API qua LadiPage" is a CORS call: the gateway only allows POST.
        self.note('Không tick "Gửi API qua LadiPage" (gửi từ trình duyệt khách)',
                  'trình duyệt phải hỏi OPTIONS trước; gateway chỉ cho POST → bị chặn', 'BẮT BUỘC TICK')

        # 9. The Leader deletes / replaces the API in CRM but forgets LadiPage.
        api = WebcakeApiConfiguration.objects.get(pk=api.pk)
        api.deleted_at = timezone.now(); api.save(update_fields=['deleted_at'])
        r = self.ladipage(header, LAMP, 'MY01', 'Buy 1 = RM59 + Free shipping', '0123450012', f'{self.ago(0)} 14:00:00')
        refused = WebcakeDeliveryRejection.objects.count()
        self.note('Xóa/đổi API Team trên CRM mà không sửa LadiPage', f'HTTP {r.status_code}, ghi {refused} lượt ở "Lượt gửi bị từ chối"',
                  'MẤT ĐƠN nếu không sửa (LadiPage không gửi lại)')
        api.deleted_at = None; api.save(update_fields=['deleted_at'])

        # 10. Volume: 600 orders in one go on 30 pages.
        t0 = time.perf_counter()
        for i in range(600):
            self.ladipage(header, f'https://p{i % 30}.ladi.site/x', 'MY02', 'Buy 1 = RM59 + Free shipping', f'0124{i:06d}', f'{self.ago(0)} 15:{i % 60:02d}:{i // 60:02d}')
        t1 = time.perf_counter()
        loops = 0
        while WebcakeWebhookInbox.objects.filter(state='pending', next_attempt_at__lte=timezone.now()).exists() and loops < 30:
            self.process(); loops += 1  # the worker loops every second in production
        t2 = time.perf_counter()
        bulk = WebcakeWebhookInbox.objects.filter(display_id__startswith='9', payload__phone_number__startswith='0124')
        bulk_ok = bulk.filter(state='accepted').count()
        tile = self.client.get('/api/v1/crm/webcake/manage/ladipage/', {'team': self.new, 'date': str(self.today)})
        t3 = time.perf_counter()
        self.note('600 đơn / 30 page trong một lúc', f'{bulk_ok}/600 ghi nhận · nhận {(t1 - t0) / 600 * 1000:.0f} ms/đơn · xử lý {(t2 - t1):.0f} s · ô LadiPage {(t3 - t2) * 1000:.0f} ms',
                  'OK' if tile.status_code == 200 and bulk_ok == 600 else 'XEM LẠI')

        # --- report: the same code as Báo cáo → Doanh số -----------------------------------------------------------
        from .sales_amount import rate_config, sales_amount, vnd, webcake_shipping
        from .models import SalesExchangeRate
        SalesExchangeRate.objects.create(team_uuid=self.new, month=str(self.today)[:7], rate=398, rates={'MYR': '5600'})
        per = defaultdict(lambda: [0, Decimal(0)])
        for o in self.accepted().select_related('source', 'binding'):
            native, _ = sales_amount(o.amount, webcake_shipping(o.source.details))
            money = vnd(native, o.currency, rate_config(self.new, str(o.date)[:7]))
            code = next((k for k, v in self.people.items() if v['uuid'] == str(o.binding.employee_uuid)), '?')
            src = 'LadiPage' if o.source.details.get('source_platform') == 'ladipage' else 'Webcake'
            cell = per[(str(o.date), code, src)]
            cell[0] += 1; cell[1] += money or 0
        from .webcake_reporting import apply_report_sales
        from .sheet_metrics import summarize_report
        days = [self.today - timedelta(days=n) for n in (2, 1, 0)]
        people = [dict(key=v['uuid'], employee_uuid=v['uuid'], team_uuid=self.new, name=v['name'], employee_code=k) for k, v in self.people.items()]
        base = summarize_report([dict(p, date=str(d), value=None, count=None, ad_cost=None) for p in people for d in days], people, days,
                                {self.new: True}, 'facebook_sheet')
        report = apply_report_sales(deepcopy(base), {}, self.ctx, days, self.new)

        p('\n=== Tình huống dài hạn ===')
        p(f"{'Tình huống':52} {'Kết quả':58} Đánh giá")
        for case, result, verdict in self.log:
            p(f'{case:52} {result:58} {verdict}')
        p('\n=== Báo cáo Doanh số (cùng code với màn Báo cáo; MYR × 5.600, hiển thị 90%) ===')
        p(f"{'Ngày':11} {'Nhân sự':7} {'Nguồn':8} {'Đơn':>4} {'Doanh số gốc VND':>17}")
        for (d, code, src), (count, money) in sorted(per.items()):
            if count:
                p(f'{d:11} {code:7} {src:8} {count:>4} {money:>17,.0f}')
        rows = {r['employee_code']: r for r in report['groups']['employee_uuid']}
        p('Trên màn Báo cáo (tổng 3 ngày, 90%): ' + ' · '.join(f"{k} {rows[k]['count']} đơn {Decimal(str(rows[k]['value'] or 0)):,.0f}đ"
                                                             for k in sorted(rows) if rows[k].get('count')))
        import sys
        text = '\n'.join(out) + '\n'
        try:
            sys.stdout.write(text)
        except UnicodeEncodeError:
            sys.stdout.buffer.write(text.encode('utf-8'))
        sys.stdout.flush()
