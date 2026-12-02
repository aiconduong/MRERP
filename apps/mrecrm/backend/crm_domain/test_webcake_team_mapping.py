import json
import os
from pathlib import Path
from decimal import Decimal
from unittest.mock import patch
from django.test import SimpleTestCase, TestCase
from .webcake_form_mapping import normalize
from .webcake_team_mapping import team_policy
from .test_webcake_dynamic import DynamicPageTests
from .models import WebcakeReportOrder, WebcakeWebhookInbox, Order

POLICY = {'version':1, 'profile':'books_php_v1', 'default_currency':'PHP', 'product_aliases':{}}


class DuplicateEvidenceTests(SimpleTestCase):
    def test_choice_is_not_product_and_conflicting_fields_are_not_same_identity(self):
        from types import SimpleNamespace
        from .webcake_duplicates import book_product
        row=SimpleNamespace(payload={'fields':{'radio_input_2':'Buy Combo 2 Books = 1199 PHP + Freeship'}},
                            normalized={'product_unidentified':True},product='Buy Combo 2 Books')
        self.assertEqual(book_product(row),'')
        row.payload={'product':'QA A','fields':{'radio':{'radio_input_2':'QA B'}}}
        self.assertEqual(book_product(row),'')


class BookParserTests(SimpleTestCase):
    def test_selected_book_bundles_with_equipment_or_second_book(self):
        labels = [
            ('Buy COMBO: 1 BOOK: "QA FOOD" + Vacuum sealer = 1399 PHP, Free shipping', '1399'),
            ('Buy COMBO ( 1 Book QA Repair + 1 24 in 1 Screwdriver Set)BOOKS = 1499 PHP + Free shipping', '1499'),
            ('Buy COMBO (  1 BOOK QA Accounting + 1 BOOK 30 DAYS Instructions = 1099 PHP, Free shipping', '1099'),
        ]
        for label, amount in labels:
            with self.subTest(label=label):
                n = normalize({'fields': {'radio': {'radio_input_1': label, 'radio_input_2': 'QA TITLE'}}}, POLICY)
                self.assertEqual((n['amount'], n['shipping'], n['currency'], n['reason']), (amount, '0', 'PHP', ''))
                self.assertEqual(n['selected_field'], 'fields.radio.radio_input_1')

    def test_bundle_extension_does_not_guess_missing_or_conflicting_prices(self):
        for label in ['Buy COMBO: 1 BOOK QA', 'Buy COMBO: 1 BOOK QA = 999 PHP or 1299 PHP']:
            n = normalize({'fields': {'radio': {'choice': label}}}, POLICY)
            self.assertIsNone(n['amount'])
            self.assertTrue(n['reason'])
        # Product owner 14/11: priced non-book EDU products count as sales.
        n = normalize({'fields': {'radio': {'choice': 'Buy COMBO: 1 Vacuum sealer = 1399 PHP, Free shipping'}}}, POLICY)
        self.assertEqual((n['amount'], n['shipping'], n['reason']), ('1399', '0', ''))

    def test_priced_non_book_products_and_payment_suffix(self):
        cases = [
            ('Buy 1: Sketchup Library USB = 1299 PHP + 80 PHP Shipping COD • Cash on Delivery', ('1299', '80')),
            ('Buy Combo: 1 SketchUp Library USB + 1 The Definitive Guide to SketchUp Book = ₱1,699\nFree Shipping • Cash on Delivery', ('1699', '0')),
        ]
        for label, money in cases:
            with self.subTest(label=label):
                n = normalize({'currency': 'PHP', 'fields': {'radio': {'radio_input_1': label, 'radio_input_2': 'QA'}}}, POLICY)
                self.assertEqual((n['amount'], n['shipping'], n['currency'], n['reason']), (*money, 'PHP', ''))
        for label in ['Buy Combo: 1 SketchUp Library USB', 'Buy 1: USB = 999 PHP or 1299 PHP', 'Buy 1: USB = 1299 PHP + 80 USD Shipping']:
            with self.subTest(label=label):
                n = normalize({'currency': 'PHP', 'fields': {'radio': {'radio_input_1': label}}}, POLICY)
                self.assertIsNone(n['amount'])
                self.assertTrue(n['reason'])

    def test_freely_worded_priced_choice_is_read(self):
        # ADR-0098: EDU forms seen 18-19/11 that were held as "Thiếu sản phẩm".
        cases = [
            ({'radio_input_1': 'Buy 1 <QA DIET> 1 <QA KITCHEN>', 'radio_input_2': 'Combo 2 Books = 1199 PHP + Free Shipping'},
             ('1199', '0', 'QA DIET | QA KITCHEN')),
            ({'radio_input_1': 'Buy COMBO 2 ( 1 BOOK: " QA Frozen " + 1 BOOK: " QA Apps" = 1559 PHP, Free shipping', 'radio_input_2': 'QA FROZEN'},
             ('1559', '0', 'QA APPS | QA FROZEN')),
            ({'radio_input_1': 'Combo "QA Diet + QA Kitchen" = 1199 PHP + Free Shipping', 'radio_input_2': 'QA DIET'},
             ('1199', '0', 'QA DIET + QA KITCHEN')),
        ]
        for fields, (amount, shipping, product) in cases:
            with self.subTest(fields=fields):
                n = normalize({'currency': 'PHP', 'fields': {'radio': fields}}, POLICY)
                self.assertEqual((n['amount'], n['shipping'], n['product'], n['reason']), (amount, shipping, product, ''))
        # Two priced choices, an unclear price or another currency still wait.
        for fields in [{'a': 'Combo 2 Books = 1199 PHP + Free Shipping', 'b': 'Combo 3 Books = 1499 PHP + Free Shipping'},
                       {'a': 'Combo 2 Books = 1199 PHP or 1299 PHP'}, {'a': 'Combo 2 Books = 129k + 25k ship'},
                       {'a': 'Combo 2 Books = 1199 PHP'}]:
            with self.subTest(fields=fields):
                n = normalize({'currency': 'PHP', 'fields': {'radio': fields}}, POLICY)
                self.assertTrue(n['reason'])

    def test_single_book_and_cod_ship(self):
        n = normalize({'fields':{'radio':{'arbitrary':'Buy 1 Book "QA SALAD" = 699 PHP + 80 PHP Shipping COD'}},
                       'total_price':10000,'shipping_fee':0}, POLICY)
        self.assertEqual((n['amount'],n['shipping'],n['currency'],n['product'],n['reason']),
                         ('699','80','PHP','QA SALAD',''))
        self.assertIn('source_price_difference',n['warnings'])

    def test_combo_is_one_price_and_no_generic_product_guess(self):
        p={'fields':{'radio':{'buy':'Buy Combo 2 Books = 1199 PHP+ Freeship'}}}
        n=normalize(p,POLICY)
        self.assertEqual((n['amount'],n['shipping'],n['reason']),('1199','0',''))
        self.assertEqual(n['product'], 'Buy Combo 2 Books')
        self.assertTrue(n['product_unidentified'])
        p['product']='QA BOOK SET'
        n=normalize(p,{**POLICY,'product_aliases':{'qa book set':'QA-SET'}})
        self.assertEqual((n['amount'],n['product'],n['reason']),('1199','QA-SET',''))

    def test_currency_and_no_fallback_to_clothing(self):
        p={'fields':{'radio':{'buy':'Buy 1 Book "QA" = 799 PHP', 'currency':'USD'}}}
        self.assertEqual(normalize(p,POLICY)['reason'],'currency_conflict')
        n=normalize({'fields':{'radio':{'buy':'1 váy giá 129k + 25k ship'}},'total_price':10000},POLICY)
        self.assertEqual(n['reason'],'book_selection_missing');self.assertIsNone(n['amount'])

    def test_missing_shipping_and_changed_price(self):
        n=normalize({'combo':'Buy 1 Book "QA" = 899 PHP'},POLICY)
        self.assertEqual(n['amount'],'899');self.assertIsNone(n['shipping'])


class BookFlowTests(TestCase):
    send=DynamicPageTests.send
    process=DynamicPageTests.process

    def setUp(self):
        DynamicPageTests.setUp(self)
        self.payload.pop('product', None)  # Book forms send their product in radio_input_2.
        self.root=Path(self.directory.name)/'teams';self.root.mkdir()
        self.team=self.c['report_webhook']['team_uuid']
        (self.root/'index.json').write_text(json.dumps({'teams':{self.team:'edu.json'}}))
        (self.root/'edu.json').write_text(json.dumps({**POLICY,'team_uuid':self.team}))
        self.team_env=patch.dict(os.environ,{'WEBCAKE_TEAM_CONFIG_DIR':str(self.root)})
        self.team_env.start();self.addCleanup(self.team_env.stop)
        self.payload.update(currency='PHP', fields={'radio':{'choice':'Buy 1 Book "QA SALAD" = 699 PHP + 80 PHP Shipping COD'}})

    def test_native_php_replay_and_vnd_storage(self):
        for _ in range(3):self.send();self.process()
        report=WebcakeReportOrder.objects.get()
        self.assertEqual((report.amount,report.currency),(Decimal('699'),'PHP'))
        self.assertEqual(Order.objects.count(),1);self.assertIsNone(Order.objects.get().value)
        r=WebcakeWebhookInbox.objects.get()
        self.assertEqual(r.receive_count,3);self.assertEqual(r.normalized['shipping'],'80')
        from .webcake_reporting import apply_report_sales
        from unittest.mock import patch as mock
        day=str(r.source_day);emp=str(r.employee_uuid)
        daily={'employee_uuid':emp,'date':day,'value':None,'count':None}
        person={'key':emp,'employee_uuid':emp,'team_uuid':self.team,'employee_code':'QA','name':'QA'}
        base={'groups':{'employee_uuid':[person],'employee_date':[daily]},'source':'test'}
        with mock('crm_domain.webcake_reporting.summarize_report', return_value={}), mock('crm_domain.report_freshness.webcake_version',return_value='test'):
            apply_report_sales(base,{},self.ctx,[r.source_day],self.team)
        self.assertEqual(Decimal(str(daily['value'])),Decimal('310042'))  # (699 + 80) * 398
        self.assertEqual(daily['count'],1);self.assertFalse(daily['sales_partial'])

    def test_ads_reads_own_php_order_without_contact_or_review_access(self):
        from types import SimpleNamespace
        from uuid import uuid4
        from rest_framework.test import APIClient
        self.send(); self.process()
        order = Order.objects.get()
        client = APIClient()
        ctx = {**self.ctx, 'role':'ads', 'employee_uuid':str(order.employee_uuid),
               'team_uuid':str(order.team_uuid)}
        client.force_authenticate(user=SimpleNamespace(is_authenticated=True), token=ctx)
        detail = client.get(f'/api/v1/crm/orders/{order.pk}/')
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(detail.data['pricing']['amount'], '699.00')
        self.assertEqual(detail.data['pricing']['currency'], 'PHP')
        self.assertEqual(detail.data['pricing']['shipping'], '80')
        for key in ['customer_name','customer_phone','customer_address','history','reconciliation']:
            self.assertNotIn(key, detail.data)
        self.assertFalse(detail.data['can_edit_price'])
        for path in ['webcake/review/', 'webcake/blacklist/']:
            self.assertEqual(client.get('/api/v1/crm/'+path).status_code, 403)
        self.assertEqual(client.post(f'/api/v1/crm/orders/{order.pk}/price/', {}, format='json').status_code, 403)
        client.force_authenticate(user=SimpleNamespace(is_authenticated=True), token={**ctx, 'employee_uuid':str(uuid4())})
        self.assertEqual(client.get(f'/api/v1/crm/orders/{order.pk}/').status_code, 404)
        self.assertEqual(client.get('/api/v1/crm/orders/').data['count'], 0)

    def test_missing_file_holds_durable_receipt(self):
        (self.root/'edu.json').unlink()
        self.assertEqual(self.send().status_code,202);self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason,'team_mapping_unavailable')
        self.assertFalse(Order.objects.exists())

    def test_restored_team_file_recovers_without_resending(self):
        from django.utils import timezone
        path = self.root/'edu.json'
        policy = path.read_text()
        path.unlink()
        self.send(); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual(row.reason, 'team_mapping_unavailable')
        self.assertIsNotNone(row.next_attempt_at)
        path.write_text(policy)
        row.next_attempt_at = timezone.now(); row.save()
        self.process()
        row.refresh_from_db()
        self.assertEqual(row.state, 'accepted')
        self.assertEqual(WebcakeReportOrder.objects.get().amount, Decimal('699'))
        self.assertEqual(Order.objects.count(), 1)

    def test_team_is_server_owned_and_unknown_team_not_inherited(self):
        self.send(team_uuid='hostile');self.process()
        self.assertEqual(str(WebcakeWebhookInbox.objects.get().team_uuid),self.team)
        self.assertIsNone(team_policy('unconfigured-team'))

    def test_accepted_receipt_unchanged_after_config_change(self):
        self.send();self.process()
        (self.root/'edu.json').write_text('{}')
        self.send();self.process()
        self.assertEqual(WebcakeReportOrder.objects.get().amount,Decimal('699'))
        self.assertEqual(WebcakeWebhookInbox.objects.get().state,'accepted')

    def test_generic_combo_is_accepted_once_and_alias_change_preserves_history(self):
        self.payload['fields']['radio']['choice']='Buy Combo 2 Books = 1199 PHP+ Freeship'
        self.send();self.process()
        row=WebcakeWebhookInbox.objects.get()
        self.assertEqual(row.state,'accepted');self.assertEqual(Order.objects.count(),1)
        (self.root/'edu.json').write_text(json.dumps({**POLICY,'team_uuid':self.team,'version':2,
            'product_aliases':{'buy combo 2 books = 1199 php+ freeship':'QA VERIFIED BOOK SET'}}))
        from django.utils import timezone
        row.next_attempt_at=timezone.now();row.save();self.process()
        self.assertEqual(WebcakeReportOrder.objects.get().amount,Decimal('1199'))
        self.assertEqual(WebcakeWebhookInbox.objects.get().normalized['shipping'],'0')
        self.send(); self.process()
        self.assertEqual(Order.objects.count(),1)
        self.assertEqual(WebcakeReportOrder.objects.count(),1)

    def test_generic_combo_duplicate_against_named_book_and_blacklist(self):
        self.payload['fields']['radio']['radio_input_2']='QA SALAD'
        self.send(); self.process()
        self.payload['fields']['radio']['choice']='Buy Combo 2 Books = 1199 PHP + Freeship'
        self.send(display_id=26); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='26').reason,'duplicate_auto_excluded')
        with patch('crm_domain.webcake_review.check',return_value=(2,True)):
            self.send(display_id=27,phone_number='0900000002');self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='27').reason,'phone_blacklisted')
        self.assertEqual(Order.objects.count(),1)

    def test_retry_old_generic_combo_without_duplicate_and_replay(self):
        self.payload['fields']['radio']['choice']='Buy Combo 2 Books = 1199 PHP + Freeship'
        self.send(display_id=26)
        row=WebcakeWebhookInbox.objects.get()
        row.reason='missing_product_mapping';row.product='';row.duplicate_group='';row.save()
        self.process(); self.send(display_id=26); self.process()
        row.refresh_from_db()
        self.assertEqual(row.state,'accepted')
        self.assertEqual((WebcakeReportOrder.objects.get().amount,Order.objects.count()),(Decimal('1199'),1))

    def test_generic_group_records_first_and_drops_repeats(self):
        # ADR-0085: the earliest order of the group is recorded, the repeats are dropped.
        self.payload['fields']['radio']['choice']='Buy Combo 2 Books = 1199 PHP + Freeship'
        self.payload['fields']['radio']['radio_input_2']='QA SALAD'
        self.send(display_id=26);self.send(display_id=27);self.send(display_id=28)
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='26').state,'accepted')
        self.assertEqual(WebcakeWebhookInbox.objects.filter(reason='duplicate_auto_excluded').count(),2)
        self.assertEqual(Order.objects.count(),1)

    def test_named_and_unnamed_pending_orders_are_not_order_dependent(self):
        self.payload['fields']['radio']['radio_input_2']='QA SALAD'
        from .webcake_webhook import process_one
        named = 'Buy 1 Book "QA SALAD" = 699 PHP + 80 PHP Shipping COD'
        generic = 'Buy Combo 2 Books = 1199 PHP + Freeship'
        for offset, choices in enumerate(((named, generic), (generic, named))):
            phone = '090000001' + str(offset)
            for index, choice in enumerate(choices):
                self.payload['fields']['radio']['choice'] = choice
                self.send(display_id=100+offset*2+index, phone_number=phone)
            rows = list(WebcakeWebhookInbox.objects.filter(normalized_phone=phone).order_by('display_id'))
            self.assertEqual(len(rows), 2)
            self.assertTrue(all(r.normalized.get('version') == 'webcake-books-php-v1' for r in rows))
            with patch('crm_domain.webcake_sync.authorize', return_value=self.ctx):
                # Processing order does not matter: the earliest received order is the one recorded.
                for row in reversed(rows):
                    process_one(row.pk, self.c)
            first, repeat = sorted(WebcakeWebhookInbox.objects.filter(normalized_phone=phone), key=lambda r: (r.received_at, int(r.display_id), str(r.pk)))
            self.assertEqual(str(first.display_id), str(100+offset*2))
            self.assertEqual(first.state, 'accepted')
            self.assertEqual((repeat.state, repeat.reason), ('excluded', 'duplicate_auto_excluded'))
        self.assertEqual(Order.objects.count(), 2)

    def test_same_phone_different_products_are_accepted_and_replay_is_unchanged(self):
        from uuid import uuid4
        from django.utils import timezone
        first = {'radio_input_1':'Buy 1 BOOK: QA CANDLE = 799 PHP + 80 PHP Shipping COD',
                 'radio_input_2':'QA CANDLE'}
        second = {'radio_input_1':'Buy COMBO 2 BOOKS = 1399 PHP + Free shipping',
                  'radio_input_2':'QA CAKES'}
        page2=f'https://www.webcake.me/preview/{uuid4()}/'
        self.send(display_id=55,fields={'radio':first})
        self.send(display_id=57,fields={'radio':second},location=page2)
        # Recover both members of an old broad phone/day match using normal processing.
        WebcakeWebhookInbox.objects.update(reason='suspected_duplicate',next_attempt_at=timezone.now())
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.filter(state='accepted').count(),2)
        reports=list(WebcakeReportOrder.objects.order_by('amount').values('id','amount','currency','order_id'))
        self.assertEqual([r['amount'] for r in reports],[Decimal('799'),Decimal('1399')])
        self.assertEqual(sum((Decimal(r.normalized['amount'])+Decimal(r.normalized['shipping']))*398 for r in WebcakeWebhookInbox.objects.all()),Decimal('906644'))
        for _ in range(2):
            self.send(display_id=55,fields={'radio':first})
            self.send(display_id=57,fields={'radio':second},location=page2)
            self.process()
        self.assertEqual(list(WebcakeReportOrder.objects.order_by('amount').values('id','amount','currency','order_id')),reports)
        self.assertEqual(Order.objects.count(),2)

    def test_fake_phone_is_dropped(self):
        # ADR-0098: a test/fake number (one repeated digit, or a plain run) never counts, as in the Sheet.
        for display, phone in ((61, '+639999999999'), (62, '0999999999'), (63, '639123456789')):
            self.send(display_id=display, phone_number=phone)
        self.send(display_id=64, phone_number='09171234560')
        self.process()
        for display in ('61', '62', '63'):
            self.assertEqual(WebcakeWebhookInbox.objects.get(display_id=display).reason, 'invalid_phone_auto_excluded')
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='64').state, 'accepted')

    def test_same_product_different_combo_or_page_is_dropped_as_repeat(self):
        from uuid import uuid4
        self.payload['fields']['radio']['radio_input_2']=' QA SALAD '
        self.send();self.process()
        self.send(display_id=27,location=f'https://www.webcake.me/preview/{uuid4()}/',fields={'radio':{
            'choice':'Buy Combo 2 Books = 1199 PHP + Free shipping','radio_input_2':'qa   salad'}})
        self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='27').reason,'duplicate_auto_excluded')
        self.assertEqual(Order.objects.count(),1)

    def test_unnamed_combo_does_not_prove_same_product(self):
        self.send();self.process()
        self.send(display_id=27,fields={'radio':{'choice':'Buy Combo 2 Books = 1199 PHP + Freeship'}})
        self.process()
        self.assertEqual(Order.objects.count(),2)
        self.assertEqual(WebcakeWebhookInbox.objects.filter(reason='suspected_duplicate').count(),0)

    def test_same_page_different_products_and_flat_field(self):
        self.send(fields={'radio_input_1':'Buy Combo 2 Books = 1199 PHP + Freeship','radio_input_2':'QA A'})
        self.send(display_id=27,fields={'radio_input_1':'Buy Combo 2 Books = 1199 PHP + Freeship','radio_input_2':'QA B'})
        self.process()
        self.assertEqual(Order.objects.count(),2)

    def test_duplicate_across_pages_and_blacklist(self):
        from uuid import uuid4
        self.send();self.process()
        self.send(location=f'https://www.webcake.me/preview/{uuid4()}/');self.process()
        self.assertEqual(WebcakeReportOrder.objects.count(),1)
        self.assertEqual(WebcakeWebhookInbox.objects.filter(reason='duplicate_auto_excluded').count(),1)

    def test_currency_conflict_never_publishes(self):
        self.send(currency='VND');self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().reason,'currency_conflict')
        self.assertFalse(Order.objects.exists())

    def test_team_mapping_api_cannot_silently_edit_unused_employee_policy(self):
        from types import SimpleNamespace
        from .models import WebcakeEmployeeConnection
        c=WebcakeEmployeeConnection.objects.get()
        url=f'/api/v1/crm/webcake/connections/{c.pk}/mapping/'
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token={'role':'accountant'})
        self.assertEqual(self.client.get(url).data['default_currency'],'PHP')
        self.assertEqual(self.client.post(url,{},format='json').status_code,400)
        self.client.force_authenticate(user=SimpleNamespace(is_authenticated=True),token={'role':'ads'})
        self.assertEqual(self.client.get(url).status_code,403)

from django.test import TransactionTestCase
from django.db import connection, close_old_connections
from concurrent.futures import ThreadPoolExecutor

class ConcurrentBookProductTests(TransactionTestCase):
    setUp=BookFlowTests.setUp
    send=BookFlowTests.send

    def test_parallel_product_rules_and_same_receipt_replay(self):
        if connection.vendor!='postgresql':self.skipTest('PostgreSQL row-lock test')
        from .webcake_webhook import process_one
        from django.utils import timezone
        for n,title in [(71,'QA A'),(72,'QA B'),(73,'QA C'),(74,'QA C')]:
            self.send(display_id=n,fields={'radio':{'radio_input_1':'Buy Combo 2 Books = 1199 PHP + Freeship','radio_input_2':title}})
        def process(pk):
            close_old_connections()
            try:process_one(pk,self.c)
            finally:close_old_connections()
        ids=list(WebcakeWebhookInbox.objects.values_list('pk',flat=True))
        with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx):
            with ThreadPoolExecutor(max_workers=4) as pool:list(pool.map(process,ids))
        # ADR-0085: of the two QA C orders the earlier one is recorded, the repeat dropped.
        self.assertEqual(set(WebcakeWebhookInbox.objects.filter(state='accepted').values_list('display_id',flat=True)),{'71','72','73'})
        self.assertEqual(set(WebcakeWebhookInbox.objects.filter(reason='duplicate_auto_excluded').values_list('display_id',flat=True)),{'74'})
        WebcakeWebhookInbox.objects.filter(state='accepted').update(next_attempt_at=timezone.now())
        with patch('crm_domain.webcake_sync.authorize',return_value=self.ctx):
            with ThreadPoolExecutor(max_workers=4) as pool:list(pool.map(process,ids+ids))
        self.assertEqual(Order.objects.count(),3)
        self.assertEqual(WebcakeReportOrder.objects.count(),3)
