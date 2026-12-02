"""Simulation (user 25/11/2026): "a system that takes input and gives output, not one we rewrite for every new
entity". Each test is a new Team / new staff situation that needed a code or server-file change on 25/11 (Trend).
A test failing here means: the next Team will need a developer again."""
import json
import os
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase

from .models import AdsCodeAlias, WebcakeReportOrder, WebcakeWebhookInbox
from . import test_webcake_team_mapping as team_mapping_helpers  # module import: its tests are not collected again
from . import test_webcake_webhook as webhook_helpers


class NewFormFieldTests(TestCase):
    """Leader builds the order form with their own name for the Ads code field."""
    send = webhook_helpers.WebhookTests.send
    process = webhook_helpers.WebhookTests.process

    def setUp(self):
        webhook_helpers.WebhookTests.setUp(self)
        team = self.c['report_webhook']['team_uuid']
        self.person = str(uuid4())
        self.ctx.update(employee_uuid=str(uuid4()), write_teams=[{'uuid': team}])
        self.ctx['employees'] = [{'uuid': self.person, 'team_uuid': team, 'name': 'Tú', 'code': 'MRE009', 'webcake_eligible': True},
                                 {'uuid': str(uuid4()), 'team_uuid': team, 'name': 'Khác', 'code': 'MRE010', 'webcake_eligible': True}]
        AdsCodeAlias.objects.create(team_uuid=team, code='TULT', employee_uuid=self.person, created_by=uuid4())

    def order(self, display, fields):
        self.send(display_id=display, phone_number='09000' + str(display).zfill(5))
        row = WebcakeWebhookInbox.objects.get(display_id=str(display))
        row.payload['fields'] = fields
        from .webcake_webhook import digest
        row.payload_hash = digest(row.payload); row.attribution = {'version': 1}; row.save()
        self.process(); self.process()
        return WebcakeWebhookInbox.objects.get(display_id=str(display))

    def test_code_in_a_field_name_never_seen_before_is_read(self):
        # Trend used "marketer"; the next Team may use "mkt" or "nguoi_chay_ads".
        row = self.order(31, {'radio': {'mkt': ' tult ', 'order_option': 'Buy 1 PCS = 599 PHP + 80 PHP Shipping COD'}})
        self.assertEqual(row.state, "accepted", (row.reason, row.normalized))
        self.assertEqual(str(row.employee_uuid), self.person)

    def test_two_different_codes_in_unknown_fields_are_not_guessed(self):
        row = self.order(32, {'radio': {'mkt': 'TULT', 'nguoi_chay': 'MRE010'}})
        self.assertNotEqual(row.state, 'accepted')
        self.assertNotEqual(row.reason, 'ads_code_missing_excluded')  # a code was there: hold, never drop

    def test_customer_name_or_note_equal_to_a_code_is_never_read(self):
        row = self.order(34, {'full_name': 'TULT', 'note': 'mre009', 'radio': {'customer_note': 'TULT', 'order_option': 'Buy 1'}})
        self.assertEqual(row.reason, 'ads_code_missing_excluded')

    def test_product_text_is_not_mistaken_for_a_code(self):
        row = self.order(33, {'radio': {'order_option': 'Buy 1 PCS = 599 PHP'}})
        self.assertEqual(row.reason, 'ads_code_missing_excluded')  # unchanged ADR-0098 rule


class NewTeamPriceTests(TestCase):
    """A new PHP Team connects Webcake; nobody has put a price file for it on the server."""
    send = team_mapping_helpers.BookFlowTests.send
    process = team_mapping_helpers.BookFlowTests.process

    def setUp(self):
        team_mapping_helpers.BookFlowTests.setUp(self)
        (self.root / 'index.json').write_text(json.dumps({'teams': {}}))  # this Team has no price file

    def test_php_order_of_a_team_without_price_file_is_counted(self):
        self.send(); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual(row.state, "accepted", (row.reason, row.normalized))
        self.assertEqual(WebcakeReportOrder.objects.get().amount, Decimal('699'))

    def test_unclear_price_of_a_team_without_price_file_is_held_not_guessed(self):
        self.payload.update(fields={'radio': {'choice': 'Buy 1: USB = 999 PHP or 1299 PHP'}})
        self.send(); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual((row.state, row.reason), ('pending', 'team_mapping_unavailable'))
        self.assertIsNotNone(row.next_attempt_at)
        self.assertFalse(WebcakeReportOrder.objects.exists())

    def test_retry_slows_to_daily_after_two_days(self):
        from datetime import timedelta
        from django.utils import timezone
        from .webcake_webhook import slow_retry
        self.assertLess(slow_retry(3) - timezone.now(), timedelta(hours=2))
        self.assertGreater(slow_retry(48) - timezone.now(), timedelta(hours=23))

    def test_order_in_a_currency_not_yet_supported_waits_and_retries_by_itself(self):
        self.payload.update(currency='THB')
        self.send(); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertNotEqual(row.state, 'accepted')
        self.assertIsNotNone(row.next_attempt_at)  # fixed later -> flows in without anyone pressing retry
