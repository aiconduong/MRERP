"""Accepted Webcake orders carry the customer's address (it used to be dropped when the Order was created)."""
import os
import tempfile
from datetime import date
from io import StringIO
from uuid import uuid4

from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from .models import Order, WebcakeReportBinding, WebcakeReportOrder, WebcakeSourceOrder, WebcakeWebhookInbox
from .webcake_address import address_text, areas
from .webcake_review import project


def first(level):
    return next(iter(areas().get(level, {}).items()), (None, None))


class AddressTests(TestCase):
    def setUp(self):
        self.day = date(2026, 11, 19)
        self.now = timezone.now()
        self.team, self.person = str(uuid4()), str(uuid4())
        self.ctx = {'teams': [{'uuid': self.team, 'name': 'EDU'}], 'employees': [{'uuid': self.person, 'name': 'Nhân sự QA'}]}

    def report(self, display, payload=None, order=None):
        binding = WebcakeReportBinding.objects.create(organization_id='o', page_id=uuid4(), employee_uuid=self.person,
            team_uuid=self.team, employee_code='QA', date_from=self.day, new_orders_from=self.now, price_mode='source', currency='PHP')
        source = WebcakeSourceOrder.objects.create(organization_id='o', source_id=uuid4(), display_id=display, source_created_at=self.now,
            source_updated_at=self.now, last_seen_at=self.now, details={'full_name': 'Khách QA', 'phone_number': '0917000000'})
        if payload is not None:
            WebcakeWebhookInbox.objects.create(organization_id='o', page_id=binding.page_id, display_id=display, payload_hash=display,
                config_hash='qa', last_received_at=self.now, payload=payload, state='accepted')
        return WebcakeReportOrder.objects.create(order=order, source=source, binding=binding, date=self.day, state='accepted',
                                                 reason='', currency='PHP', business_hash=display, amount=None)

    def test_address_text_street_then_area_or_area_only(self):
        code, name = first('province')
        self.assertEqual(address_text({'fields': {'address': '12  Rizal  St', 'province_id': code}}), f'12 Rizal St, {name}')
        self.assertEqual(address_text({'fields': {'province_id': code}}), name)
        self.assertEqual(address_text({'fields': {'province_id': 'unknown-code'}}), '')
        self.assertEqual(address_text(None), '')

    def test_project_copies_the_address_from_the_webhook(self):
        report = self.report('101', {'fields': {'address': '12 Rizal St'}})
        project(report, self.ctx, 'Sách QA')
        report.refresh_from_db()
        self.assertEqual(report.order.customer_address, '12 Rizal St')
        self.assertEqual(report.order.customer_name, 'Khách QA')

    def test_project_without_webhook_evidence_still_creates_the_order(self):
        report = self.report('102')
        project(report, self.ctx, 'Sách QA')
        report.refresh_from_db()
        self.assertEqual(report.order.customer_address, '')

    def test_backfill_dry_run_then_apply_fills_only_empty_webcake_addresses(self):
        def order(code, source='Webcake', address=''):
            return Order.objects.create(code=code, team_uuid=self.team, team_name='EDU', date=self.day, source=source,
                                        customer_address=address, processing='x', delivery='x', payment='x')
        empty, kept, other = order('WC-1'), order('WC-2', address='Đã có'), order('X-3', source='Google Sheet')
        self.report('201', {'fields': {'address': 'Mới 1'}}, empty)
        self.report('202', {'fields': {'address': 'Mới 2'}}, kept)
        self.report('203', {'fields': {'address': 'Mới 3'}}, other)
        self.report('204', {'fields': {}}, order('WC-4'))  # payload without any address
        out = StringIO()
        call_command('backfill_webcake_addresses', stdout=out)
        self.assertIn('empty=2 fillable=1 no_payload=0 payload_without_address=1', out.getvalue())
        self.assertNotIn('Mới', out.getvalue())  # counts only, never customer data
        empty.refresh_from_db(); self.assertEqual(empty.customer_address, '')
        with tempfile.TemporaryDirectory() as folder:
            codes = os.path.join(folder, 'codes.txt')
            call_command('backfill_webcake_addresses', '--apply', '--codes-out', codes, stdout=StringIO())
            with open(codes, encoding='utf-8') as f:
                self.assertEqual(f.read().split(), ['WC-1'])
        for row, expected in [(empty, 'Mới 1'), (kept, 'Đã có'), (other, '')]:
            row.refresh_from_db(); self.assertEqual(row.customer_address, expected)
        out = StringIO()
        call_command('backfill_webcake_addresses', '--apply', stdout=out)
        self.assertIn('filled=0', out.getvalue())
