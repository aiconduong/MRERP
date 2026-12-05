"""ADR-0133 (user 04/12/2026: "Duyệt, cả đơn đã tính"): POS orders of this month are read again from POS once, for one
Team, and the person of an order whose link names one of the Team's own Google/Facebook campaigns is the campaign's
Ads code (form Ads field → campaign → POS marketer → link).

- An order not counted yet goes through the POS reader's usual path again (ADR-0111); the usual rules decide.
- An order already counted whose only change is that Ads code is moved, in one transaction, to the binding of the
  campaign's code (the person who holds it in ERP, else "Chưa nhận diện · CODE", ADR-0128): the money and the day stay,
  the report row gets a new revision and the month is published again. Each move is audited (pos_campaign.moved).
- A counted order with any other change, or one a reviewer decided, is only listed and never touched.

Current month only. Must run where POS can be read (the history worker image). Dry run by default; --commit writes.
Phones and names are never printed."""
import uuid
from collections import Counter
from datetime import date, datetime, time, timedelta

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from crm_domain import pos_client, pos_orders
from crm_domain.models import (Audit, Order, PosConnection, PosShop, WebcakeDeliveryEvidence, WebcakeReportBinding,
                               WebcakeReportOrder, WebcakeSourceOrder, WebcakeWebhookInbox)
from crm_domain.webcake_test import ZONE

WINDOW = timedelta(minutes=20)
ACTION = 'pos_campaign.moved'


def code_of(payload):
    return str(((payload or {}).get('fields') or {}).get('radio', {}).get('ads') or '').strip().upper()


def with_code(details, code):
    """The stored order details with the form Ads code replaced (only when they carry one)."""
    details = dict(details or {})
    fields = details.get('fields')
    if isinstance(fields, dict) and isinstance(fields.get('radio'), dict) and 'ads' in fields['radio']:
        details['fields'] = dict(fields, radio=dict(fields['radio'], ads=code))
    return details


def person_of(ctx, team, code):
    """The person of the Team who holds the code now, found as the receiving rules find it (ERP codes, the codes
    CPQC knows and the Team's code table; a code of two people names nobody). None when nobody holds it."""
    from crm_domain.ads_code_fix import canonical_code
    from crm_domain.webcake_order_attribution import references
    right = canonical_code(team, code)
    found = {e['uuid']: e for e in references(ctx or {}, team) if ' '.join(str(e.get('code') or '').upper().split()) in {code, right}}
    return next(iter(found.values())) if len(found) == 1 else None


def move(team, ctx, pk, payload, code):
    """Move one counted order to the campaign code's binding. Returns (old key, new key) or None when it no longer
    qualifies (changed meanwhile, already moved)."""
    from crm_domain.ads_code_fix import CODE_KEY, CODE_NAME, code_person
    from crm_domain.report_publication import record_publication
    from crm_domain.webcake_webhook import digest, only_ads_differs
    with transaction.atomic():
        row = WebcakeWebhookInbox.objects.select_for_update().get(pk=pk)
        if row.state != 'accepted' or row.review_decision or code_of(row.payload) == code or not only_ads_differs(row.payload, payload):
            return None
        source = (WebcakeSourceOrder.objects.select_for_update()
                  .filter(organization_id=row.organization_id, display_id=row.display_id, details__page_id=str(row.page_id)).first())
        report = WebcakeReportOrder.objects.select_for_update().filter(source=source, state='accepted').first() if source else None
        if report is None:
            return None
        old = report.binding
        person = person_of(ctx, team, code)
        # The binding a new order with this code gets: the ERP person who holds it, else the code (ADR-0122/0128).
        key, holder = ('employee:' + person['uuid'], person['uuid']) if person else (CODE_KEY + code, code_person(team, code))
        new, _ = WebcakeReportBinding.objects.get_or_create(
            organization_id=old.organization_id, page_id=old.page_id, attribution_key=key,
            defaults=dict(employee_uuid=uuid.UUID(holder), team_uuid=old.team_uuid, employee_code=code,
                          date_from=old.date_from, new_orders_from=old.new_orders_from, price_mode=old.price_mode,
                          amount=old.amount, currency=old.currency, reporting_enabled=old.reporting_enabled))
        if new.pk == old.pk or str(new.team_uuid) != str(old.team_uuid) or str(new.employee_uuid) != holder:
            return None  # nothing written yet: an odd existing binding is left for a person to look at
        before = {'binding': old.attribution_key, 'code': code_of(row.payload), 'payload_hash': row.payload_hash,
                  'revision': report.revision}
        report.binding = new
        report.revision += 1
        report.save(update_fields=['binding', 'revision', 'updated_at'])
        record_publication('webcake', f'{source.source_id}:{report.revision}', report.date, report.date)
        source.details = with_code(source.details, code)
        source.save(update_fields=['details'])
        person, name = new.employee_uuid, (person or {}).get('name') or CODE_NAME + code
        if report.order_id:
            Order.objects.filter(pk=report.order_id).update(employee_uuid=person, employee_name=name)
        WebcakeDeliveryEvidence.objects.get_or_create(receipt=row, payload_hash=row.payload_hash, defaults={'payload': row.payload})
        row.payload, row.payload_hash, row.employee_uuid = payload, digest(payload), person
        row.save(update_fields=['payload', 'payload_hash', 'employee_uuid'])
        WebcakeDeliveryEvidence.objects.get_or_create(receipt=row, payload_hash=row.payload_hash, defaults={'payload': payload})
        Audit.objects.create(actor_uuid=uuid.UUID(int=0), action=ACTION, kind='webcake', object_uuid=row.pk,
                             reason='04/12/2026 người dùng duyệt: đơn POS theo campaign, cả đơn đã tính',
                             before=before, after={'binding': new.attribution_key, 'code': code,
                                                   'payload_hash': row.payload_hash, 'revision': report.revision})
        return before['binding'], new.attribution_key


class Command(BaseCommand):
    help = 'Read POS orders again for the campaign rule (ADR-0133); dry run unless --commit.'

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
        hits, moves, kept, decided, missing, days = [], [], Counter(), 0, 0, Counter()
        for shop in PosShop.objects.filter(team_uuid=team, enabled=True, key__isnull=False):
            key = pos_client.read_key(shop.key_id)
            if not key:
                self.stdout.write(f'Shop {shop.shop_id}: không đọc được khóa, bỏ qua.')
                continue
            # Only the small payload of an order the campaign names is kept (the history worker has 256 MB).
            newest, at = {}, first
            while at < now:
                for order in pos_client.iter_orders(key, shop.shop_id, at.timestamp(), min(at + WINDOW, now).timestamp(), max_pages=None):
                    oid = str(order.get('id'))
                    moment = pos_orders.created_at(order)
                    payload, reason = (None, 'old') if moment is None or moment < first else pos_orders.to_payload(order, shop.shop_id, field_map, team)
                    code = '' if reason else pos_orders.campaign_code(team, payload.get('location'))
                    if not code or code_of(payload) != code:
                        newest.pop(oid, None)  # the last version read wins; the form's own Ads field decides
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
                from crm_domain.webcake_webhook import only_ads_differs
                if row.review_decision:
                    decided += 1
                elif row.state == 'accepted' and only_ads_differs(row.payload, payload):
                    moves.append((row.pk, payload, code, f'{old or "trống"} → {code}'))
                elif row.state == 'accepted':
                    kept[f'{old or "trống"} → {code}'] += 1
                else:
                    hits.append((shop.shop_id, payload))
                    days[str(row.source_day)] += 1
        for day, n in sorted(days.items()):
            self.stdout.write(f'{day}: {n} đơn chưa tính')
        if moves:
            self.stdout.write('Đã tính, chuyển người: ' + ', '.join(f'{k} {n}' for k, n in Counter(m[3] for m in moves).most_common()))
        if kept:
            self.stdout.write('Đã tính, đơn có thay đổi khác nên giữ nguyên: ' + ', '.join(f'{k} {n}' for k, n in kept.most_common()))
        if decided:
            self.stdout.write(f'Người duyệt đã quyết, giữ nguyên: {decided} đơn')
        if missing:
            self.stdout.write(f'Chưa có trong CRM (bộ đọc POS sẽ tự nhận): {missing} đơn')
        self.stdout.write(f'Tổng: {len(hits)} đơn đọc lại, {len(moves)} đơn chuyển người'
                          + ('' if o['commit'] else ' (chạy thử, chưa ghi gì)'))
        if not o['commit']:
            return
        done = moved = 0
        for shop_id, payload in hits:
            try:
                pos_orders.ingest(config, payload, shop_id)
                done += 1
            except ValidationError:
                continue  # refused by the receiving rules; the receiving path already audits it
        from crm_domain.webcake_sync import authorize
        from crm_domain.webcake_webhook import for_page
        people = {}
        for pk, payload, code, _ in moves:
            page = WebcakeWebhookInbox.objects.values_list('page_id', flat=True).get(pk=pk)
            if page not in people:
                c = for_page(config, page)
                people[page] = authorize(c) if c else None
            if people[page] is None:
                continue  # the page is not a receiving page of the Team any more
            moved += bool(move(team, people[page], pk, payload, code))
        self.stdout.write(f'Đã đọc lại {done} đơn, đã chuyển {moved} đơn.')
