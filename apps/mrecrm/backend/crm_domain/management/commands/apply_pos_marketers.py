"""ADR-0130 (user 03/12/2026: "Làm đi", "không xóa setting hiện tại, coi như là thêm 1 lớp filter"): POS orders read
before the marketer rule are read again from POS once, for one Team, from a day of the current month.

An order not counted yet (dropped for a missing code, held, waiting) whose POS marketer now gives another Ads code goes
through the POS reader's usual path again (the newest POS version replaces the older one, ADR-0111), so the usual rules
decide: a repeat or a blacklisted phone is still dropped, a code nobody holds counts under "Chưa nhận diện" (ADR-0128).
An order already counted is only listed (old code → new code): counted money never moves silently. A reviewer's
decision is never touched. Must run where POS can be read (the history worker). Dry run by default; --commit writes.
Phones and names are never printed."""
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


def code_of(payload):
    return str(((payload or {}).get('fields') or {}).get('radio', {}).get('ads') or '').strip().upper()


class Command(BaseCommand):
    help = 'Read POS orders again for the marketer rule (ADR-0130); dry run unless --commit.'

    def add_arguments(self, parser):
        parser.add_argument('--team', required=True)
        parser.add_argument('--from', dest='date_from', required=True, help='YYYY-MM-DD, not before this month')
        parser.add_argument('--commit', action='store_true')

    def handle(self, *args, **o):
        try:
            team = str(uuid.UUID(o['team']))
            start = date.fromisoformat(o['date_from'])
        except ValueError:
            raise CommandError('Team UUID hoặc ngày không hợp lệ.') from None
        if start < timezone.localdate().replace(day=1):
            raise CommandError('Ngày bắt đầu thuộc tháng đã qua; người dùng chỉ duyệt tính lại tháng hiện tại.')
        config = pos_orders.team_config(team)
        if config is None:
            raise CommandError('Team chưa có khóa nhận đơn.')
        connection = PosConnection.objects.filter(team_uuid=team).first()
        field_map = connection.field_map if connection else {}
        first, now = datetime.combine(start, time.min, ZONE), timezone.now()
        hits, counted, decided, days, missing = [], Counter(), 0, Counter(), 0
        for shop in PosShop.objects.filter(team_uuid=team, enabled=True, key__isnull=False):
            key = pos_client.read_key(shop.key_id)
            if not key:
                self.stdout.write(f'Shop {shop.shop_id}: không đọc được khóa, bỏ qua.')
                continue
            # Only the small payload of an order with a marketer code is kept, never the raw POS order: the history
            # worker has 256 MB, and a month of raw Thai orders does not fit.
            newest, at = {}, first
            while at < now:
                for order in pos_client.iter_orders(key, shop.shop_id, at.timestamp(), min(at + WINDOW, now).timestamp(), max_pages=None):
                    oid = str(order.get('id'))
                    moment = pos_orders.created_at(order)
                    code = pos_orders.marketer_code(order)
                    if not code or moment is None or moment < first:
                        newest.pop(oid, None)  # the last version read wins
                        continue
                    payload, reason = pos_orders.to_payload(order, shop.shop_id, field_map)
                    if reason or code_of(payload) != code:
                        newest.pop(oid, None)  # not a LadiPage order, or the form's own Ads field decides
                        continue
                    newest[oid] = (code, payload)
                at += WINDOW
            for code, payload in newest.values():
                row = WebcakeWebhookInbox.objects.filter(team_uuid=team, display_id=payload['display_id']).first()
                if row is None:
                    missing += 1
                    continue
                old = code_of(row.payload)
                if old == code:
                    continue
                if row.state == 'accepted':
                    counted[f'{old or "trống"} → {code}'] += 1
                elif row.review_decision:
                    decided += 1
                else:
                    hits.append((shop.shop_id, payload))
                    days[str(row.source_day)] += 1
        for day, n in sorted(days.items()):
            self.stdout.write(f'{day}: {n} đơn')
        if counted:
            self.stdout.write('Đã tính, chưa đổi: ' + ', '.join(f'{k} {n}' for k, n in counted.most_common()))
        if decided:
            self.stdout.write(f'Người duyệt đã quyết, giữ nguyên: {decided} đơn')
        if missing:
            self.stdout.write(f'Chưa có trong CRM (bộ đọc POS sẽ tự nhận): {missing} đơn')
        self.stdout.write(f'Tổng: {len(hits)} đơn' + ('' if o['commit'] else ' (chạy thử, chưa ghi gì)'))
        if not o['commit'] or not hits:
            return
        done = 0
        for shop_id, payload in hits:
            try:
                pos_orders.ingest(config, payload, shop_id)
                done += 1
            except ValidationError:
                continue  # refused by the receiving rules; the receiving path already audits it
        self.stdout.write(f'Đã đọc lại {done} đơn.')
