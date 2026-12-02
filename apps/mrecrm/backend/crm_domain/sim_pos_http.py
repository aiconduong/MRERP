"""ADR-0111 end-to-end simulation against a fake POS HTTP server (not collected: no test_ prefix). Run on purpose:

    CRM_DB_ENGINE=sqlite python manage.py test crm_domain.sim_pos_http -v 2

Unlike test_pos (pos_client mocked), here the real pos_client talks HTTP to a local fake POS that answers like
Pancake POS: /shops, /shops/{id}, /shops/{id}/orders with pages, api_key in the query, 401 for a shop the key
lost, 429, broken JSON. Synthetic data only; nothing leaves the machine.
"""
import json
import threading
from datetime import timedelta, timezone as dt_timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import StringIO
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

from django.utils import timezone

from . import pos_client, pos_sync, sim_ladipage, test_pos
from .models import Audit, PosConnection, PosShop, WebcakeReportOrder, WebcakeWebhookInbox

KEY = test_pos.KEY
SHOPS = {'1021354009': ('Sách PH', 'PHP'), '2077000001': ('Sách MY', 'MYR'), '3000000003': ('Shop mất quyền', 'PHP')}


class FakePos:
    """Behaves like pos.pages.fm/api/v1 for one account key."""
    def __init__(self):
        self.orders = {s: [] for s in SHOPS}
        self.calls, self.mode = [], {}  # mode[shop] = 'unauthorized' | 'rate_limited' | 'broken'
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                url = urlparse(self.path)
                q = {k: v[0] for k, v in parse_qs(url.query).items()}
                fake.calls.append((url.path, q))
                parts = url.path.strip('/').split('/')[2:]  # after api/v1
                if q.get('api_key') != KEY:
                    return self.send(401, {'success': False, 'message': 'Unauthorized'})
                if parts == ['shops']:
                    return self.send(200, {'success': True, 'shops': [{'id': int(s), 'name': n} for s, (n, _) in SHOPS.items()]})
                shop = parts[1] if len(parts) > 1 else ''
                mode = fake.mode.get(shop)
                if mode == 'unauthorized':
                    return self.send(403, {'success': False})
                if mode == 'rate_limited':
                    return self.send(429, {'success': False})
                if mode == 'broken':
                    self.send_response(200); self.end_headers(); self.wfile.write(b'<html>oops'); return
                if len(parts) == 2:
                    return self.send(200, {'success': True, 'shop': {'id': int(shop), 'currency': SHOPS[shop][1]}})
                start, end = int(q['startDateTime']), int(q['endDateTime'])
                rows = [o for o in fake.orders[shop] if start <= o['_updated'] <= end]
                size, page = int(q['page_size']), int(q['page_number'])
                chunk = rows[(page - 1) * size: page * size]
                return self.send(200, {'success': True, 'data': [{k: v for k, v in o.items() if k != '_updated'} for o in chunk],
                                       'total_pages': (len(rows) + size - 1) // size, 'page_number': page})

            def send(self, code, body):
                raw = json.dumps(body).encode()
                self.send_response(code); self.send_header('Content-Type', 'application/json'); self.end_headers()
                self.wfile.write(raw)

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f'http://127.0.0.1:{self.server.server_port}/api/v1/'

    def add(self, shop, system_id, note, phone, minutes=1, **extra):
        order = test_pos.pos_order(system_id, phone=phone, note=note, minutes=minutes, **extra)
        order['_updated'] = int((timezone.now() - timedelta(minutes=minutes)).timestamp())
        self.orders[shop].append(order)
        return order


def note(ads='LINHTX', book='THE ART OF BAKING', price=699, wrap=True):
    link = 'https://sach.mrecom.store/combo-sach?\nutm_source=' if wrap else 'https://sach.mrecom.store/combo-sach?utm_source='
    return (f'address: 12 Main st,\nconfirm_phone: +639171000001,\ngoi: Buy 1 BOOK: {book} = {price} PHP + 80 PHP Shipping COD,\n'
            f'sach: {book},\nads: {ads},\nlink: {link}{ads}-VIT-BAKING&fbclid=abc')


class PosHttpSimulation(sim_ladipage.LadiPageSimulation):
    test_simulation = None

    def setUp(self):
        super().setUp()
        import tempfile
        from django.test import override_settings
        self.keys = tempfile.TemporaryDirectory(); self.addCleanup(self.keys.cleanup)
        o = override_settings(POS_KEYS_DIR=self.keys.name); o.enable(); self.addCleanup(o.disable)
        self.pos = FakePos(); self.addCleanup(self.pos.server.shutdown)
        p = patch.object(pos_client, 'BASE', self.pos.base); p.start(); self.addCleanup(p.stop)
        self.ctx.update(role='leader', can_open_connections=True)
        e = patch.dict('os.environ', {'CRM_ENV': 'test', 'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}); e.start(); self.addCleanup(e.stop)
        self.log = []

    def say(self, step, result):
        self.log.append((step, result))

    def api(self, method, path='', **data):
        url = '/api/v1/crm/webcake/manage/pos/' + path
        return getattr(self.client, method)(url, data, format=None if method == 'get' else 'json')

    def process(self):
        from .webcake_webhook import process_pending
        with patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            for _ in range(200):  # until the queue is empty, like the worker
                if not WebcakeWebhookInbox.objects.filter(state='pending', next_attempt_at__lte=timezone.now()).exists():
                    return
                process_pending(self.c)

    def tick(self):
        PosShop.objects.update(last_started_at=None)
        while pos_sync.auto_pos():
            pass

    def test_whole_flow_against_fake_pos(self):
        captured = StringIO()
        import logging
        handler = logging.StreamHandler(captured); logging.getLogger().addHandler(handler)
        self.addCleanup(logging.getLogger().removeHandler, handler)

        # 1. Leader pastes the key: crm-backend saves it, never calls POS.
        r = self.api('put', team_uuid=self.team, key=KEY)
        self.assertEqual(r.status_code, 200); self.assertTrue(r.data['listing']); self.assertEqual(self.pos.calls, [])
        self.say('Dán khóa', 'lưu khóa, chưa gọi POS, màn hình báo "Đang lấy danh sách shop…"')

        # 2. Worker lists shops through real HTTP.
        while pos_sync.discover(timezone.now()):
            pass
        st = self.api('get', team=self.team).data
        self.assertEqual(len(st['shops']), 3); self.assertFalse(st['listing']); self.assertTrue(st['confirmed_at'])
        self.say('Máy chủ lấy shop', f"{len(st['shops'])} shop tự dùng ngay, tính đơn từ hôm nay (không cần bấm gì thêm)")

        # 3. A wrong key.
        r = self.api('put', team_uuid=self.team, key='pos_user_' + 'x' * 32)
        while pos_sync.discover(timezone.now()):
            pass
        self.assertEqual(self.api('get', team=self.team).data['key_error'], 'auth_required')
        self.say('Dán sai khóa', 'báo lỗi "khóa không đúng", không làm hỏng gì')
        self.api('put', team_uuid=self.team, key=KEY)
        while pos_sync.discover(timezone.now()):
            pass

        # 4. The Leader turns off the shop of another market; currencies filled by the worker.
        r = self.api('patch', team_uuid=self.team, field_map={'product': 'sach'}, shops=[{'shop_id': '2077000001', 'enabled': False}])
        self.assertEqual(r.status_code, 200, r.data)
        while pos_sync.discover(timezone.now()):
            pass
        self.assertEqual(PosShop.objects.get(pk='1021354009').currency, 'PHP')
        self.say('Tắt 1 shop không dùng', 'lấy được tiền tệ shop: PHP')

        # 5. One read: 250 orders (3 pages), one wrapped link, one Webcake order, one without Ads code.
        for i in range(1, 251):
            self.pos.add('1021354009', i, note(wrap=i % 2 == 0), f'0917{i:07d}', minutes=1 + i)
        self.pos.add('1021354009', 900, 'radio_input_3: LINHTX,\nlink: https://www.hdglab1134.online/banhvaanh?fbclid=x', '09189990001')
        self.pos.add('1021354009', 901, note(ads=''), '09189990002')
        self.pos.mode['3000000003'] = 'unauthorized'
        self.tick(); self.process()
        pages = [q['page_number'] for path, q in self.pos.calls if path.endswith('1021354009/orders')]
        st = self.api('get', team=self.team).data
        self.assertIn(['1', '2', '3'], [pages[i:i + 3] for i in range(len(pages))])  # the window with the orders: 3 pages
        self.assertEqual(len([p for p in st['preview'] if p['order'] != 'skipped']), 1)  # one row per page
        self.assertNotIn('Khách', json.dumps(st['preview']))
        shop3 = next(s for s in st['shops'] if s['shop_id'] == '3000000003')
        self.assertEqual(shop3['state'], 'error')
        accepted = WebcakeReportOrder.objects.filter(state='accepted').count()
        inbox = WebcakeWebhookInbox.objects.count()
        self.assertEqual(accepted, 250)
        tile = self.client.get('/api/v1/crm/webcake/manage/ladipage/', {'team': self.team}).data
        self.say('Đọc 1 lượt', f"252 đơn qua 3 trang; {inbox} đơn vào hàng chờ, {accepted} đơn ghi doanh số; đơn Webcake bỏ qua; "
                 f"đơn thiếu mã Ads không thành doanh số; bảng LadiPage có {len(tile['pages'])} page; shop mất quyền báo lỗi riêng ({shop3['last_error']})")

        # 7. Read again + POS sends an edit of an order: nothing doubles.
        self.pos.orders['1021354009'][0]['_updated'] = int(timezone.now().timestamp())
        self.tick(); self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 250)
        self.say('Đọc lại + POS sửa 1 đơn', 'vẫn 250, không đếm trùng')

        # 8. POS rate limit, then broken answer: shop error only, next read works.
        self.pos.mode['1021354009'] = 'rate_limited'; self.tick()
        e1 = PosShop.objects.get(pk='1021354009').last_error
        self.pos.mode['1021354009'] = 'broken'; self.tick()
        e2 = PosShop.objects.get(pk='1021354009').last_error
        self.pos.mode.pop('1021354009')
        self.pos.add('1021354009', 251, note(), '09170000251')
        self.tick(); self.process()
        self.assertEqual((e1, e2), ('rate_limited', 'invalid_response'))
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 251)
        self.say('POS chặn tạm (429) rồi trả lỗi lạ', f'shop báo lỗi ({e1}, {e2}); lần sau đọc lại bình thường, có thêm đơn mới → 251')


        # 10. The key is never stored or logged anywhere.
        self.assertFalse(Audit.objects.filter(after__icontains=KEY).exists())
        self.assertNotIn(KEY, captured.getvalue())
        self.assertNotIn(KEY, json.dumps(self.api('get', team=self.team).data, default=str))
        self.assertNotIn(KEY, str(list(PosConnection.objects.values())))
        self.say('Khóa POS', 'không có trong CSDL, nhật ký, log, hay dữ liệu trả về màn hình')

        print('\n'.join(f'{i}. {s}: {r}' for i, (s, r) in enumerate(self.log, 1)))
