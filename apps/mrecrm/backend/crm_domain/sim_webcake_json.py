"""Simulation (user 27/11/2026): Webcake "Trường tùy chỉnh JSON" — does sending the order as a JSON template instead of
the field list break anything, for every Team? Run on purpose:

    PYTHONIOENCODING=utf-8 CRM_DB_ENGINE=sqlite python manage.py test crm_domain.sim_webcake_json -v 0

Each Team gets its API exactly as a Leader does (Cấu hình kết nối → Cấu hình API Team → Lấy cấu hình). The same order
is then sent the old way (field list) and as the JSON template that screen gives, filled the ways Webcake may fill it.
Every request goes through the real receiving URL, key check, order rules and report code. Synthetic data only.
"""
import json
import re
import sys
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import test_webcake_teams as team_fixtures  # module import: its tests are not collected again
from .models import WebcakeApiConfiguration, WebcakeReportOrder, WebcakeWebhookInbox
from .webcake_test import ZONE

URL = '/api/v1/crm/webcake-test/receive/'
TEAMS = [('EDU', 'PHP', 'Buy COMBO 2 BOOKS <ALPHA> = 1299 PHP, Free shipping', 1299, 0),
         ('Trend Ads', 'VND', 'Combo <ĐÈN NGỦ> = 350000 VND, Free shipping', 350000, 0),
         ('Malaysia', 'MYR', 'Buy 1 = RM79 + Free shipping', 79, 0),
         ('Team mới', 'USD', 'Buy 1 <SOFA> = 49 USD, Free shipping', 49, 0)]


def render(template, order, quote_objects=False, missing='empty', escape=True, bare_numbers=False, crlf=False,
           unquoted='json', number_text=None, edit=None):
    """Fill the template the ways Webcake may: a quoted {{x}} becomes text, an unquoted one keeps its JSON type.
    unquoted: 'json' (null when missing), 'empty' (nothing when missing), 'objstr' (JS String(): [object Object])."""
    if edit:
        template = edit(template)
    if crlf:
        template = template.replace('\n', '\r\n')
    if quote_objects:
        template = re.sub(r'(?<!")\{\{(\w+)\}\}(?!")', r'"{{\1}}"', template)
    if bare_numbers:
        for key in ('display_id', 'status', 'total_price', 'shipping_fee', 'is_draft'):
            template = template.replace(f'"{{{{{key}}}}}"', f'{{{{{key}}}}}')

    def text(match):
        name, value = match.group(1), order.get(match.group(1))
        if value is None:
            return f'"{{{{{name}}}}}"' if missing == 'literal' else '""'
        if isinstance(value, bool):
            value = 'true' if value else 'false'
        elif isinstance(value, (dict, list)):
            value = json.dumps(value, ensure_ascii=False)
        elif number_text and name in ('total_price', 'shipping_fee'):
            value = number_text(value)
        value = str(value)
        return json.dumps(value, ensure_ascii=False) if escape else f'"{value}"'

    def raw(match):
        value = order.get(match.group(1))
        if value is None and unquoted == 'empty':
            return ''
        if isinstance(value, (dict, list)) and unquoted == 'objstr':
            return '[object Object]' if isinstance(value, dict) else ','.join('[object Object]' for _ in value)
        return json.dumps(value, ensure_ascii=False)

    body = re.sub(r'"\{\{(\w+)\}\}"', text, template)
    return re.sub(r'\{\{(\w+)\}\}', raw, body)


class WebcakeJsonTemplateSimulation(TestCase):
    setUpBase = team_fixtures.fixtures.ApiConfigurationTests.setUp
    post = team_fixtures.fixtures.ApiConfigurationTests.post

    def setUp(self):
        team_fixtures.TeamReceiverTests.setUp(self)
        self.today = timezone.now().astimezone(ZONE).date()
        self.teams = []
        for i, (name, currency, pick, price, ship) in enumerate(TEAMS):
            team = {'uuid': str(uuid4()), 'name': name, 'code': f'T{i}'}
            for key in ('teams', 'write_teams', 'webcake_teams'):
                self.ctx[key].append(dict(team))
            person = {'uuid': str(uuid4()), 'team_uuid': team['uuid'], 'code': f'AD{i}1', 'name': f'NV {name}', 'webcake_eligible': True}
            self.ctx['employees'].append(person)
            self.teams.append(dict(team, currency=currency, pick=pick, price=price, ship=ship, person=person))
        self.ctx['performance_employees'] = self.ctx['employees']
        self.serial = 70000

    def team_api(self, team):
        made = self.client.post('/api/v1/crm/webcake/manage/team-configuration/', {'team_uuid': team['uuid']}, format='json')
        assert made.status_code in (200, 201), made.data
        conf = self.client.post('/api/v1/crm/webcake/manage/configuration/',
                                {'team_uuid': team['uuid'], 'configuration_id': made.data['id']}, format='json')
        assert conf.status_code == 200, conf.data
        api = WebcakeApiConfiguration.objects.get(pk=made.data['id'].split(':', 1)[-1])
        start = str(self.today - timedelta(days=1))
        binding = api.anchor.policy.get('report_binding') or {}
        binding.update(date_from=start, new_orders_from=start + 'T00:00:00+07:00')
        api.anchor.policy['report_binding'] = binding
        api.anchor.save(update_fields=['policy'])
        api.date_from = self.today - timedelta(days=1)
        api.save(update_fields=['date_from'])
        return conf.data

    def order(self, team, page, **changes):
        self.serial += 1
        order = {'display_id': self.serial, 'inserted_at': timezone.now().isoformat(), 'status': 0, 'is_draft': False,
                 'location': f'https://www.webcake.me/preview/{page}/', 'page_id': page, 'page_name': 'Page thử',
                 'full_name': 'Khách thử', 'phone_number': f'0129{self.serial:06d}', 'total_price': team['price'],
                 'shipping_fee': team['ship'], 'currency': team['currency'], 'product': 'Sản phẩm A',
                 'fields': {'radio': {'ads': team['person']['code'], 'pick': team['pick']}},
                 'variations': [{'name': 'Sản phẩm A', 'quantity': 1}]}
        order.update(changes)
        return {k: v for k, v in order.items() if v is not None}

    def send(self, header, body):
        with patch.dict('os.environ', {'CRM_ENV': 'test', 'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}):
            if isinstance(body, str):
                return APIClient().generic('POST', URL, body.encode(), content_type='application/json', HTTP_AUTHORIZATION=header)
            return APIClient().post(URL, body, format='json', HTTP_AUTHORIZATION=header)

    def process(self, c):
        from .webcake_webhook import process_pending
        WebcakeWebhookInbox.objects.filter(state='pending').update(next_attempt_at=timezone.now())
        with patch.dict('os.environ', {'WEBCAKE_ADS_ATTRIBUTION_ENABLED': '1'}), \
                patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            for _ in range(30):  # the worker loops every second in production
                process_pending(c)
                if not WebcakeWebhookInbox.objects.filter(state='pending', reason='received').exists():
                    break

    def outcome(self, response, display_id):
        if response.status_code >= 400:
            code = response.data.get('code') if isinstance(response.data, dict) else ''
            return f'HTTP {response.status_code} {code or ""}'.strip(), None
        row = WebcakeWebhookInbox.objects.filter(display_id=str(display_id)).first()
        report = WebcakeReportOrder.objects.filter(source__display_id=str(display_id)).first()
        if report is not None and report.state == 'accepted':
            return f'ghi nhận {report.amount:,.0f} {report.currency}', report.amount
        if report is not None:
            return f'{report.state} ({report.reason})', None
        return f'{row.state} ({row.reason})' if row else 'không thấy', None

    def test_simulation(self):
        out = []
        p = out.append
        template = None
        rows = []
        for team in self.teams:
            conf = self.team_api(team)
            header = conf['header']['Authorization']
            template = conf['json_template']
            page = str(uuid4())
            cases = [('JSON mẫu CRM', {}, {}),
                     ('JSON, fields/variations để trong ngoặc kép', {}, {'quote_objects': True}),
                     ('JSON, đơn thiếu product/variations/page_name', {'product': None, 'variations': None, 'page_name': None}, {}),
                     ('JSON, ô trống Webcake để nguyên {{product}}', {'product': None, 'page_name': None}, {'missing': 'literal'}),
                     ('JSON, Leader bỏ ngoặc kép ở số', {}, {'bare_numbers': True}),
                     ('JSON, đơn nháp (chưa hoàn tất)', {'is_draft': True}, {}),
                     ('JSON, đơn đang xử lý (status 1)', {'status': 1}, {}),
                     ('JSON, tên khách có dấu " (Webcake không escape)', {'full_name': 'Khách "VIP"'}, {'escape': False}),
                     ('Dán từ clipboard Windows (xuống dòng CRLF)', {}, {'crlf': True}),
                     ('Tên có dấu, emoji, xuống dòng (Webcake escape)', {'full_name': 'Nguyễn Thị Ánh 🌸\nphòng 2'}, {}),
                     ('Tên có dấu \\ (Webcake không escape)', {'full_name': 'Lê\\Văn'}, {'escape': False}),
                     ('Giá gửi dạng "1299.00"', {}, {'number_text': lambda v: f'{v}.00'}),
                     ('Giá gửi có dấu phẩy "350,000"', {}, {'number_text': lambda v: f'{v:,}'}),
                     ('Đơn không có variations, Webcake để trống chỗ đó', {'variations': None}, {'unquoted': 'empty'}),
                     ('Webcake in đối tượng thành [object Object]', {}, {'unquoted': 'objstr'}),
                     ('Leader xóa dòng page_id, page_name', {'page_id': None, 'page_name': None},
                      {'edit': lambda t: re.sub(r'\n  "page_(id|name)": "\{\{page_\w+\}\}",', '', t)}),
                     ('Leader thêm trường lạ "ghi_chu"', {}, {'edit': lambda t: t.replace('{\n', '{\n  "ghi_chu": "khách quen",\n', 1)}),
                     # Real Webcake order 28/11 (JSON mode): status "New form" and is_draft "is_draft" exactly as the field
                     # list sends today, but {{currency}} is not filled ("currency") and product is left out.
                     ('Như đơn thật 28/11: currency="currency", không product',
                      {'status': 'New form', 'is_draft': 'is_draft', 'product': None},
                      {'edit': lambda t: t.replace('"{{currency}}"', '"currency"')})]
            for label, changes, how in cases:
                old = self.order(team, page, **changes)  # the same order sent the old way, as the yardstick
                new = self.order(team, page, **changes)
                rows.append([team['name'], label, old, self.send(header, old), new, self.send(header, render(template, new, **how))])
            # The same order arrives twice: once the old way, then again as JSON (Leader switched mode / Đồng bộ lại).
            o = self.order(team, page)
            rows.append([team['name'], 'Cùng 1 đơn: cách cũ rồi JSON gửi lại', o, self.send(header, o), o, self.send(header, render(template, o))])
        self.process(self.c)

        p('=== Mẫu JSON màn Cấu hình API trả ra (dán vào Webcake → Trường tùy chỉnh JSON) ===')
        p(template)
        p(f"\n{'Team':10} {'Cách gửi':48} {'Cách cũ (danh sách)':34} {'Bằng JSON':34} ")
        bad = 0
        for team_name, label, old, old_response, new, new_response in rows:
            before, _ = self.outcome(old_response, old['display_id'])
            after, _ = self.outcome(new_response, new['display_id'])
            ok = before == after
            if old is new:
                count = WebcakeWebhookInbox.objects.filter(display_id=str(new['display_id'])).count()
                after += f' ({count} đơn)'
                ok = ok and count == 1
            bad += not ok
            p(f"{team_name:10} {label:48} {before:34} {after:34} {'OK' if ok else '← KHÁC'}")
        from .models import WebcakeDeliveryRejection
        failed = sum(1 for r in rows if r[5].status_code >= 400)
        reasons = ', '.join(sorted({x.reason for x in WebcakeDeliveryRejection.objects.all()})) or 'không có'
        p(f'\nĐơn JSON bị từ chối (HTTP 400): {failed}; ghi vào "Lượt gửi bị từ chối": '
          f'{WebcakeDeliveryRejection.objects.count()} ({reasons})')
        p(f'\nTỔNG: {len(rows) - bad}/{len(rows)} trường hợp JSON cho kết quả giống hệt cách gửi cũ.')
        text = '\n'.join(out) + '\n'
        try:
            sys.stdout.write(text)
        except UnicodeEncodeError:
            sys.stdout.buffer.write(text.encode('utf-8'))
        sys.stdout.flush()
