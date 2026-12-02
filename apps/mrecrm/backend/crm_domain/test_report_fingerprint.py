"""26/11/2026 load test: the cached-report key no longer pulls every sales row into Python; PostgreSQL digests them.
The key must still change whenever any calculation input of any row changes, and stay equal otherwise."""
from datetime import date
from decimal import Decimal
from uuid import uuid4
from django.test import TestCase
from django.utils import timezone
from .models import WebcakeReportBinding, WebcakeReportOrder, WebcakeSourceOrder
from .report_cache import sales_fingerprint


class SalesFingerprintTests(TestCase):
    def setUp(self):
        now, self.day = timezone.now(), date(2026, 11, 20)
        self.team = uuid4()
        self.binding = WebcakeReportBinding.objects.create(organization_id='o', page_id=uuid4(), employee_uuid=uuid4(),
            team_uuid=self.team, employee_code='A', date_from=self.day, new_orders_from=now, price_mode='source', currency='PHP')
        self.rows = []
        for n in range(3):
            source = WebcakeSourceOrder.objects.create(organization_id='o', source_id=uuid4(), source_created_at=now,
                source_updated_at=now, last_seen_at=now, details={'normalized': {'version': 3, 'shipping': '80'}, 'shipping_fee': 80})
            self.rows.append(WebcakeReportOrder.objects.create(source=source, binding=self.binding, date=self.day, state='accepted',
                reason='', amount=Decimal('799'), currency='PHP', business_hash=str(n)))

    def stamp(self):
        bindings = WebcakeReportBinding.objects.filter(team_uuid=self.team)
        return sales_fingerprint(WebcakeReportOrder.objects.filter(binding__in=bindings, date__range=(self.day, self.day)))

    def test_same_data_same_fingerprint(self):
        self.assertEqual(self.stamp(), self.stamp())

    def test_every_calculation_input_changes_it(self):
        changes = [
            lambda r: WebcakeReportOrder.objects.filter(pk=r.pk).update(amount=Decimal('899')),
            lambda r: WebcakeReportOrder.objects.filter(pk=r.pk).update(state='excluded'),
            lambda r: WebcakeReportOrder.objects.filter(pk=r.pk).update(reason='duplicate'),
            lambda r: WebcakeReportOrder.objects.filter(pk=r.pk).update(currency='VND'),
            lambda r: WebcakeReportOrder.objects.filter(pk=r.pk).update(revision=7),
            lambda r: WebcakeSourceOrder.objects.filter(pk=r.source_id).update(details={'normalized': {'version': 3, 'shipping': '0'}, 'shipping_fee': 80}),
            lambda r: WebcakeSourceOrder.objects.filter(pk=r.source_id).update(details={'normalized': {'version': 4, 'shipping': '0'}, 'shipping_fee': 80}),
            lambda r: WebcakeSourceOrder.objects.filter(pk=r.source_id).update(details={'normalized': {'version': 4, 'shipping': '0'}, 'shipping_fee': 0}),
            lambda r: WebcakeReportOrder.objects.filter(pk=r.pk).delete(),
        ]
        for change in changes:
            before = self.stamp()
            change(self.rows[1])
            self.assertNotEqual(self.stamp(), before, change)

    def test_a_new_row_changes_it(self):
        before = self.stamp()
        now = timezone.now()
        source = WebcakeSourceOrder.objects.create(organization_id='o', source_id=uuid4(), source_created_at=now,
            source_updated_at=now, last_seen_at=now, details={})
        WebcakeReportOrder.objects.create(source=source, binding=self.binding, date=self.day, state='accepted', reason='',
            amount=Decimal('1'), currency='PHP', business_hash='new')
        self.assertNotEqual(self.stamp(), before)
