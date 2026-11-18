"""Company Excel rows already waiting as duplicates: keep only the first order (user decision 18/11/2026).

Same phone + product + day. If CRM already holds an order for that key, every waiting row is
dropped; otherwise the earliest waiting row (source time, then file row, then UUID) is recorded
and the rest are dropped. Reads stored rows only and is safe to run again.
"""
from collections import defaultdict
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone
from crm_domain.company_orders import DUPLICATE_REASON, KIND, create_order, duplicate_key
from crm_domain.models import Audit, CompanyOrderSource, Order, WriteLock


def claimed(key, date):
    """True when an order for this key is already in CRM (company or legacy)."""
    if CompanyOrderSource.objects.filter(duplicate_key=key, state='accepted').exists():
        return True
    for order in Order.objects.filter(date=date, company_source__isnull=True).prefetch_related('lines'):
        if any(duplicate_key(order.customer_phone, line.product, order.date) == key for line in order.lines.all()):
            return True
    return False


class Command(BaseCommand):
    help = 'Keep only the first order among waiting company Excel duplicates (--dry-run to count only).'

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true')

    def handle(self, *args, **options):
        counts = {'accepted': 0, 'excluded': 0}
        with transaction.atomic():
            WriteLock.objects.select_for_update().get(pk=1)
            groups = defaultdict(list)
            for item in CompanyOrderSource.objects.select_for_update().filter(state='pending').select_related('batch'):
                groups[item.duplicate_key].append(item)
            now = timezone.now()
            for key, items in groups.items():
                items.sort(key=lambda i: (i.row.get('placed_at') or '', i.row_number, str(i.pk)))
                keep = None if claimed(key, items[0].date) else items[0]
                for item in items:
                    actor = {'employee_uuid': str(item.batch.actor_uuid)}
                    if item is keep:
                        create_order(item, actor); reason = 'Tự ghi nhận: đơn đầu tiên của nhóm trùng'
                    else:
                        item.state = 'excluded'; reason = DUPLICATE_REASON
                    item.reason, item.resolved_at, item.version = reason, now, item.version + 1
                    item.save()
                    Audit.objects.create(actor_uuid=item.batch.actor_uuid, action='company_order.' + ('keep' if item is keep else 'exclude'),
                                         kind=KIND, object_uuid=item.pk, reason=reason,
                                         after={'state': item.state, 'order_uuid': str(item.order_id) if item.order_id else None, 'auto': True})
                    counts['accepted' if item is keep else 'excluded'] += 1
            self.stdout.write(f"groups={len(groups)} accepted={counts['accepted']} excluded={counts['excluded']}")
            if options['dry_run']:
                transaction.set_rollback(True)
                self.stdout.write('dry run: rolled back')
