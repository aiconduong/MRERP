"""ADR-0085: automatic drops in "Cần kiểm tra" and the one-off command for orders already waiting."""
from io import StringIO
from unittest.mock import patch
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone
from .models import Audit, Order, WebcakeReportOrder, WebcakeWebhookInbox
# Module imports, not class imports: a TestCase class imported here would run again in this module.
from . import test_webcake_dynamic as dynamic, test_webcake_team_mapping as books, test_webcake_webhook as webhook


class AutoDropTests(TestCase):
    setUp = webhook.WebhookTests.setUp
    send = webhook.WebhookTests.send
    process = webhook.WebhookTests.process

    def queue(self):
        self.client.force_authenticate(user=type('U', (), {'is_authenticated': True})(),
                                       token={**self.ctx, 'role': 'ceo', 'employee_uuid': str(self.ctx['employees'][0]['uuid'])})
        return self.client.get('/api/v1/crm/webcake/review/').data

    def test_malformed_or_short_phone_is_dropped_but_missing_name_waits(self):
        self.send(display_id=10, phone_number='12345')       # too few digits
        self.send(display_id=11, phone_number='09OO123456')  # letters
        self.send(display_id=12, phone_number='')            # missing
        self.send(display_id=13, full_name='')
        self.process()
        for display in ('10', '11', '12'):
            row = WebcakeWebhookInbox.objects.get(display_id=display)
            self.assertEqual((row.state, row.reason), ('excluded', 'invalid_phone_auto_excluded'))
        waiting = WebcakeWebhookInbox.objects.get(display_id='13')
        self.assertEqual((waiting.state, waiting.reason), ('pending', 'missing_customer_name'))
        self.assertEqual(WebcakeReportOrder.objects.count(), 0)
        queue = self.queue()
        self.assertEqual(queue['pending_count'], 1)
        self.assertEqual([r['display_id'] for r in queue['results']], ['13'])
        notes = Audit.objects.filter(action='webcake.review', after__decision='auto_exclude')
        self.assertEqual(notes.count(), 3)
        self.assertEqual({n.reason for n in notes}, {'Tự loại: SĐT sai'})

    def test_repeat_arriving_first_in_processing_still_loses_to_the_earlier_order(self):
        from .webcake_webhook import process_one
        self.send(); self.send(display_id=4)
        first, repeat = sorted(WebcakeWebhookInbox.objects.all(), key=lambda r: (r.received_at, int(r.display_id), str(r.pk)))
        with patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
            process_one(repeat.pk, self.c)
            process_one(first.pk, self.c)
        first.refresh_from_db(); repeat.refresh_from_db()
        self.assertEqual(first.state, 'accepted')
        self.assertEqual((repeat.state, repeat.reason), ('excluded', 'duplicate_auto_excluded'))
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)

    def test_reviewer_keep_decision_made_before_still_records_the_repeat(self):
        self.send(); self.process()
        self.send(display_id=4)
        WebcakeWebhookInbox.objects.filter(display_id='4').update(review_decision='keep')
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='4').state, 'accepted')
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 2)

    def test_command_dry_run_then_apply_then_nothing_left(self):
        # Orders queued before ADR-0085: two repeats held for review and one malformed phone.
        self.send(); self.send(display_id=4); self.send(display_id=5); self.send(display_id=6, phone_number='12')
        self.process()
        WebcakeWebhookInbox.objects.update(state='pending', reason='suspected_duplicate', next_attempt_at=None)
        WebcakeWebhookInbox.objects.filter(display_id='6').update(reason='invalid_customer_phone')
        WebcakeReportOrder.objects.all().delete(); Order.objects.all().delete()
        before = list(WebcakeWebhookInbox.objects.order_by('pk').values('pk', 'state', 'reason', 'review_version'))
        notes = Audit.objects.count()
        out = StringIO(); call_command('auto_resolve_review', '--dry-run', stdout=out)
        self.assertIn('dry-run waiting=4', out.getvalue())
        self.assertIn('duplicate_auto_excluded=2', out.getvalue())
        self.assertIn('invalid_phone_auto_excluded=1', out.getvalue())
        self.assertIn('queue_first=1', out.getvalue())
        self.assertEqual(list(WebcakeWebhookInbox.objects.order_by('pk').values('pk', 'state', 'reason', 'review_version')), before)
        self.assertEqual(Audit.objects.count(), notes)

        out = StringIO(); call_command('auto_resolve_review', stdout=out)
        self.assertIn('applied waiting=4', out.getvalue())
        self.process()
        first = WebcakeWebhookInbox.objects.get(display_id='3')
        self.assertEqual(first.state, 'accepted')
        self.assertEqual(set(WebcakeWebhookInbox.objects.filter(display_id__in=['4', '5']).values_list('reason', flat=True)),
                         {'duplicate_auto_excluded'})
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='6').reason, 'invalid_phone_auto_excluded')
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 1)

        out = StringIO(); call_command('auto_resolve_review', stdout=out)
        self.assertEqual(out.getvalue().strip(), 'applied waiting=0')


class AutoDropBookTests(TestCase):
    setUp = books.BookFlowTests.setUp
    send = dynamic.DynamicPageTests.send
    process = dynamic.DynamicPageTests.process

    def test_new_edu_choice_formats_are_read_and_unreadable_choice_waits(self):
        # 16/11 forms: these were taken for "no product" and must be recorded with their combo price.
        combo = 'Buy COMBO 2: 1 BOOK: " Chinese Language Literacy Handbook " + 1 BOOK: " 300 Chinese Phrasebook" + Note Book = 1499 PHP + Free shipping'
        usb = 'Buy 1 "SKETCHUP LIBRARY USB" = 1299 PHP + 80 PHP Shipping COD'
        self.send(display_id=50, phone_number='0900000050', fields={'radio': {'radio_input_1': combo, 'radio_input_2': 'CHINESE LANGUAGE LITERACY HANDBOOK'}})
        self.send(display_id=51, phone_number='0900000051', fields={'radio': {'radio_input_1': usb, 'radio_input_2': 'SKETCHUP LIBRARY USB'}})
        self.send(display_id=52, phone_number='0900000052', fields={'radio': {'radio_input_1': 'Gói đặc biệt tháng 11'}})
        self.process()
        combo_row = WebcakeWebhookInbox.objects.get(display_id='50')
        usb_row = WebcakeWebhookInbox.objects.get(display_id='51')
        self.assertEqual(combo_row.state, 'accepted', combo_row.reason)
        self.assertEqual((combo_row.normalized['amount'], combo_row.normalized['shipping']), ('1499', '0'))
        self.assertEqual(usb_row.state, 'accepted', usb_row.reason)
        self.assertEqual((usb_row.normalized['amount'], usb_row.normalized['shipping']), ('1299', '80'))
        unread = WebcakeWebhookInbox.objects.get(display_id='52')
        self.assertEqual(unread.state, 'pending')  # an unreadable choice waits for a mapping, never dropped
        out = StringIO(); call_command('auto_resolve_review', stdout=out)
        unread.refresh_from_db(); self.assertEqual(unread.state, 'pending')

    def test_no_product_chosen_is_dropped_but_unmapped_product_waits(self):
        self.send(display_id=40, fields={'radio': {}})
        self.process()
        row = WebcakeWebhookInbox.objects.get(display_id='40')
        self.assertEqual((row.state, row.reason), ('excluded', 'no_product_auto_excluded'))
        self.assertFalse(Order.objects.exists())
        # A chosen product that the Team mapping does not know yet keeps waiting for the mapping.
        self.send(display_id=41)
        unmapped = WebcakeWebhookInbox.objects.get(display_id='41')
        unmapped.state, unmapped.reason, unmapped.next_attempt_at = 'pending', 'missing_product_mapping', None
        unmapped.save()
        out = StringIO(); call_command('auto_resolve_review', stdout=out)
        unmapped.refresh_from_db()
        self.assertEqual((unmapped.state, unmapped.reason), ('pending', 'missing_product_mapping'))
        self.assertIn('unchanged=1', out.getvalue())
