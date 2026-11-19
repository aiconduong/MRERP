"""Fill the empty address of Webcake Orders from the webhook evidence (the same text the review screen shows).

Dry run by default: prints counts only. ``--apply`` writes ``customer_address`` and nothing else, and only where it is
empty, so running it twice changes nothing. ``--codes-out`` writes the filled order codes (no customer data) so the
fill can be undone exactly.
"""
from django.core.management.base import BaseCommand
from django.db import transaction
from crm_domain.models import Order, WebcakeReportOrder, WebcakeWebhookInbox
from crm_domain.webcake_address import address_text


class Command(BaseCommand):
    help = 'Fill empty customer_address of Webcake orders from webhook payloads (dry run unless --apply).'

    def add_arguments(self, parser):
        parser.add_argument('--apply', action='store_true')
        parser.add_argument('--codes-out', default='')

    def handle(self, *args, apply=False, codes_out='', **options):
        links = list(WebcakeReportOrder.objects.filter(order__source='Webcake', order__customer_address='')
                     .values_list('order_id', 'source__organization_id', 'source__display_id'))
        wanted = {(org, display) for _, org, display in links}
        payloads = {}
        for org, display, payload in WebcakeWebhookInbox.objects.filter(display_id__in={d for _, d in wanted}) \
                .order_by('last_received_at').values_list('organization_id', 'display_id', 'payload').iterator():
            if (org, display) in wanted:
                payloads[(org, display)] = payload  # latest delivery wins
        fills = {}
        for order_id, org, display in links:
            text = address_text(payloads.get((org, display)))
            if text:
                fills[order_id] = text
        no_evidence = sum(1 for _, org, display in links if (org, display) not in payloads)
        self.stdout.write(f'empty={len(links)} fillable={len(fills)} no_payload={no_evidence} '
                          f'payload_without_address={len(links) - len(fills) - no_evidence}')
        if not apply:
            self.stdout.write('dry run: nothing written')
            return
        done = []
        with transaction.atomic():
            for order_id, text in fills.items():
                if Order.objects.filter(pk=order_id, source='Webcake', customer_address='').update(customer_address=text):
                    done.append(order_id)
        if codes_out:
            codes = Order.objects.filter(pk__in=done).values_list('code', flat=True)
            with open(codes_out, 'w', encoding='utf-8') as out:
                out.write('\n'.join(sorted(codes)) + '\n')
        self.stdout.write(f'filled={len(done)}')
