from copy import deepcopy
from uuid import uuid4
from decimal import Decimal

from django.test import TestCase

from .test_webcake_webhook import WebhookTests
from .models import (WebcakeConnectedPage, WebcakeEmployeeConnection, WebcakeUnresolvedDelivery,
                     WebcakeWebhookInbox, WebcakeReportOrder, Order)
from .webcake_dynamic import import_existing, key_digest


class DynamicPageTests(TestCase):
    process = WebhookTests.process
    send = WebhookTests.send

    def setUp(self):
        WebhookTests.setUp(self)
        import_existing(self.c)
        self.c['dynamic_webhook_connections'] = True
        self.page = str(uuid4())
        self.payload.update(location=f'https://www.webcake.me/preview/{self.page}/',
                            currency='VND', product='Synthetic new product')

    def test_new_page_reuses_owner_and_cutover_and_replay(self):
        for _ in range(3):
            self.assertIn(self.send().status_code, [200, 202])
            self.process()
        self.assertEqual(WebcakeConnectedPage.objects.count(), 2)
        self.assertEqual(WebcakeWebhookInbox.objects.count(), 1)
        self.assertEqual(Order.objects.count(), 1)
        report = WebcakeReportOrder.objects.get()
        self.assertEqual(report.amount, Decimal('10000'))
        self.assertEqual(str(report.binding.employee_uuid), self.c['report_webhook']['report_binding']['employee_uuid'])
        self.assertEqual(str(report.binding.date_from), '2026-01-01')

    def test_same_order_id_different_pages(self):
        self.send(); self.process()
        self.send(location=f'https://www.webcake.me/preview/{uuid4()}/', phone_number='0900000002')
        self.process()
        self.assertEqual(Order.objects.count(), 2)

    def test_two_employees_and_owner_conflict(self):
        first = WebcakeEmployeeConnection.objects.get()
        policy = deepcopy(first.policy)
        employee = str(uuid4())
        policy['report_binding']['employee_uuid'] = employee
        policy['report_binding']['employee_code'] = 'QA_B'
        second = WebcakeEmployeeConnection.objects.create(key_digest=key_digest('second-'*10),
            organization_id=first.organization_id, employee_uuid=employee, team_uuid=first.team_uuid, policy=policy)
        self.ctx['employees'].append({'uuid': employee, 'team_uuid': str(first.team_uuid)})
        self.send(); self.process()
        self.c['token'] = 'second-'*10
        held = self.send()
        self.assertEqual(held.data['reason'], 'page_owner_conflict')
        self.send(location=f'https://www.webcake.me/preview/{uuid4()}/', phone_number='0900000002')
        self.process()
        self.assertEqual(Order.objects.count(), 2)
        self.assertEqual(WebcakeUnresolvedDelivery.objects.count(), 1)
        self.assertEqual(WebcakeConnectedPage.objects.get(pk=self.page).connection_id, first.pk)

    def test_missing_or_conflicting_identity_durably_held(self):
        self.assertEqual(self.send(location='https://example.com/sales').data['reason'], 'missing_page_identity')
        self.assertEqual(self.send(page_id=str(uuid4())).data['reason'], 'conflicting_page_identity')
        self.assertEqual(WebcakeUnresolvedDelivery.objects.count(), 2)
        self.assertEqual(Order.objects.count(), 0)

    def test_malformed_url_durably_held(self):
        self.assertEqual(self.send(location='https://[').data['reason'], 'invalid_page_location')
        self.assertEqual(WebcakeUnresolvedDelivery.objects.count(), 1)

    def test_url_change_with_same_page_id_and_key_rotation(self):
        self.send(); self.process()
        connection = WebcakeEmployeeConnection.objects.get()
        connection.key_digest = key_digest('rotated-'*10); connection.save()
        self.assertEqual(self.send().status_code, 401)
        self.c['token'] = 'rotated-'*10
        self.assertEqual(self.send(page_id=self.page, location='https://example.com/new-url').status_code, 200)
        self.process()
        self.assertEqual(Order.objects.count(), 1)

    def test_missing_product_never_inherits_pilot_product(self):
        self.send(product=''); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'missing_product_mapping')
        self.assertEqual(Order.objects.count(), 0)

    def test_missing_price_counts_order_without_fake_zero(self):
        self.send(total_price=None); self.process()
        self.assertEqual(Order.objects.count(), 1)
        self.assertIsNone(WebcakeReportOrder.objects.get().amount)

    def test_non_vnd_and_missing_currency_held(self):
        # 25/11 (user: "Sửa cả 4"): a PHP order of a Team without price file is read the generic way; an
        # unreadable one is held as team_mapping_unavailable (retried), never dropped.
        for currency, reason in [('PHP','team_mapping_unavailable'), ('','currency_unverified')]:
            self.send(currency=currency)
            self.process()
            self.assertEqual(WebcakeWebhookInbox.objects.get().reason, reason)
            self.assertIsNotNone(WebcakeWebhookInbox.objects.get().processed_at)
            from .models import WebcakeDeliveryEvidence
            WebcakeDeliveryEvidence.objects.all().delete()  # QA fixture only; evidence is protected in the application.
            WebcakeWebhookInbox.objects.all().delete()
        self.assertEqual(Order.objects.count(), 0)

    def test_a_second_receipt_without_the_package_is_dropped_but_a_lone_one_waits(self):
        # User 02/12/2026 ("Loại trùng, giữ 7 đơn"): LadiPage sometimes sends the same submission twice, once with the
        # package (price, currency) and once with only the Ads code. The bare repeat is dropped as a duplicate,
        # whichever arrived first; a bare order with no full sibling still waits for review.
        from django.utils import timezone
        self.send(display_id=11, currency='', total_price=None); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='11').reason, 'currency_unverified')
        self.send(display_id=12); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='12').state, 'accepted')  # the full order counts
        WebcakeWebhookInbox.objects.filter(display_id='11').update(next_attempt_at=timezone.now())
        self.process()
        bare = WebcakeWebhookInbox.objects.get(display_id='11')
        self.assertEqual((bare.state, bare.reason), ('excluded', 'duplicate_auto_excluded'))
        self.send(display_id=13, phone_number='0900000013', currency='', total_price=None); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='13').reason, 'currency_unverified')
        # Same phone, full order placed two hours earlier (received by CRM in the same minute, as in a backfill):
        # another order of that customer, so the bare one still waits.
        from datetime import timedelta
        earlier = (timezone.now() - timedelta(hours=2)).isoformat()
        self.send(display_id=14, phone_number='0900000014', product='Another product', inserted_at=earlier); self.process()
        self.send(display_id=15, phone_number='0900000014', currency='', total_price=None); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='15').reason, 'currency_unverified')
        self.assertEqual(Order.objects.count(), 2)  # 12 and 14, the two full orders

    def test_duplicate_across_pages_preserves_existing_money(self):
        self.send(); self.process()
        self.send(location=f'https://www.webcake.me/preview/{uuid4()}/')
        self.process()
        self.assertEqual(Order.objects.count(), 1)
        self.assertTrue(WebcakeWebhookInbox.objects.filter(state='excluded', reason='duplicate_auto_excluded').exists())

    def test_invalid_employee_cannot_publish(self):
        self.send(); self.ctx['employees'] = []; self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'permission_denied')
        self.assertEqual(Order.objects.count(), 0)

    def test_draft_does_not_wait_for_currency(self):
        self.send(status='Draft form', currency=''); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().state, 'excluded')
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason, 'draft_form')

    def test_old_page_import_does_not_change_policy(self):
        original = self.c['report_webhook']
        self.assertEqual(WebcakeConnectedPage.objects.get(pk=original['report_binding']['page_id']).config, original)

    def test_refresh_uses_verified_registry_timezone_not_stale_bootstrap(self):
        from django.utils import timezone
        from zoneinfo import ZoneInfo
        old = WebcakeConnectedPage.objects.get()
        old.config['source_timezone'] = 'Asia/Ho_Chi_Minh'
        old.save()
        import_existing(self.c, refresh=True)
        self.assertEqual(WebcakeEmployeeConnection.objects.get().policy['source_timezone'], 'Asia/Ho_Chi_Minh')
        stamp = timezone.now().astimezone(ZoneInfo('Asia/Ho_Chi_Minh')).replace(microsecond=0)
        self.send(inserted_at=stamp.strftime('%Y-%m-%d %H:%M:%S'), total_price=350000,
                  status='New form', product='Synthetic garment', currency='VND')
        self.process()
        receipt = WebcakeWebhookInbox.objects.get()
        self.assertEqual(receipt.state, 'accepted')
        report = WebcakeReportOrder.objects.get()
        self.assertEqual(report.source.source_created_at, stamp)
        self.assertEqual(report.amount, Decimal('350000'))
        self.assertEqual(report.date, stamp.date())
        self.send(inserted_at=stamp.strftime('%Y-%m-%d %H:%M:%S'), total_price=350000,
                  status='New form', product='Synthetic garment', currency='VND')
        self.process()
        self.assertEqual(WebcakeReportOrder.objects.count(), 1)

    def test_local_midnight_group_and_explicit_utc_share_source_day(self):
        from .webcake_review import identity
        c = {**WebcakeEmployeeConnection.objects.get().policy, 'dynamic_page': True,
             'source_timezone': 'Asia/Ho_Chi_Minh'}
        local = identity(c, {**self.payload, 'inserted_at': '2026-11-05 00:01:00'})
        utc = identity(c, {**self.payload, 'inserted_at': '2026-11-04T17:01:00Z'})
        self.assertEqual(local['duplicate_group'], utc['duplicate_group'])
        self.assertEqual(str(local['source_day']), '2026-11-05')

    def test_owner_without_cutover_stores_order_but_does_not_switch_reports(self):
        connection = WebcakeEmployeeConnection.objects.get()
        connection.policy.pop('report_binding'); connection.save()
        self.send(); self.process()
        self.assertEqual(Order.objects.count(), 1)
        self.assertFalse(WebcakeReportOrder.objects.get().binding.reporting_enabled)

    def test_internal_status_scope_and_redaction(self):
        from types import SimpleNamespace
        self.send()
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True), token={**self.ctx,
            'employee_uuid': self.c['report_webhook']['report_binding']['employee_uuid']})
        response = self.client.get('/api/v1/crm/webcake/connections/')
        self.assertEqual(response.status_code, 200)
        self.assertNotIn('key_digest', str(response.data))
        self.assertNotIn('phone_number', str(response.data))
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True), token={**self.ctx,'teams':[]})
        self.assertEqual(self.client.get('/api/v1/crm/webcake/connections/').data['pages'], [])
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True), token={'role':'staff'})
        self.assertEqual(self.client.get('/api/v1/crm/webcake/connections/').status_code, 403)

    def test_bootstrap_prefers_active_page_without_enabling_old_disabled_page(self):
        c = deepcopy(self.c)
        c.pop('dynamic_webhook_connections')
        c['token'] = 'another-employee-'*5
        c['report_webhook']['report_binding']['page_id'] = str(uuid4())
        c['report_webhook']['publish_enabled'] = False
        active = deepcopy(c['report_webhook'])
        active['report_binding']['page_id'] = str(uuid4())
        active['publish_enabled'] = True
        c['report_webhook']['additional_pages'] = [active]
        import_existing(c)
        new = WebcakeEmployeeConnection.objects.get(key_digest=key_digest(c['token']))
        self.assertTrue(new.policy['publish_enabled'])
        self.assertFalse(WebcakeConnectedPage.objects.get(pk=c['report_webhook']['report_binding']['page_id']).config['publish_enabled'])


from .test_webcake_webhook import ConcurrentWebhookTests


class ConcurrentDynamicPageTests(ConcurrentWebhookTests):
    def setUp(self):
        DynamicPageTests.setUp(self)
