"""ADR-0085: apply the automatic drop rules once to orders already waiting in review.

Reads only stored receipt data (no Facebook or ERP calls) and is safe to run again.
The first order of each duplicate group is queued for the ordinary worker, which
records it as usual; later repeats, malformed phones, orders with no product and
blacklisted phones are excluded with the same reasons the worker uses for new orders.
"""
import hashlib
from collections import Counter
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone
from crm_domain.models import WebcakeWebhookInbox
from crm_domain.webcake_blacklist import lock
from crm_domain.webcake_review import later_duplicate, blacklisted
from crm_domain.webcake_webhook import for_page, auto_exclude, customer_phone_invalid


def decide(row):
    """The drop rule for one waiting order, or 'queue_first' / None (stays as it is)."""
    if customer_phone_invalid(row.payload):
        return 'invalid_phone_auto_excluded'
    if row.reason == 'book_selection_missing' and not row.normalized.get('selection_unread'):
        return 'no_product_auto_excluded'
    if row.normalized_phone and blacklisted(row):
        return 'phone_blacklisted'
    if row.duplicate_group and later_duplicate(row):
        return 'duplicate_auto_excluded'
    if row.reason == 'suspected_duplicate':
        return 'queue_first'
    return None


class Command(BaseCommand):
    help = 'Apply the ADR-0085 drop rules to orders already waiting in review (--dry-run to count only).'

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true')

    def handle(self, *args, **options):
        dry = options['dry_run']
        if dry:
            # Run the real rules inside one transaction and roll everything back:
            # the counts are exactly what an applied run would do now.
            with transaction.atomic():
                counts, waiting = self.resolve()
                transaction.set_rollback(True)
        else:
            counts, waiting = self.resolve()
        mode = 'dry-run' if dry else 'applied'
        self.stdout.write(f'{mode} waiting={waiting} ' + ' '.join(f'{k}={v}' for k, v in sorted(counts.items())))

    def resolve(self):
        from crm_domain.webcake_test import config  # looked up at run time (tests patch it)
        current = config()
        counts = Counter()
        pks = list(WebcakeWebhookInbox.objects.filter(state='pending').order_by('received_at', 'pk').values_list('pk', flat=True))
        for pk in pks:
            with transaction.atomic():
                initial = WebcakeWebhookInbox.objects.get(pk=pk)
                # Same lock order as the worker: customer/day, then product group, then receipt.
                if initial.normalized_phone and initial.source_day:
                    lock('customer-day:' + hashlib.sha256((initial.organization_id + '|' + initial.normalized_phone + '|'
                                                           + str(initial.source_day)).encode()).hexdigest())
                if initial.duplicate_group:
                    lock('group:' + initial.duplicate_group)
                row = WebcakeWebhookInbox.objects.select_for_update().get(pk=pk)
                if row.state != 'pending':
                    continue
                verdict = decide(row)
                if verdict is None:
                    counts['unchanged'] += 1
                    continue
                if verdict == 'queue_first':
                    # The ordinary worker records it now that its repeats no longer hold it.
                    row.next_attempt_at = timezone.now(); row.review_version += 1
                    row.save(update_fields=['next_attempt_at', 'review_version'])
                    counts[verdict] += 1
                    continue
                c = for_page(current, row.page_id)
                if not c:
                    counts['no_page_config'] += 1
                    continue
                auto_exclude(row, c, verdict)
                counts[verdict] += 1
        return counts, len(pks)
