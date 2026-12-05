"""ADR-0125 (user 03/12/2026): "hồi tố các đơn đưa vào sai quy tắc blacklist" — "tháng 12 thôi, nhưng phải cập nhật
blacklist trước"; "Loại hết theo danh sách".

Excludes the accepted orders of one Team, from a day of the current month, whose phone is blocked by the blacklist as
it is now (the shared file matched by phone_key, plus the Team's own Sheet list). Dry run by default; --commit writes.
Same steps as webcake_reconcile.drop_cancelled: the report row turns excluded, its Order is deleted (an Order already
used elsewhere is PROTECTed and is reported, not forced), the inbox row says phone_blacklisted. Phones never printed."""
import uuid
from collections import defaultdict
from datetime import date
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import ProtectedError
from django.utils import timezone

from crm_domain.models import Audit, WebcakeReportOrder, WebcakeWebhookInbox
from crm_domain.webcake_blacklist import BlacklistUnavailable, check, normalize_phone


class Command(BaseCommand):
    help = 'ADR-0125: exclude this month\'s accepted orders of one Team whose phone is blacklisted (dry run unless --commit).'

    def add_arguments(self, parser):
        parser.add_argument('--team', required=True)
        parser.add_argument('--from', dest='date_from', required=True, help='YYYY-MM-DD, not before this month')
        parser.add_argument('--commit', action='store_true')
        parser.add_argument('--allow-closed-month', action='store_true', help='Only with the user\'s own approval.')

    def handle(self, *args, **o):
        try:
            team = str(uuid.UUID(o['team']))
            start = date.fromisoformat(o['date_from'])
        except ValueError:
            raise CommandError('Team UUID hoặc ngày không hợp lệ.') from None
        if start < timezone.localdate().replace(day=1) and not o['allow_closed_month']:
            raise CommandError('Ngày bắt đầu thuộc tháng đã qua; người dùng chỉ duyệt hồi tố tháng hiện tại.')
        hits = []
        try:
            for report in (WebcakeReportOrder.objects.filter(state='accepted', binding__team_uuid=team, date__gte=start)
                           .select_related('source').order_by('date', 'pk')):
                try:
                    phone = normalize_phone(str((report.source.details or {}).get('phone_number') or ''))
                except ValueError:
                    continue
                if check(phone, team)[1]:
                    hits.append(report)
        except BlacklistUnavailable:
            raise CommandError('Chưa đọc được blacklist; không làm gì.') from None
        days = defaultdict(lambda: [0, defaultdict(Decimal)])
        for r in hits:
            days[str(r.date)][0] += 1
            days[str(r.date)][1][r.currency] += r.amount or 0
        for day, (n, money) in sorted(days.items()):
            self.stdout.write(f'{day}: {n} đơn · ' + ', '.join(f'{v} {k}' for k, v in sorted(money.items())))
        self.stdout.write(f'Tổng: {len(hits)} đơn' + ('' if o['commit'] else ' (chạy thử, chưa ghi gì)'))
        if not o['commit'] or not hits:
            return
        done, kept, total = 0, 0, defaultdict(Decimal)
        for r in hits:
            try:
                with transaction.atomic():
                    report = WebcakeReportOrder.objects.select_for_update().select_related('source').get(pk=r.pk)
                    if report.state != 'accepted':
                        continue
                    order = report.order
                    report.state, report.reason, report.order = 'excluded', 'phone_blacklisted', None
                    report.revision += 1
                    report.save()
                    if order:
                        order.delete()
                    source = report.source
                    WebcakeWebhookInbox.objects.filter(organization_id=source.organization_id, display_id=source.display_id,
                                                       page_id=(source.details or {}).get('page_id')).update(
                        state='excluded', reason='phone_blacklisted', next_attempt_at=None, processed_at=timezone.now())
                    done += 1
                    total[report.currency] += report.amount or 0
            except ProtectedError:
                kept += 1  # the Order is already used (settlement, company source): left for a person to look at
        Audit.objects.create(actor_uuid=uuid.UUID(int=0), action='team_blacklist.retroactive', kind='webcake',
                             object_uuid=uuid.UUID(team), reason='ADR-0125 hồi tố tháng hiện tại',
                             after={'team_uuid': team, 'from': str(start), 'orders': done, 'protected': kept,
                                    'amount': {k: str(v) for k, v in total.items()}})
        self.stdout.write(f'Đã loại {done} đơn' + (f'; {kept} đơn đã được dùng ở nơi khác nên giữ nguyên' if kept else ''))
