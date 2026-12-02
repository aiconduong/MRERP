"""Prod 01/12/2026 (Trend GG, DONGNT): Trend forms put the product in fields.radio.product_name and the offer in
order_option ("Buy 1 Can (2 Kg) = …"), so the product report said "Form không có trường sản phẩm". product_name is
now read, only as a fallback: an explicit `product` field or an EDU "Buy …" choice still decides first."""
from django.test import SimpleTestCase

from .product_mapping import resolve_webcake
from .product_unknown import _raw_order_product
from uuid import uuid4 as _uuid4

from .product_mapping import key as _key


def catalog(name):
    return [dict(uuid=str(_uuid4()), name=name, name_key=_key(name), aliases=[], version=1)]


def trend(name='ORGANIC DRIED BLUEBERRIES', option='Buy 1 Get 1 (2 Bags) = 799 PHP Free shipping'):
    return {'fields': {'radio': {'marketer': 'DONGNT', 'order_option': option, 'product_name': name}}}


class ProductNameFieldTests(SimpleTestCase):
    def test_product_name_resolves_a_catalog_product(self):
        c = catalog('ORGANIC DRIED BLUEBERRIES')
        self.assertEqual(resolve_webcake(trend(), c)['product_uuid'], c[0]['uuid'])

    def test_unknown_name_is_assignable_not_missing(self):
        r = resolve_webcake(trend('WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0'), catalog('OTHER'))
        self.assertIsNone(r['product_uuid'])
        self.assertEqual(r['reason'], 'unknown_product')  # the Leader can map it in "Chưa xác định sản phẩm"
        self.assertEqual(_raw_order_product(trend('WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0')),
                         'WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0')

    def test_explicit_product_and_buy_choice_still_win(self):
        c = catalog('ALPHA') + catalog('BETA')
        p = trend('BETA'); p['product'] = 'ALPHA'
        self.assertEqual(resolve_webcake(p, c)['product_uuid'], c[0]['uuid'])
        edu = trend('BETA', 'Buy 1 Book: ALPHA = 100 PHP')
        self.assertEqual(resolve_webcake(edu, c)['product_uuid'], c[0]['uuid'])

    def test_placeholder_or_empty_name_stays_missing(self):
        for name in ('', 'product', 'undefined'):
            self.assertEqual(resolve_webcake(trend(name), catalog('ALPHA'))['reason'], 'missing_selection')


from io import StringIO
from unittest.mock import patch
from uuid import uuid4

from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from .models import Audit, ProductReference, WebcakeWebhookInbox
from .product_mapping import key


class FormNameCatalogTests(TestCase):
    """User 01/12/2026 ("Tự thêm vào danh mục"): form product names join the Team's catalog by themselves."""
    def setUp(self):
        cache.clear()
        self.team, self.actor = uuid4(), uuid4()
        ProductReference.objects.create(team_uuid=self.team, name='OLD PRODUCT', name_key=key('OLD PRODUCT'))
        self.order(trend('ORGANIC DRIED BLUEBERRIES'))
        self.order(trend('organic  dried blueberries'))  # same name, other spacing/case
        self.order(trend('WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0'))
        self.order({'fields': {'radio_input_1': 'Buy 1 Book: SOME BOOK = 100 PHP'}})  # book title: not a form name

    def order(self, payload):
        WebcakeWebhookInbox.objects.create(team_uuid=self.team, organization_id='org', page_id=uuid4(), display_id=str(uuid4())[:8],
            payload=payload, payload_hash='h', config_hash='c', last_received_at=timezone.now(), source_day=timezone.localdate())

    def names(self):
        return set(ProductReference.objects.filter(team_uuid=self.team).values_list('name', flat=True))

    def test_command_adds_only_form_names_and_is_idempotent(self):
        for _ in range(2):
            call_command('reconcile_products', team=self.team, apply=True, form_names_only=True, actor=self.actor,
                         reason='QA form product names', stdout=StringIO())
        self.assertEqual(self.names(), {'OLD PRODUCT', 'ORGANIC DRIED BLUEBERRIES', 'WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0'})
        self.assertEqual(ProductReference.objects.get(name='ORGANIC DRIED BLUEBERRIES').evidence['type'], 'form_product_name')

    def test_automatic_pass_adds_names_then_waits_six_hours(self):
        from .product_auto import FORM_NAMES, form_names
        with patch('crm_domain.automation_context.team_actors', return_value=[self.actor]):
            self.assertTrue(form_names())
            self.assertIn('ORGANIC DRIED BLUEBERRIES', self.names())
            self.assertEqual(Audit.objects.filter(action=FORM_NAMES).count(), 1)
            self.order(trend('BIOLOGICAL WEED KILLER POWDER'))
            self.assertFalse(form_names())  # same Team within 6 hours
            self.assertNotIn('BIOLOGICAL WEED KILLER POWDER', self.names())
            cache.clear()
            self.assertTrue(form_names())
            self.assertIn('BIOLOGICAL WEED KILLER POWDER', self.names())
