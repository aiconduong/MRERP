"""ADR-0138 (user 04/12/2026, "CRM đọc từ POS"): once a Team takes the orders Webcake made in POS, read them back from
--from and send the ones CRM never received through the POS reader's usual path (canceled ones are dropped there as
pos_canceled, priceless ones wait for the sale's price). Orders CRM already has are never touched.

Must run where POS can be read (the history worker image). Dry run by default; --commit writes. Phones and names are
never printed."""
import uuid
from collections import Counter
from datetime import date, datetime, time, timedelta

from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from crm_domain import pos_client, pos_orders
from crm_domain.models import PosConnection, PosShop, WebcakeWebhookInbox
from crm_domain.webcake_test import ZONE

WINDOW = timedelta(minutes=20)


class Command(BaseCommand):
    help = 'Read back the Webcake orders in POS of a Team that takes them (ADR-0138); dry run unless --commit.'

    def add_arguments(self, parser):
        parser.add_argument('--team', required=True)
        parser.add_argument('--from', dest='date_from', required=True, help='YYYY-MM-DD')
        parser.add_argument('--commit', action='store_true')

    def handle(self, *args, **o):
        try:
            team = str(uuid.UUID(o['team']))
            start = date.fromisoformat(o['date_from'])
        except ValueError:
            raise CommandError('Team UUID hoặc ngày không hợp lệ.') from None
        if not pos_orders.takes_webcake(team):
            raise CommandError('Team chưa tắt "chỉ nhận đơn LadiPage": CRM chưa nhận đơn Webcake trên POS của Team.')
        config = pos_orders.team_config(team)
        if config is None:
            raise CommandError('Team chưa có khóa nhận đơn.')
        known = set(WebcakeWebhookInbox.objects.filter(team_uuid=team).values_list('display_id', flat=True))
        field_map = PosConnection.objects.get(team_uuid=team).field_map or {}
        first, now = datetime.combine(start, time.min, ZONE), timezone.now()
        found = {}  # display_id -> (shop, payload, site); the last version read wins
        for shop in PosShop.objects.filter(team_uuid=team, enabled=True, key__isnull=False):
            key = pos_client.read_key(shop.key_id)
            if not key:
                self.stdout.write(f'Shop {shop.shop_id}: không đọc được khóa, bỏ qua.')
                continue
            at = first
            while at < now:
                for order in pos_client.iter_orders(key, shop.shop_id, at.timestamp(), min(at + WINDOW, now).timestamp(), max_pages=None):
                    moment = pos_orders.created_at(order)
                    if moment is None or moment < first:
                        continue
                    if not pos_orders.is_webcake(order, pos_orders.note_fields(pos_orders.note_text(order))):
                        continue
                    payload, reason = pos_orders.to_payload(order, shop.shop_id, field_map, team)
                    if reason or payload['display_id'] in known:
                        continue
                    site = str(payload.get('location') or '').split('/')[2:3]
                    found[payload['display_id']] = (shop.shop_id, payload, site[0] if site else '')
                at += WINDOW
        kinds = Counter('đã hủy' if p.get('status') == pos_orders.CANCELED else 'có giá' if any(
            '=' in str(v) for k, v in ((p.get('fields') or {}).get('radio') or {}).items() if k == 'goi') else 'chưa có giá'
            for _, p, _ in found.values())
        self.stdout.write(f'Đơn Webcake trên POS CRM chưa có: {len(found)}')
        for kind, n in sorted(kinds.items()):
            self.stdout.write(f'  {kind}: {n}')
        for site, n in Counter(s for _, _, s in found.values()).most_common():
            self.stdout.write(f'  trang {site}: {n}')
        if not o['commit']:
            self.stdout.write('(chạy thử, chưa ghi gì)')
            return
        done = 0
        for shop_id, payload, _ in found.values():
            try:
                pos_orders.ingest(config, payload, shop_id)
                done += 1
            except ValidationError:
                continue  # refused by the receiving rules; the receiving path already audits it
        self.stdout.write(f'Đã nhận {done} đơn; bộ xử lý đơn sẽ tính theo luật thường.')
