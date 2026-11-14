from datetime import date, datetime, timezone as dt_timezone
from uuid import uuid4
from django.test import SimpleTestCase, TestCase
from django.utils import timezone
from .models import WebcakeWebhookInbox
from .webcake_review import newest_pks, order_moment


class OrderMomentTests(SimpleTestCase):
    def test_naive_local_and_utc_strings_are_one_clock(self):
        # Webcake sends both "2026-11-14 10:15:00" (local +07) and "...Z" (UTC).
        local = order_moment('2026-11-14 10:15:00', None)
        utc = order_moment('2026-11-14T03:15:00Z', None)
        self.assertEqual(local, utc)
        self.assertEqual(utc, datetime(2026, 11, 14, 3, 15, tzinfo=dt_timezone.utc))

    def test_invalid_time_uses_fallback(self):
        fallback = timezone.now()
        self.assertIs(order_moment('bad', fallback), fallback)
        self.assertIs(order_moment(None, fallback), fallback)


class NewestFirstTests(TestCase):
    def receipt(self, display, day, inserted):
        return WebcakeWebhookInbox.objects.create(organization_id='org', page_id=uuid4(), display_id=display,
            payload={'inserted_at': inserted}, payload_hash='h', config_hash='c', source_day=day,
            last_received_at=timezone.now())

    def test_newest_day_then_newest_order_time_not_receipt_time(self):
        # Created (received) in the opposite order of the customer order time.
        early = self.receipt('early', date(2026, 11, 14), '2026-11-14T01:30:00Z')   # 08:30 local
        late = self.receipt('late', date(2026, 11, 14), '2026-11-14 10:15:00')      # 10:15 local
        middle = self.receipt('middle', date(2026, 11, 14), '2026-11-14T02:00:00.000Z')  # 09:00 local
        old = self.receipt('old', date(2026, 11, 13), '2026-11-13 23:59:00')
        undated = self.receipt('undated', None, 'bad')
        pks = newest_pks(WebcakeWebhookInbox.objects.all())
        self.assertEqual(pks, [late.pk, middle.pk, early.pk, old.pk, undated.pk])
