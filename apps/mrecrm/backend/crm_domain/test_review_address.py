"""Review queue shows the customer's address and per-reason totals (review grouped by reason)."""
from uuid import uuid4
from django.test import SimpleTestCase, TestCase
from .models import WebcakeWebhookInbox
from .webcake_address import customer_address
from . import test_webcake_webhook as webhook

# Real Pancake codes from geo/ph.json: Manila (province), Binondo (district), Barangay 287.
AREA = {'province_id': '63_219', 'district_id': '63_2191264', 'commune_id': '63_21912644451'}


class AddressTests(SimpleTestCase):
    def test_codes_become_names_and_street_is_kept(self):
        got = customer_address({'fields': {'address': '  12  Luna St ', **AREA}})
        self.assertEqual(got['line'], '12 Luna St')
        self.assertEqual(got['area'].split(', ')[0], 'Barangay 287')
        self.assertIn('Binondo', got['area'])
        self.assertNotIn('63_', got['area'])

    def test_unknown_codes_are_left_out_never_shown_raw(self):
        got = customer_address({'fields': {'address': 'Purok 3', 'province_id': '63_000000', 'commune_id': 99}})
        self.assertEqual(got, {'line': 'Purok 3', 'area': ''})

    def test_area_without_street_and_nothing_at_all(self):
        self.assertEqual(customer_address({'fields': {'address': '', **AREA}})['line'], '')
        self.assertIsNone(customer_address({'fields': {'address': '   '}}))
        self.assertIsNone(customer_address({}))
        self.assertIsNone(customer_address(None))

    def test_top_level_address_is_the_fallback(self):
        self.assertEqual(customer_address({'address': 'Blk 5 Lot 12'})['line'], 'Blk 5 Lot 12')


class QueueAddressTests(TestCase):
    setUp = webhook.WebhookTests.setUp
    send = webhook.WebhookTests.send
    process = webhook.WebhookTests.process

    def queue(self, ctx):
        self.client.force_authenticate(user=type('U', (), {'is_authenticated': True})(), token=ctx)
        return self.client.get('/api/v1/crm/webcake/review/')

    def waiting(self, display_id):
        self.send(display_id=display_id, full_name='')
        self.process()
        row = WebcakeWebhookInbox.objects.get(display_id=str(display_id))
        row.payload = {**row.payload, 'fields': {'address': '12 Luna St', **AREA}}
        row.save(update_fields=['payload'])
        return row

    def ceo(self):
        return {**self.ctx, 'role': 'ceo', 'employee_uuid': str(self.ctx['employees'][0]['uuid'])}

    def test_row_carries_address_and_reason_totals_cover_the_whole_queue(self):
        self.waiting(21); self.waiting(22)
        data = self.queue(self.ceo()).data
        self.assertEqual(data['reason_counts'], {'missing_customer_name': 2})
        address = data['results'][0]['address']
        self.assertEqual(address['line'], '12 Luna St')
        self.assertIn('Binondo', address['area'])

    def test_other_team_sees_neither_the_order_nor_its_address(self):
        self.waiting(23)
        other = {'role': 'leader', 'teams': [{'uuid': str(uuid4())}], 'employees': []}
        data = self.queue(other).data
        self.assertEqual(data['results'], [])
        self.assertEqual(data['reason_counts'], {})

    def test_viewer_without_review_access_is_refused(self):
        self.waiting(24)
        response = self.queue({**self.ctx, 'role': 'viewer'})
        self.assertIn(response.status_code, (403, 404))
