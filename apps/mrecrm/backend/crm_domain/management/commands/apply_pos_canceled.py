"""ADR-0134 (user 04/12/2026, "Đồng ý, làm đi"): POS orders CRM still holds (not counted, no reviewer decision) are read
again from POS once, for one Team.

- Canceled on POS since: the newest POS version goes through the POS reader's usual path and is dropped as
  "Tự loại: POS đã huỷ đơn" (pos_canceled).
- Priced on POS since (the sale set the price): the usual path counts it by the usual rules.
- Still new on POS: left waiting.

Counted orders are never touched. Must run where POS can be read (the history worker image). Dry run by default;
--commit writes. Phones and names are never printed."""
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


def kind(payload):
    if payload.get('status') == pos_orders.CANCELED:
        return 'canceled'
    radio = ((payload.get('fields') or {}).get('radio') or {})
    return 'priced' if any('=' in str(v) for k, v in radio.items() if k == 'goi') else 'waiting'


class Command(BaseCommand):
    help = 'Read held POS orders again: drop the ones canceled on POS (ADR-0134); dry run unless --commit.'

    def add_arguments(self, parser):
        parser.add_argument('--team', required=True)
        parser.add_argument('--from', dest='date_from', required=True, help='YYYY-MM-DD: the oldest held order day')
        parser.add_argument('--commit', action='store_true')

    def handle(self, *args, **o):
        try:
            team = str(uuid.UUID(o['team']))
            start = date.fromisoformat(o['date_from'])
        except ValueError:
            raise CommandError('Team UUID hoặc ngày không hợp lệ.') from None
        config = pos_orders.team_config(team)
        if config is None:
            raise CommandError('Team chưa có khóa nhận đơn.')
        held = {d: r for d, r in WebcakeWebhookInbox.objects.filter(team_uuid=team, state='pending')
                .values_list('display_id', 'review_decision') if not r}
        connection = PosConnection.objects.filter(team_uuid=team).first()
        field_map = connection.field_map if connection else {}
        first, now = datetime.combine(start, time.min, ZONE), timezone.now()
        newest = {}  # display_id -> (shop, payload); only held orders are kept (the history worker has 256 MB)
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
                    payload, reason = pos_orders.to_payload(order, shop.shop_id, field_map, team)
                    if not reason and payload['display_id'] in held:
                        newest[payload['display_id']] = (shop.shop_id, payload)  # the last version read wins
                at += WINDOW
        kinds = Counter(kind(p) for _, p in newest.values())
        self.stdout.write(f'Đơn đang chờ: {len(held)}')
        self.stdout.write(f'Đã hủy trên POS: {kinds["canceled"]}')
        self.stdout.write(f'Đã có giá, tính lại theo luật thường: {kinds["priced"]}')
        self.stdout.write(f'POS còn mới, để nguyên: {kinds["waiting"]}')
        self.stdout.write(f'Không thấy trên POS từ ngày {start}: {len(held) - len(newest)}'
                          + ('' if o['commit'] else ' (chạy thử, chưa ghi gì)'))
        if not o['commit']:
            return
        done = 0
        for shop_id, payload in newest.values():
            if kind(payload) == 'waiting':
                continue
            try:
                pos_orders.ingest(config, payload, shop_id)
                done += 1
            except ValidationError:
                continue  # refused by the receiving rules; the receiving path already audits it
        self.stdout.write(f'Đã đọc lại {done} đơn; bộ xử lý đơn sẽ loại đơn hủy và tính đơn có giá.')
