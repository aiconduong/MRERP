"""ADR-0127 (user 03/12/2026: "theo cả bảng biệt danh"): POS orders read before the nickname rule and dropped as
"form thiếu mã Ads" although their link names someone by a nickname ('187👘77', '4Dtu01', 'H1') are checked again.

For one Team, from a day of the current month: every POS receipt excluded as ads_code_missing_excluded, never decided by
a reviewer, whose link now gives a nickname, gets that nickname as its Ads code exactly as the POS reader writes it
today (so the next POS read is the same order, not a change) and waits to be processed again like a new order. Then
the usual rules decide: a repeat or a blacklisted phone is still dropped, a nickname nobody holds counts for the Team
under "Nhân sự mới · NICKNAME" (ADR-0122). Dry run by default; --commit writes. Phones and names are never printed."""
import uuid
from collections import Counter, defaultdict
from datetime import date

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from crm_domain.models import Audit, WebcakeWebhookInbox
from crm_domain.pos_orders import utm_code

ACTION = 'utm_nickname.applied'


def with_code(payload, code):
    payload = dict(payload or {})
    fields = dict(payload.get('fields') or {})
    radio = dict(fields.get('radio') or {})
    if radio.get('ads') not in (None, ''):
        return None
    radio['ads'] = code
    fields['radio'] = radio
    payload['fields'] = fields
    return payload


class Command(BaseCommand):
    help = 'Check again POS orders dropped for a missing Ads code whose link gives a nickname (dry run unless --commit).'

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
        rows = (WebcakeWebhookInbox.objects.filter(team_uuid=team, source_day__gte=start, state='excluded',
                                                   reason='ads_code_missing_excluded', last_trace_id__startswith='pos-')
                .order_by('source_day', 'pk'))
        hits, days, words = [], defaultdict(int), Counter()
        for row in rows.only('pk', 'payload', 'source_day', 'review_decision'):
            if row.review_decision:
                continue
            code = utm_code((row.payload or {}).get('location'))
            if code and with_code(row.payload, code) is not None:
                hits.append(row.pk)
                days[str(row.source_day)] += 1
                words[code] += 1
        for day, n in sorted(days.items()):
            self.stdout.write(f'{day}: {n} đơn')
        self.stdout.write('Biệt danh: ' + ', '.join(f'{w} {n}' for w, n in words.most_common(20)))
        self.stdout.write(f'Tổng: {len(hits)} đơn' + ('' if o['commit'] else ' (chạy thử, chưa ghi gì)'))
        if not o['commit'] or not hits:
            return
        from crm_domain.webcake_webhook import digest
        done = 0
        for pk in hits:
            with transaction.atomic():
                row = WebcakeWebhookInbox.objects.select_for_update().get(pk=pk)
                if row.state != 'excluded' or row.reason != 'ads_code_missing_excluded' or row.review_decision:
                    continue
                code = utm_code((row.payload or {}).get('location'))
                payload = with_code(row.payload, code) if code else None
                if payload is None:
                    continue
                before = {'payload_hash': row.payload_hash, 'state': row.state, 'reason': row.reason}
                row.payload, row.payload_hash = payload, digest(payload)
                row.state, row.reason, row.next_attempt_at = 'pending', 'received', timezone.now()
                row.save(update_fields=['payload', 'payload_hash', 'state', 'reason', 'next_attempt_at'])
                Audit.objects.create(actor_uuid=uuid.UUID(int=0), action=ACTION, kind='webcake', object_uuid=row.pk,
                                     reason='03/12/2026 người dùng duyệt: biệt danh trên link là mã Ads (ADR-0127)',
                                     before=before, after={'payload_hash': row.payload_hash, 'ads': code})
                done += 1
        self.stdout.write(f'Đã đưa {done} đơn về chờ xử lý lại.')
