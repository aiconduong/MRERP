"""26/11/2026 (user: "làm thật theo mockup"): the short facts shown when a review row is opened."""
from datetime import timedelta
from uuid import uuid4

from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from .models import WebcakeWebhookInbox
from .review_detail import click_id, form_choice, masked
# Module imports, not class imports: an imported TestCase would run again here.
from . import test_webcake_rejections as rejections, test_webcake_webhook as webhook


class HelperTests(SimpleTestCase):
    def test_phone_is_masked_keeping_head_and_tail(self):
        self.assertEqual(masked('639177163113'), '6391•••113')
        self.assertEqual(masked('12345'), '12345')
        self.assertEqual(masked(''), '')

    def test_click_id_is_read_from_the_landing_link(self):
        self.assertEqual(click_id('https://x.store/p?utm_source=a&fbclid=IwZXh0bgNhZW0BMABwZG9Q2A'), 'fbclid IwZXh0…Q2A')
        self.assertEqual(click_id('https://x.store/p?gclid=Cj0KCQiAiJXYBhD'), 'gclid Cj0KCQ…BhD')
        self.assertEqual(click_id('https://x.store/p?gclid=short'), 'gclid short')
        self.assertEqual(click_id('https://x.store/p'), '')
        self.assertEqual(click_id(None), '')

    def test_form_choice_skips_the_ads_code(self):
        payload = {'fields': {'radio': {'product_name': 'Buy COMBO 1', 'order_option': 'COD', 'marketer': 'TULT'},
                              'radio_input_3': 'DUONG', 'radio_input_1': 'Gói 2'}}
        self.assertEqual(form_choice(payload), 'Buy COMBO 1 / COD / Gói 2')
        self.assertEqual(form_choice({'fields': {'radio': {}}}), '')
        self.assertEqual(form_choice({}), '')


class ReviewDetailTests(TestCase):
    setUp = webhook.WebhookTests.setUp
    send = webhook.WebhookTests.send
    process = webhook.WebhookTests.process

    def with_payload(self, display, **extra):
        row = WebcakeWebhookInbox.objects.get(display_id=display)
        row.payload = {**row.payload, **extra}
        row.save(update_fields=['payload'])

    def as_ceo(self):
        self.client.force_authenticate(user=type('U', (), {'is_authenticated': True})(),
                                       token={**self.ctx, 'role': 'ceo', 'employee_uuid': str(self.ctx['employees'][0]['uuid'])})

    def test_dropped_repeat_shows_the_order_and_the_kept_one(self):
        link = self.c['report_webhook']['location'] + '?fbclid=IwZXh0bgNhZW0BMABwZG9Q2A'
        self.send(display_id=7, location=link, total_price=1199)
        self.send(display_id=8, location=link, total_price=899)
        self.with_payload('7', page_name='How to play keyboard')
        self.with_payload('8', page_name='How to play keyboard')
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='8').reason, 'duplicate_auto_excluded')
        self.as_ceo()
        rows = {r['display_id']: r for r in self.client.get('/api/v1/crm/webcake/review/history/').data['results']}
        repeat = rows['8']
        self.assertEqual((repeat['order']['display_id'], repeat['order']['phone'], repeat['order']['page_name']),
                         ('8', self.payload['phone_number'], 'How to play keyboard'))
        self.assertEqual(repeat['order']['click'], 'fbclid IwZXh0…Q2A')
        self.assertEqual(repeat['order']['link'], link)
        self.assertEqual((repeat['kept']['display_id'], repeat['kept']['state']), ('7', 'accepted'))
        # Both lines name the person the same way: the form's Ads code, not the ERP code of the kept one.
        self.assertEqual(repeat['kept']['ads_code'], repeat['order']['ads_code'])
        self.assertEqual(repeat['kept']['amount'], '1199')

    def test_waiting_order_carries_page_ads_code_click_and_choice(self):
        self.send(display_id=21, location=self.c['report_webhook']['location'] + '?gclid=Cj0KCQiAiJXYBhD')
        self.with_payload('21', page_name='Handmade candle', fields={'radio': {'product_name': 'Buy COMBO 1'}, 'radio_input_3': 'QA'})
        WebcakeWebhookInbox.objects.filter(display_id='21').update(state='pending', reason='missing_product_mapping', next_attempt_at=None)
        self.as_ceo()
        row = next(r for r in self.client.get('/api/v1/crm/webcake/review/').data['results'] if r['display_id'] == '21')
        self.assertEqual((row['page_name'], row['ads_code'], row['choice']), ('Handmade candle', 'QA', 'Buy COMBO 1'))
        self.assertTrue(row['click'].startswith('gclid '))
        # User 01/12/2026: the page the customer ordered on, as in "Đã ghi nhận".
        self.assertEqual(row['link'], self.c['report_webhook']['location'] + '?gclid=Cj0KCQiAiJXYBhD')

    def test_landing_link_keeps_only_web_links(self):
        from .review_detail import landing_link
        self.assertEqual(landing_link('https://hdglab1137.online/Usb-Sketchup?utm_source=TRUNGHM'), 'https://hdglab1137.online/Usb-Sketchup?utm_source=TRUNGHM')
        for bad in ('javascript:alert(1)', 'ftp://x/y', '/relative', '', None):
            self.assertEqual(landing_link(bad), '', bad)


class GapNeighbourTests(rejections.GapPullTests):
    def inbox_with(self, number, minutes, phone, page):
        rejections.OrderGapTests.inbox(self, number, minutes)
        WebcakeWebhookInbox.objects.filter(display_id=str(number)).update(
            payload={'phone_number': phone, 'full_name': 'QA', 'page_name': page, 'inserted_at': '2026-11-26 08:12:00'},
            product='Combo 2 books')

    def test_skipped_number_shows_the_orders_before_and_after_with_masked_phone(self):
        self.inbox_with(100, 0, '0917716313', 'How to play keyboard')
        self.inbox_with(102, 2, '0938000905', 'How to play keyboard')
        gap = next(g for g in self.get().data['gaps'] if g['display_id'] == '101')
        self.assertEqual((gap['before']['display_id'], gap['after']['display_id']), ('100', '102'))
        self.assertEqual((gap['before']['phone'], gap['before']['page_name'], gap['before']['product']),
                         ('0917•••313', 'How to play keyboard', 'Combo 2 books'))
        self.assertNotIn('0917716313', str(gap))
