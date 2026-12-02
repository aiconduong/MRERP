from copy import deepcopy
from unittest.mock import patch
from django.test import TestCase
from . import test_webcake_teams as fixtures
from .webcake_attribution import ads_code, recover_unassigned
from .models import WebcakeWebhookInbox, WebcakeConnectedPage, WebcakeReportOrder, Order, SheetDay


class AttributionTests(TestCase):
    setUpBase = fixtures.TeamReceiverTests.setUpBase
    post = fixtures.TeamReceiverTests.post
    send = fixtures.TeamReceiverTests.send
    def setUp(self):
        fixtures.TeamReceiverTests.setUp(self)
        self.addCleanup(patch.stopall)
        radio = self.payload['fields']['radio']
        radio['radio_input_3'] = radio.pop('ads')
    def process(self):
        from .webcake_webhook import process_pending
        process_pending(self.c)
    def legacy_pending(self):
        with patch('crm_domain.webcake_attribution.ads_code', return_value=('', None)):
            self.send(self.shared)
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'unassigned_employee')
    def test_real_field_routes_and_repeated_delivery_counts_once(self):
        self.assertEqual(self.send(self.shared).status_code, 202)
        self.process()
        self.assertEqual(WebcakeReportOrder.objects.get().state, 'accepted')
        before = list(WebcakeReportOrder.objects.values())
        self.send(self.shared); self.process()
        self.assertEqual(before, list(WebcakeReportOrder.objects.values()))
        self.assertEqual(Order.objects.count(), 1)
        self.assertEqual(str(WebcakeConnectedPage.objects.get().connection.employee_uuid), self.owner['uuid'])
    def test_recover_pending_without_fake_delivery_preserves_existing_cells(self):
        self.legacy_pending()
        row = WebcakeWebhookInbox.objects.get(); original = deepcopy(row.payload)
        before = list(SheetDay.objects.values())
        self.assertEqual(recover_unassigned(self.team), {'candidate_receipts':1,'candidate_pages':1})
        self.assertEqual(recover_unassigned(self.team, apply=True), {'resumed':1})
        self.process()
        row.refresh_from_db()
        self.assertEqual(row.state, 'accepted')
        self.assertEqual(row.payload, original)
        self.assertEqual(row.receive_count, 1)
        self.assertEqual(before, list(SheetDay.objects.values()))
        money = list(WebcakeReportOrder.objects.values())
        self.assertEqual(recover_unassigned(self.team, apply=True), {})
        self.process(); self.assertEqual(money, list(WebcakeReportOrder.objects.values()))
    def test_next_delivery_recovers_same_unassigned_page(self):
        self.legacy_pending()
        self.assertEqual(self.send(self.shared).status_code, 200)
        self.process()
        self.assertEqual(Order.objects.count(), 1)
        self.assertEqual(WebcakeWebhookInbox.objects.get().state, 'accepted')
    def test_conflicting_fields_do_not_create_owner_or_sales(self):
        self.payload['fields']['radio']['ads'] = 'OTHER'
        response = self.send(self.shared)
        self.assertEqual(response.data['reason'], 'conflicting_ads_code')
        self.assertFalse(WebcakeConnectedPage.objects.exists())
        self.assertFalse(Order.objects.exists())
    def test_legacy_ads_and_equal_fields_supported(self):
        self.assertEqual(ads_code({'fields':{'radio':{'ads':' qa_a ','radio_input_3':'QA_A'}}}), ('QA_A',None))
        self.assertEqual(ads_code({'fields':{'radio':{'ads':'QA_A'}}}), ('QA_A',None))
        self.assertEqual(ads_code({'fields':{'radio':{'radio_input_3':['QA_A']}}}), ('','invalid_ads_code'))
        # 25/11: Trend forms name the field "marketer" (radio = {marketer, order_option, product_name}).
        self.assertEqual(ads_code({'fields':{'radio':{'marketer':' tult ','order_option':'Buy 1','product_name':'X'}}}), ('TULT',None))
        self.assertEqual(ads_code({'fields':{'radio':{'marketer':'TULT','ads':'OTHER'}}}), ('','conflicting_ads_code'))
    def test_mixed_codes_in_one_page_hold_without_money(self):
        self.legacy_pending()
        row = WebcakeWebhookInbox.objects.get()
        row.pk = None; row.display_id = '999'
        row.payload = deepcopy(row.payload); row.payload['fields']['radio']['radio_input_3'] = 'OTHER'
        row.save()
        self.assertEqual(recover_unassigned(self.team, apply=True), {'conflict_or_missing':2})
        self.assertFalse(Order.objects.exists())
        self.assertIsNone(WebcakeConnectedPage.objects.get().connection.employee_uuid)
    def test_employee_no_longer_eligible_does_not_publish(self):
        self.legacy_pending()
        self.owner['webcake_eligible'] = False
        self.assertEqual(recover_unassigned(self.team, apply=True), {'ads_owner_unavailable':1})
        self.assertIsNone(WebcakeConnectedPage.objects.get().connection.employee_uuid)
        self.assertFalse(Order.objects.exists())
    def test_erp_unavailable_leaves_pending_untouched(self):
        self.legacy_pending(); before = list(WebcakeWebhookInbox.objects.values())
        with patch('crm_domain.webcake_sync.authorize', side_effect=RuntimeError('offline')):
            with self.assertRaises(RuntimeError): recover_unassigned(self.team, apply=True)
        self.assertEqual(before, list(WebcakeWebhookInbox.objects.values()))
