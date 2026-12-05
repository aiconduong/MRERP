"""28/11/2026 (user: "Sửa lỗi đơn không vào CRM trước"): Trend had no Facebook source in CRM, so every ad lookup
failed and each worker loop spent minutes re-asking Facebook; about 1,300 orders waited although the form's Ads code
already names the person (ADR-0098). A Team without a Facebook ad account in CRM never asks Facebook: the form code
decides at once. Teams with a Facebook source keep the lookup (cross-check flags)."""
from unittest.mock import patch
from .models import CampaignAccount, CampaignConnection, Order, WebcakeWebhookInbox
from django.test import TestCase
from . import test_webcake_order_attribution as _attribution, test_webcake_webhook as _webhook

NO_CALL = AssertionError('Facebook must not be asked for a Team without a Facebook source')


class NoFacebookSourceTests(TestCase):
    send = _webhook.WebhookTests.send
    process = _webhook.WebhookTests.process
    receipt = _attribution.AttributionTests.receipt

    def setUp(self):
        _attribution.AttributionTests.setUp(self)
        self.reader.stop()
        CampaignAccount.objects.all().delete()
        CampaignConnection.objects.all().delete()

    def test_form_code_decides_without_asking_facebook(self):
        self.receipt(501, radio='BBB')
        with patch('crm_domain.webcake_order_attribution.lookup', side_effect=NO_CALL), \
             patch('crm_domain.webcake_order_attribution.prefetch_ads', side_effect=NO_CALL):
            self.process()
        row = WebcakeWebhookInbox.objects.get(display_id='501')
        self.assertEqual(row.state, 'accepted', row.reason)
        self.assertEqual(str(Order.objects.get().employee_uuid), self.ctx['employees'][1]['uuid'])
        self.assertNotIn('error', row.attribution)

    def test_unknown_form_code_counts_under_the_code_not_for_facebook(self):
        # ADR-0122 (user 02/12/2026): a code nobody holds counts for the Team under the code, at once.
        self.receipt(502, radio='ZZZ')
        with patch('crm_domain.webcake_order_attribution.lookup', side_effect=NO_CALL), \
             patch('crm_domain.webcake_order_attribution.prefetch_ads', side_effect=NO_CALL):
            self.process()
        row = WebcakeWebhookInbox.objects.get(display_id='502')
        self.assertEqual(row.state, 'accepted', row.reason)
        self.assertEqual(Order.objects.get().employee_name, 'Chưa nhận diện · ZZZ')

    def test_a_backlog_drains_twenty_per_loop(self):
        for display in range(600, 645):
            self.receipt(display, radio='AAA' if display % 2 else 'BBB')
        with patch('crm_domain.webcake_order_attribution.lookup', side_effect=NO_CALL), \
             patch('crm_domain.webcake_order_attribution.prefetch_ads', side_effect=NO_CALL):
            for _ in range(3):
                self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.filter(state='accepted').count(), 45)

    def test_a_team_with_a_facebook_source_still_cross_checks(self):
        connection = CampaignConnection.objects.create(team_uuid=self.c['report_webhook']['team_uuid'])
        CampaignAccount.objects.create(connection=connection, account_id='act_12', name='Test account', currency='USD', timezone='UTC')
        from datetime import timedelta
        from django.utils import timezone
        from .models import WebcakeAdsIdentity
        # ADR-0122: the form code decides without asking Facebook; an ad reading already cached still flags it.
        WebcakeAdsIdentity.objects.create(key='ad:123', evidence=self.evidence, expires_at=timezone.now() + timedelta(hours=1))
        self.receipt(503, radio='BBB')
        with patch('crm_domain.webcake_order_attribution.lookup', return_value=self.evidence) as asked:
            self.process()
        self.assertFalse(asked.called)
        row = WebcakeWebhookInbox.objects.get(display_id='503')
        self.assertEqual(row.state, 'accepted')
        self.assertEqual(row.attribution.get('flags'), ['ads_mismatch'])
