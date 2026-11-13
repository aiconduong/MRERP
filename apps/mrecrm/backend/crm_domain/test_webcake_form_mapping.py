from decimal import Decimal
from types import SimpleNamespace
from django.test import SimpleTestCase, TestCase
from .webcake_form_mapping import normalize, parse_combo, validate_fields
from .test_webcake_dynamic import DynamicPageTests
from .models import WebcakeEmployeeConnection, WebcakeWebhookInbox, WebcakeReportOrder, Order


class SelectedComboTests(SimpleTestCase):
    def test_approved_combos(self):
        for value,amount,ship in [('1 váy giá 129k + 25k ship','129000','25000'),
            ('2 váy giá 245k (miễn ship)','245000','0'),('3 váy giá 349k (miễn ship)','349000','0'),
            ('5 váy = 550k (miễn ship)','550000','0'),('2 sách = 1.299 VND','1299',None)]:
            with self.subTest(value=value):
                parsed=parse_combo(value)
                self.assertFalse(parsed['ambiguous']);self.assertEqual(parsed['amount'],amount);self.assertEqual(parsed['shipping'],ship)

    def test_ambiguous_prices_and_unrelated_field(self):
        for value in ['1 váy giá từ 129k đến 150k','1 váy giá cũ 199k giá 129k',
                      '1 váy giá 129k hoặc 245k','1 váy giá 129k + 2 USD ship','1 váy giá -129k','1 váy giá $129k']:
            self.assertIsNone(parse_combo(value)['amount'])
        self.assertIsNone(parse_combo('Size 90 (11-13kg)'))

    def test_currency_must_not_be_overridden(self):
        p={'fields':{'radio':{'any_name':'1 váy giá 129k + 25k ship'}},'currency':'PHP'}
        self.assertEqual(normalize(p,{'default_currency':'VND'})['reason'],'currency_conflict')

    def test_unknown_generic_product_never_deduced_from_page_or_combo(self):
        n=normalize({'product':'product','currency':'currency','page_name':'Váy QA',
                     'fields':{'radio':{'radio_input_2':'1 váy giá 129k + 25k ship'}},
                     'total_price':10000,'shipping_fee':0},{'default_currency':'VND'})
        self.assertEqual(n['amount'],'129000');self.assertEqual(n['shipping'],'25000')
        self.assertEqual(n['reason'],'missing_product_mapping')
        self.assertEqual(n['raw_difference'],'119000');self.assertIn('source_shipping_difference',n['warnings'])

    def test_explicit_currency_in_extended_fields_is_not_defaulted(self):
        n=normalize({'currency':'currency','fields':{'radio':{'currency':'PHP'}}},{'default_currency':'VND'})
        self.assertEqual(n['currency'],'PHP');self.assertEqual(n['reason'],'unsupported_currency')

    def test_multiple_selections_do_not_fall_back_to_structured_price(self):
        n=normalize({'fields':{'checkbox':{'buy':['1 váy giá 129k','2 váy giá 245k']}},'total_price':10000},
                    {'default_currency':'VND','structured_price_meaning':'merchandise'})
        self.assertIsNone(n['amount'])

    def test_bounds_and_no_contact_text_scanning(self):
        with self.assertRaises(ValueError): validate_fields({'radio':['x']*151})
        with self.assertRaises(ValueError): validate_fields({'a':{'b':{'c':{'d':{'e':{'f':'x'}}}}}})
        n=normalize({'fields':{'full_name':'1 váy giá 129k','address':'2 váy giá 245k'}},{'default_currency':'VND'})
        self.assertIsNone(n['amount']);self.assertFalse(n['attributes'])


class GenericMappingFlowTests(TestCase):
    send=DynamicPageTests.send
    process=DynamicPageTests.process

    def setUp(self):
        DynamicPageTests.setUp(self)
        c=WebcakeEmployeeConnection.objects.get()
        c.policy['form_mapping']={'version':1,'default_currency':'VND','product_aliases':{'synthetic new product':'QA-SKU-1'}}
        c.save()
        self.payload.update(currency='currency',fields={'radio':{'arbitrary':'1 váy giá 129k + 25k ship'}})

    def test_actual_shape_price_and_replay(self):
        for _ in range(3): self.send();self.process()
        self.assertEqual(Order.objects.count(),1)
        self.assertEqual(WebcakeReportOrder.objects.get().amount,Decimal('129000'))
        receipt=WebcakeWebhookInbox.objects.get()
        self.assertEqual(receipt.normalized['shipping'],'25000')
        self.assertEqual(receipt.payload['total_price'],10000)
        self.assertEqual(receipt.receive_count,3)

    def test_missing_product_is_held_but_price_is_visible(self):
        self.send(product='product');self.process()
        r=WebcakeWebhookInbox.objects.get()
        self.assertEqual(r.reason,'missing_product_mapping');self.assertEqual(r.normalized['amount'],'129000')
        self.assertFalse(Order.objects.exists())

    def test_pending_enrichment_and_conflict(self):
        self.payload.pop('fields')
        self.send(product='product');self.process()
        self.send(fields={'radio':{'x':'1 váy giá 129k + 25k ship'}});self.process()
        self.assertEqual(WebcakeReportOrder.objects.get().amount,Decimal('129000'))
        self.send(total_price=99000);self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason,'content_conflict')
        self.assertEqual(WebcakeReportOrder.objects.get().amount,Decimal('129000'))

    def test_unknown_price_counts_only_once(self):
        self.send(fields={'radio':{'x':'1 váy giá từ 129k đến 245k'}});self.process()
        self.assertEqual(Order.objects.count(),1);self.assertIsNone(WebcakeReportOrder.objects.get().amount)

    def test_manual_confirmation_preserves_checks_and_version(self):
        self.send(product='product');self.process()
        row=WebcakeWebhookInbox.objects.get()
        url=f'/api/v1/crm/webcake/review/{row.pk}/'
        body={'version':row.review_version,'action':'confirm_price','amount':'129000','shipping':'25000','reason':'QA verified selected price'}
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token={**self.ctx,'employee_uuid':self.c['report_webhook']['actor_uuid']})
        self.assertEqual(self.client.post(url,body,format='json').status_code,403)
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token={**self.ctx,'role':'accountant','employee_uuid':self.c['report_webhook']['actor_uuid']})
        self.assertEqual(self.client.post(url,body,format='json').status_code,200)
        self.assertEqual(self.client.post(url,body,format='json').status_code,409)
        self.process();row.refresh_from_db()
        self.assertEqual(row.reason,'missing_product_mapping');self.assertFalse(Order.objects.exists())

    def test_mapping_permissions_version_and_generic_alias(self):
        c=WebcakeEmployeeConnection.objects.get()
        url=f'/api/v1/crm/webcake/connections/{c.pk}/mapping/'
        for role in ('leader','ads','staff'):
            self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token={'role':role})
            self.assertEqual(self.client.get(url).status_code,403)
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token={'role':'accountant','employee_uuid':self.c['report_webhook']['actor_uuid']})
        b={'version':1,'reason':'QA confirmed','default_currency':'VND','product_aliases':{'váy':'SKU'}}
        self.assertEqual(self.client.post(url,b,format='json').status_code,400)
        b['product_aliases']={**c.policy['form_mapping']['product_aliases'],'Synthetic product':'QA-SKU'}
        self.assertEqual(self.client.post(url,b,format='json').status_code,200)
        self.assertEqual(self.client.post(url,b,format='json').status_code,409)
