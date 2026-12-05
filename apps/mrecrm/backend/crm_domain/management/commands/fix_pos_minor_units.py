"""03/12/2026 (user: "Sửa và tính lại"): THB and MYR orders read from Pancake POS before the fix were counted 100 times
too high (POS gives those shops' money in 1/100, see pos_orders.MINOR_UNITS).

For one Team, from a day of the current month, every POS order whose priced text CRM wrote from the POS amount
('Buy N "…" = 47000 THB + Free Shipping') is corrected in each place that keeps the money: the receipt (its payload,
so the next POS read is the same order and not a conflict, and its normalized price), the source order and the report
row (amount, revision, publication). Only receipts last received before --before are touched (the POS reader is stopped
while this runs), and a receipt already corrected is never corrected twice. Dry run by default; --commit writes.
A day of a closed month needs --allow-closed-month (user, 03/12/2026: "Sửa cả tháng 11" for Malaysia 26–30/11).
Phones and names are never read or printed."""
import re
import uuid
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from crm_domain.models import Audit, WebcakeReportOrder, WebcakeSourceOrder, WebcakeWebhookInbox
from crm_domain.pos_orders import MINOR_UNITS, whole_units

ACTION = 'pos_minor_units.fixed'
# The old POS reader (money in 1/100) was stopped on prod at this moment (backup-minor-20261203/before.txt); every read
# after it is already in whole units. A receipt is corrected only when its stored payload came from a read before it
# (the 03/12 Thai dry run showed new whole-unit orders would otherwise be divided a second time).
OLD_READER_UNTIL = datetime.fromisoformat('2026-12-03T03:31:56+00:00')
# Exactly the text pos_orders.to_delivery writes from a POS amount: quoted item names (a form's own wording is left alone).
GENERATED = re.compile(r'^(Buy \d+ (?:"[^"]*" )+= )(\d+(?:\.\d+)?)( ([A-Z]{3}) \+ Free Shipping)$')


def corrected(text):
    """(old amount, new amount, new text) for a priced text CRM wrote from a THB/MYR POS amount, else None."""
    match = GENERATED.match(str(text or ''))
    if not match or match.group(4) not in MINOR_UNITS:
        return None
    old = Decimal(match.group(2))
    new = whole_units(old, match.group(4))
    return old, new, f'{match.group(1)}{new:g}{match.group(3)}'


def fixed_payload(payload):
    """(corrected payload, (old, new, new text), old text) for a receipt whose priced text needs correcting, else None."""
    fields = dict((payload or {}).get('fields') or {})
    radio = dict(fields.get('radio') or {})
    fix = corrected(radio.get('goi'))
    if not fix:
        return None
    old_text, radio['goi'] = radio['goi'], fix[2]
    fields['radio'] = radio
    return {**payload, 'fields': fields}, fix, old_text


def read_by_old_reader(row):
    from crm_domain.models import WebcakeDeliveryEvidence
    read = WebcakeDeliveryEvidence.objects.filter(receipt=row, payload_hash=row.payload_hash).first()
    return bool(read and read.received_at <= OLD_READER_UNTIL)


def conflict_only_from_scale(row, new_hash):
    """An accepted receipt marked content_conflict only because POS was read again in whole units after the fix: its
    newest POS read is exactly the corrected order (the 4 Malaysia orders of 28–30/11). Any other change stays a conflict."""
    from crm_domain.models import WebcakeDeliveryEvidence
    if row.state != 'accepted' or row.reason != 'content_conflict':
        return False
    latest = WebcakeDeliveryEvidence.objects.filter(receipt=row).order_by('-pk').first()
    return bool(latest and latest.payload_hash == new_hash)


def fix_normalized(normalized, old_text, old, new, new_text):
    normalized = dict(normalized or {})
    if normalized.get('combo') == old_text:
        normalized['combo'] = new_text
    if normalized.get('amount') not in (None, '') and Decimal(str(normalized['amount'])) == old:
        normalized['amount'] = str(new)
    return normalized


class Command(BaseCommand):
    help = 'Correct THB/MYR POS orders counted 100 times too high (dry run unless --commit).'

    def add_arguments(self, parser):
        parser.add_argument('--team', required=True)
        parser.add_argument('--from', dest='date_from', required=True, help='YYYY-MM-DD, not before this month')
        parser.add_argument('--before', help='ISO time; receipts last received after it are left alone (default: now)')
        parser.add_argument('--commit', action='store_true')
        # 03/12/2026 (user: "Sửa cả tháng 11"): Malaysia POS orders of 26–30/11 are corrected too.
        parser.add_argument('--allow-closed-month', action='store_true', help="Only with the user's own approval.")

    def handle(self, *args, **o):
        try:
            team = str(uuid.UUID(o['team']))
            start = date.fromisoformat(o['date_from'])
            before = datetime.fromisoformat(o['before']) if o.get('before') else timezone.now()
        except ValueError:
            raise CommandError('Team UUID, ngày hoặc giờ không hợp lệ.') from None
        if timezone.is_naive(before):
            raise CommandError('--before cần có múi giờ.')
        if start < timezone.localdate().replace(day=1) and not o['allow_closed_month']:
            raise CommandError('Ngày bắt đầu thuộc tháng đã qua; người dùng chỉ duyệt tính lại tháng hiện tại.')
        done = set(Audit.objects.filter(action=ACTION).values_list('object_uuid', flat=True))
        rows = (WebcakeWebhookInbox.objects.filter(team_uuid=team, source_day__gte=start, last_trace_id__startswith='pos-',
                                                   last_received_at__lte=before)
                .exclude(pk__in=done).order_by('source_day', 'pk'))
        hits = []
        for row in rows.only('pk', 'payload', 'payload_hash', 'source_day', 'state'):
            radio = ((row.payload or {}).get('fields') or {}).get('radio') or {}
            fix = corrected(radio.get('goi'))
            if fix and read_by_old_reader(row):
                hits.append((row.pk, fix))
        days = defaultdict(lambda: [0, 0, defaultdict(lambda: [Decimal(0), Decimal(0)])])
        states = defaultdict(int)
        from crm_domain.webcake_webhook import digest
        conflicts = 0
        for pk, (old, new, _) in hits:
            row = WebcakeWebhookInbox.objects.only('source_day', 'state', 'reason', 'normalized', 'payload').get(pk=pk)
            day = days[str(row.source_day)]
            day[0] += 1
            states[row.state] += 1
            conflicts += conflict_only_from_scale(row, digest(fixed_payload(row.payload)[0]))
            if row.state == 'accepted':
                day[1] += 1
                money = day[2][(row.normalized or {}).get('currency') or '?']
                money[0] += old; money[1] += new
        for day, (n, counted, money) in sorted(days.items()):
            self.stdout.write(f'{day}: {n} đơn ({counted} đã tính) · ' + ', '.join(
                f'{k} {a} → {b}' for k, (a, b) in sorted(money.items())))
        self.stdout.write(f'Tổng: {len(hits)} đơn ' + str(dict(states)) + f', {conflicts} đơn bỏ "nội dung khác"'
                          + ('' if o['commit'] else ' (chạy thử, chưa ghi gì)'))
        if not o['commit'] or not hits:
            return
        from crm_domain.report_publication import record_publication
        fixed = reports = cleared = 0
        for pk, _ in hits:
            with transaction.atomic():
                row = WebcakeWebhookInbox.objects.select_for_update().get(pk=pk)
                if Audit.objects.filter(action=ACTION, object_uuid=row.pk).exists():
                    continue
                found = fixed_payload(row.payload)
                if not found or not read_by_old_reader(row):
                    continue
                payload, (old, new, text), old_text = found
                before = {'payload_hash': row.payload_hash, 'amount': str(old), 'reason': row.reason}
                row.payload, row.payload_hash = payload, digest(payload)
                row.normalized = fix_normalized(row.normalized, old_text, old, new, text)
                row.save(update_fields=['payload', 'payload_hash', 'normalized'])
                source = (WebcakeSourceOrder.objects.select_for_update()
                          .filter(organization_id=row.organization_id, display_id=row.display_id,
                                  details__page_id=str(row.page_id)).first())
                report = None
                if source:
                    details = dict(source.details or {})
                    if details.get('normalized'):
                        details['normalized'] = fix_normalized(details['normalized'], old_text, old, new, text)
                        source.details = details
                        source.save(update_fields=['details'])
                    report = WebcakeReportOrder.objects.select_for_update().filter(source=source).first()
                    if report and report.amount == old:
                        report.amount = new
                        report.revision += 1
                        report.save(update_fields=['amount', 'revision', 'updated_at'])
                        if report.state == 'accepted':
                            record_publication('webcake', f'{source.source_id}:{report.revision}', report.date, report.date)
                        reports += 1
                # The receipt takes back the reason its counted report row has (form_submitted), as before the re-read.
                if report and report.state == 'accepted' and conflict_only_from_scale(row, row.payload_hash):
                    row.reason = report.reason
                    row.save(update_fields=['reason'])
                    cleared += 1
                Audit.objects.create(actor_uuid=uuid.UUID(int=0), action=ACTION, kind='webcake', object_uuid=row.pk,
                                     reason='03/12/2026 người dùng duyệt: tiền POS THB/MYR chia 100',
                                     before=before, after={'payload_hash': row.payload_hash, 'amount': str(new),
                                                           'reason': row.reason, 'report': str(report.pk) if report else ''})
                fixed += 1
        self.stdout.write(f'Đã sửa {fixed} đơn nhận, {reports} dòng báo cáo, {cleared} đơn bỏ "nội dung khác".')
