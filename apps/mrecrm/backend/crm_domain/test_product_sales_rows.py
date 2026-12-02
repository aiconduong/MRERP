"""26/11/2026 ("Làm tiếp", rebuild after a new order): the product projection decoded every order's whole Webcake
source JSON although an order received by webhook reads its product from the inbox payload, and the money only reads
three shipping keys. The rows it yields must stay exactly the same: product payload (inbox, else source details),
amount, completeness."""
from datetime import date
from decimal import Decimal
from uuid import uuid4
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from .models import ProductReference, WebcakeReportBinding, WebcakeReportOrder, WebcakeSourceOrder, WebcakeWebhookInbox
from .product_mapping import UNKNOWN, load_catalog, resolve_webcake
from .product_report import sales_rows
from .sales_amount import sales_amount, vnd, webcake_shipping, rate_config

BUY = {'fields': {'radio_input_1': 'Buy 1 Book "QA BOOK" = 699 PHP + 80 PHP ship'}}
OTHER = {'fields': {'radio_input_1': 'Buy 1 Book "OTHER" = 699 PHP + 80 PHP ship'}}


class ProductSalesRowsTests(TestCase):
    def setUp(self):
        self.team, self.eid, self.page, self.day = uuid4(), uuid4(), uuid4(), date(2026, 11, 20)
        ProductReference.objects.create(team_uuid=self.team, name='QA BOOK', name_key='qa book')
        ProductReference.objects.create(team_uuid=self.team, name='OTHER', name_key='other')
        self.binding = WebcakeReportBinding.objects.create(organization_id='o', page_id=self.page, employee_uuid=self.eid,
            team_uuid=self.team, employee_code='A', date_from=self.day, new_orders_from=timezone.now(),
            price_mode='source', currency='PHP')
        variants = [
            ({**BUY, 'normalized': {'version': 'webcake-books-php-v1', 'shipping': '80'}}, OTHER),  # inbox wins
            ({**BUY, 'normalized': {'version': 'webcake-books-php-v1', 'shipping': '80'}}, None),
            ({**BUY, 'normalized': {'version': '', 'shipping': '80'}, 'shipping_fee': 50}, None),
            ({**BUY, 'normalized': 'not-an-object', 'shipping_fee': 30}, BUY),
            ({**BUY, 'normalized': ['list'], 'shipping_fee': '20'}, None),
            ({**BUY}, None),  # unknown shipping: incomplete, never zero
            ({**OTHER, 'normalized': {'version': 3, 'shipping': 'abc'}}, BUY),
            ({}, None),
        ]
        for n, (details, inbox) in enumerate(variants):
            display = str(1000 + n)
            source = WebcakeSourceOrder.objects.create(organization_id='o', source_id=uuid4(), display_id=display,
                page_name='P', source_created_at=timezone.now(), source_updated_at=timezone.now(),
                last_seen_at=timezone.now(), details=details)
            WebcakeReportOrder.objects.create(source=source, binding=self.binding, date=self.day, state='accepted',
                reason='', amount=Decimal('699'), currency='PHP', business_hash=display)
            if inbox is not None:
                WebcakeWebhookInbox.objects.create(organization_id='o', page_id=self.page, display_id=display,
                    team_uuid=self.team, employee_uuid=self.eid, source_day=self.day, payload=inbox,
                    payload_hash=display, config_hash='c', last_received_at=timezone.now())
        self.base = {'groups': {'employee_date': [{'employee_uuid': str(self.eid), 'date': str(self.day),
                                                   'sales_origin': 'webcake'}]}}

    def expected(self, catalog):
        """The projection before 26/11/2026, from whole model objects."""
        inbox = {(i.organization_id, str(i.page_id), i.display_id): i.payload for i in WebcakeWebhookInbox.objects.all()}
        rate = rate_config(self.team, str(self.day)[:7])['rate']
        out = []
        for row in WebcakeReportOrder.objects.select_related('source', 'binding').order_by('pk'):
            payload = inbox.get((row.source.organization_id, str(row.binding.page_id), row.source.display_id), row.source.details)
            native, complete = sales_amount(row.amount, webcake_shipping(row.source.details))
            out.append((row.order_id, row.source.display_id, resolve_webcake(payload, catalog),
                        vnd(native, row.currency, rate), complete, payload))
        return out

    def actual(self, catalog):
        return [(row.order_id, row.source.display_id, ref, amount, complete, payload) for row, ref, amount, complete, payload
                in sales_rows(self.base, self.team, [self.day], catalog, payloads=True)]

    def test_every_yielded_value_is_unchanged(self):
        catalog = load_catalog(self.team)
        actual = sorted(self.actual(catalog), key=lambda r: r[1])
        expected = sorted(self.expected(catalog), key=lambda r: r[1])
        self.assertEqual(actual, expected)
        # The cases above really differ: products from inbox vs details, complete vs unknown shipping.
        self.assertEqual({r[2]['name'] for r in actual}, {'QA BOOK', 'OTHER', UNKNOWN})
        self.assertEqual({r[4] for r in actual}, {True, False})

    def test_whole_source_json_is_read_only_for_orders_without_a_webhook_payload(self):
        catalog = load_catalog(self.team)
        with CaptureQueriesContext(connection) as queries:
            list(sales_rows(self.base, self.team, [self.day], catalog, payloads=True))
        whole = [q['sql'] for q in queries.captured_queries if '"details"' in q['sql'] and 'webcakesourceorder' in q['sql']
                 and '->' not in q['sql'] and 'json_extract' not in q['sql'].lower()]
        self.assertEqual(len(whole), 1, whole)
        self.assertIn('IN', whole[0])

    def test_inactive_cells_yield_nothing(self):
        self.base['groups']['employee_date'][0]['sales_origin'] = 'sheet'
        self.assertEqual(list(sales_rows(self.base, self.team, [self.day], load_catalog(self.team))), [])
