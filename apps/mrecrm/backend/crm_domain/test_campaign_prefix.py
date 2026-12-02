"""Prod 01/12/2026 (Trend FB): campaign names "CODE-VIT-<product>-<note>" whose product name has hyphens
(HEAVY-DUTY, ANTI-ABRASION) never matched: the Sheet rule takes the third '-' segment. A catalog product name at the
start of the part after "-VIT-", followed by '-' or the end, now names the product (longest name wins). Catalog only,
no guessing; the earlier rules still decide first."""
from uuid import uuid4

from django.test import SimpleTestCase

from .product_mapping import key, resolve_campaign


def catalog(*names):
    return [dict(uuid=str(uuid4()), name=n, name_key=key(n), aliases=[], version=1) for n in names]


class CampaignPrefixTests(SimpleTestCase):
    def setUp(self):
        self.c = catalog('HEAVY-DUTY 304 STAINLESS STEEL CUTTING BOARD', 'WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0',
                         'COFFEE', 'COFFEE SHOP AT HOME')

    def uuid(self, name):
        return resolve_campaign(name, self.c)['product_uuid']

    def test_hyphenated_product_with_any_note(self):
        board, paint = self.c[0]['uuid'], self.c[1]['uuid']
        self.assertEqual(self.uuid('HIEUFB-VIT-HEAVY-DUTY 304 STAINLESS STEEL CUTTING BOARD- 2'), board)
        self.assertEqual(self.uuid('LINHCHI-VIT- HEAVY-DUTY 304 STAINLESS STEEL CUTTING BOARD-MR146'), board)
        self.assertEqual(self.uuid('THUYDP-VIT-WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0-sơn nền 02 Scale'), paint)
        self.assertEqual(self.uuid('HUULX-VIT-WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0 -VITCC'), paint)
        self.assertEqual(self.uuid('VINHNB - VIT - WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0 -'), paint)

    def test_longest_name_and_word_boundary(self):
        self.assertEqual(self.uuid('NV-VIT-COFFEE SHOP AT HOME-test 2'), self.c[3]['uuid'])
        self.assertEqual(self.uuid('NV-VIT-COFFEE-abc'), self.c[2]['uuid'])
        self.assertIsNone(self.uuid('NV-VIT-COFFEEMAKER PRO-abc'))   # not followed by '-'
        self.assertIsNone(self.uuid('NV-VIT-COFFEE BEANS-abc'))      # a space is not a boundary
        self.assertIsNone(self.uuid('NV-VIT-UNKNOWN THING-abc'))
        self.assertEqual(resolve_campaign('NV-VIT-COFFEE BEANS-abc', self.c)['reason'], 'unrecognized_campaign_suffix')

    def test_wrong_format_is_unchanged(self):
        self.assertEqual(resolve_campaign('HEAVY-DUTY 304 STAINLESS STEEL CUTTING BOARD', self.c)['reason'], 'invalid_campaign_format')
