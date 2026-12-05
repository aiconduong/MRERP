"""ADR-0137 (user 04/12/2026: "Duyệt cập nhật"): POS orders already counted that the sale changed on POS afterwards
(an upsell "Buy 1 = 399" -> "Buy 3 = 449", a cancellation) are counted again from their newest POS version, for one
Team, from a day of the current month.

The old report row is removed (its amount, person and revision kept in the Audit `pos_counted.recounted`) and the
newest POS version goes through the POS reader's usual path (ADR-0111): every usual rule decides again (package and
price, the person by campaign ADR-0133, repeat, blacklist, canceled -> excluded ADR-0134). The order's day is the
POS creation day, unchanged.

Only orders whose customer phone and creation time are unchanged; a reviewer's decision is never touched; an Order
already used elsewhere (settlement) is left for a person to look at. By default only the orders whose newest version
also names another person (the set the user approved); --all takes every changed counted order. Dry run by default;
--commit writes. Phones and names are never printed."""
import re
import uuid
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import ProtectedError
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from crm_domain import pos_client, pos_orders
from crm_domain.models import (Audit, PosConnection, PosShop, WebcakeReportOrder, WebcakeSourceOrder,
                               WebcakeWebhookInbox)
from crm_domain.webcake_test import ZONE

WINDOW = timedelta(minutes=20)
ACTION = 'pos_counted.recounted'
PRICE = re.compile(r'=\s*([\d.,]+)\s*([A-Z]{3})')


def code_of(payload):
    return str(((payload or {}).get('fields') or {}).get('radio', {}).get('ads') or '').strip().upper()


def priced(payload):
    """(amount, currency) written in the package choice ('… = 449 THB …'), else (None, '')."""
    for group in ((payload or {}).get('fields') or {}).values():
        for value in (group.values() if isinstance(group, dict) else [group]):
            m = PRICE.search(str(value or ''))
            if m:
                try:
                    return Decimal(m.group(1).replace(',', '')), m.group(2)
                except ArithmeticError:
                    return None, ''
    return None, ''


def without_ads(payload):
    """The whole payload with the form Ads code left out (only_ads_differs compares the form fields alone)."""
    payload = dict(payload or {})
    fields = dict(payload.get('fields') or {})
    fields['radio'] = {k: v for k, v in dict(fields.get('radio') or {}).items() if k != 'ads'}
    payload['fields'] = fields
    return payload


def same_customer(old, new):
    digits = lambda p: re.sub(r'\D', '', str((p or {}).get('phone_number') or ''))
    return digits(old) == digits(new) and str(old.get('inserted_at')) == str(new.get('inserted_at'))


def reset(pk, payload):
    """Remove the counted report row of one order and put it back to the POS reader. True when done."""
    with transaction.atomic():
        row = WebcakeWebhookInbox.objects.select_for_update().get(pk=pk)
        if row.state != 'accepted' or row.review_decision or not same_customer(row.payload, payload):
            return False
        source = (WebcakeSourceOrder.objects.select_for_update()
                  .filter(organization_id=row.organization_id, display_id=row.display_id, details__page_id=str(row.page_id)).first())
        report = WebcakeReportOrder.objects.select_for_update().select_related('binding').filter(source=source, state='accepted').first() if source else None
        if report is None:
            return False
        before = {'amount': str(report.amount), 'currency': report.currency, 'binding': report.binding.attribution_key,
                  'revision': report.revision, 'date': str(report.date), 'code': code_of(row.payload),
                  'payload_hash': row.payload_hash, 'reason': row.reason}
        order = report.order
        report.order = None
        report.save(update_fields=['order'])
        if order:
            order.delete()  # PROTECT (settlement, company source) raises: the whole order is left as it was
        report.delete()
        from crm_domain.report_publication import record_publication
        record_publication('webcake', f'{source.source_id}:recount-{uuid.uuid4().hex[:8]}', before['date'], before['date'])
        row.state, row.reason, row.next_attempt_at = 'pending', 'received', timezone.now()
        row.save(update_fields=['state', 'reason', 'next_attempt_at'])
        new_amount, new_currency = priced(payload)
        Audit.objects.create(actor_uuid=uuid.UUID(int=0), action=ACTION, kind='webcake', object_uuid=row.pk,
                             reason='04/12/2026 người dùng duyệt: đơn đã tính được POS sửa/hủy, tính lại theo bản POS mới nhất',
                             before=before, after={'code': code_of(payload), 'status': str(payload.get('status') or ''),
                                                   'package_amount': str(new_amount), 'package_currency': new_currency})
        return True


class Command(BaseCommand):
    help = 'Count again the counted POS orders changed on POS afterwards (ADR-0137); dry run unless --commit.'

    def add_arguments(self, parser):
        parser.add_argument('--team', required=True)
        parser.add_argument('--from', dest='date_from', required=True, help='YYYY-MM-DD, not before this month')
        parser.add_argument('--all', action='store_true', help='also counted orders whose person stays the same')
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
        picked, groups, skipped, money = [], Counter(), Counter(), defaultdict(lambda: [Decimal(0), Decimal(0)])
        for shop in PosShop.objects.filter(team_uuid=team, enabled=True, key__isnull=False):
            key = pos_client.read_key(shop.key_id)
            if not key:
                self.stdout.write(f'Shop {shop.shop_id}: không đọc được khóa, bỏ qua.')
                continue
            newest, at = {}, first  # only the small payload is kept (the history worker has 256 MB)
            while at < now:
                for order in pos_client.iter_orders(key, shop.shop_id, at.timestamp(), min(at + WINDOW, now).timestamp(), max_pages=None):
                    oid = str(order.get('id'))
                    moment = pos_orders.created_at(order)
                    payload, reason = (None, 'old') if moment is None or moment < first else pos_orders.to_payload(order, shop.shop_id, field_map, team)
                    if reason:
                        newest.pop(oid, None)
                        continue
                    newest[oid] = payload
                at += WINDOW
            for payload in newest.values():
                row = WebcakeWebhookInbox.objects.filter(team_uuid=team, display_id=payload['display_id'], state='accepted').first()
                if row is None or without_ads(row.payload) == without_ads(payload):
                    continue  # unchanged, or only the person changes (apply_pos_campaigns)
                canceled = payload.get('status') == getattr(pos_orders, 'CANCELED', 'pos_canceled')
                moves = code_of(row.payload) != code_of(payload)
                if row.review_decision:
                    skipped['người duyệt đã quyết'] += 1
                elif not same_customer(row.payload, payload):
                    skipped['đổi số điện thoại hoặc giờ tạo'] += 1
                elif not (moves or o['all']):
                    skipped['cùng người (cần --all)'] += 1
                else:
                    kind = 'đã hủy trên POS' if canceled else 'đổi gói/tiền'
                    groups[kind] += 1
                    old, cur = priced(row.payload)
                    new, _ = priced(payload)
                    if cur and not canceled:
                        money[cur][0] += old or 0
                        money[cur][1] += new or 0
                    elif cur:
                        money[cur][0] += old or 0
                    picked.append((shop.shop_id, row.pk, payload))
        for kind, n in groups.most_common():
            self.stdout.write(f'{kind}: {n} đơn')
        for cur, (old, new) in sorted(money.items()):
            self.stdout.write(f'Tiền gói theo bản đã tính → bản POS mới: {old:,.0f} → {new:,.0f} {cur}')
        for why, n in skipped.most_common():
            self.stdout.write(f'Giữ nguyên ({why}): {n} đơn')
        self.stdout.write(f'Tổng: {len(picked)} đơn tính lại' + ('' if o['commit'] else ' (chạy thử, chưa ghi gì)'))
        if not o['commit']:
            return
        done = kept = refused = 0
        for shop_id, pk, payload in picked:
            try:
                if not reset(pk, payload):
                    continue
            except ProtectedError:
                kept += 1
                continue
            try:
                pos_orders.ingest(config, payload, shop_id)
                done += 1
            except ValidationError:
                refused += 1  # the receiving path audits it; the order waits in "Cần kiểm tra"
        self.stdout.write(f'Đã đưa {done} đơn đi tính lại' + (f'; {kept} đơn đã dùng ở nơi khác nên giữ nguyên' if kept else '')
                          + (f'; {refused} đơn bị từ chối khi nhận, chờ kiểm tra' if refused else ''))
