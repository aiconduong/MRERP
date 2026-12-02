"""Prod 28/11/2026: EDU's new food pages send fields.radio = {marketer, order_option, product_name} and word the
price "= 999 PHP+ Free Ship COD". "Free Ship" was not read as free shipping, so 328 orders stayed "Thiếu sản phẩm"."""
from django.test import SimpleTestCase

from .webcake_form_mapping import parse_combo
from .webcake_team_mapping import normalize_books

POLICY = {'profile': 'books_php_v1', 'version': 1, 'product_aliases': {}}


def order(option, product='CRISPY DRIED SWEET THAI JACKFRUIT'):
    return {'display_id': '1', 'currency': 'PHP', 'total_price': '10.000', 'shipping_fee': 0,
            'variations': f'{product} (): 2 x ₱ 0',
            'fields': {'radio': {'marketer': 'HUULX', 'order_option': option, 'product_name': product},
                       'country_select': '63', 'country-select-name': 'Philippines'}}


class FreeShipTests(SimpleTestCase):
    def test_free_ship_is_free_shipping(self):
        for text in ('Buy 2 Bags = 999 PHP+ Free Ship COD', 'Buy 15 Packs = 1050 PHP + Free Ship COD',
                     'Buy 3 Bags (1.5 KG) = 1000 PHP + Free Ship COD', 'Combo = 899 PHP + FREE SHIP'):
            parsed = parse_combo(text)
            self.assertFalse(parsed['ambiguous'], text)
            self.assertEqual(parsed['shipping'], '0', text)

    def test_existing_wordings_unchanged(self):
        self.assertEqual(parse_combo('Buy 1 Bag = 599 PHP + 80 PHP Ship COD')['shipping'], '80')
        self.assertEqual(parse_combo('Buy 1 = 899 PHP + Free shipping')['shipping'], '0')
        self.assertEqual(parse_combo('Combo 2 = 1199 PHP + Freeship')['shipping'], '0')
        self.assertIsNone(parse_combo('Buy 2 Bags = 999 PHP')['shipping'])  # no shipping word: still held
        self.assertTrue(parse_combo('Buy 2 = 999 PHP + 80 PHP Ship + Free Ship')['ambiguous'])

    def test_food_page_wordings_from_prod(self):
        cases = {
            'Buy 1 PCS: 550 PHP + 80 PHP Shipping COD': ('550', '80'),
            'Buy 2 SET: 980 PHP + Free shipping': ('980', '0'),
            'Buy 2 Bags : 759 PHP + Free  Shipping': ('759', '0'),
            'Buy 4 pcs = 1300 PHP + Free Shipping (BEST COMBO ✅ Only 325 PHP/PC)': ('1300', '0'),
            'Buy 2 pcs = 469 PHP + 80 Shipping COD': ('469', '80'),
            'Buy 2 PCS = 480 PHP + 80 PHP Shipping COD (+2 Free Hooks 🎁)': ('480', '80'),
            'Buy 2 Get 2 (4 Bags) = 1099 PHP Free shiping - 𝐁𝐄𝐒𝐓 𝐏𝐑𝐈𝐂𝐄 ✔️': ('1099', '0'),
            'Buy 3 Bags (1,5Kg) = 1150 PHP +Free Ship COD (380PHP/BAG - SAVE 580PHP)': ('1150', '0'),
            'Buy 6 Bags (3Kg) = 1650 PHP + Free Ship COD ✅ (275PHP/BAG)': ('1650', '0'),
            'Buy 20 Packs = 1200 PHP + Free Ship COD (Only ₱60/ pack)': ('1200', '0'),
            'Buy 2 BAG(60 packs) = 899 PHP + Free fee ship': ('899', '0'),
            'Buy 2 Boxes = 550 PHP + 80 PHP Shipping Fee': ('550', '80'),
            'Buy 1 BAG(30 packs) = 499 PHP + 80 PHP fee ship': ('499', '80'),
            'Buy 12 Pairs = 999 PHP + Free Ship COD - BEST COMBO ✔️(Only ₱ 83/Pair)': ('999', '0'),
            '🥉Buy 3 Bags = 599 PHP + 80 Shipping COD': ('599', '80'),
        }
        for text, (amount, ship) in cases.items():
            parsed = parse_combo(text)
            self.assertEqual((parsed['amount'], parsed['shipping'], parsed['currency']), (amount, ship, 'PHP'), text)

    def test_unclear_wordings_stay_held(self):
        for text in ('🥉Buy 30 sets = 420 PHP + 80 PHP shipping free',  # paid and free at once
                     'Buy 2 = 469 PHP + 80 Shipping + Free Ship',
                     'Buy 1 = 999 PHP or 1500 PHP',
                     'Size: 42'):
            parsed = parse_combo(text)
            self.assertTrue(parsed is None or parsed['ambiguous'] or parsed['shipping'] is None, text)

    def test_food_form_reads_price_and_product_name(self):
        result = normalize_books(order('Buy 2 Bags = 999 PHP+ Free Ship COD'), POLICY)
        self.assertEqual((result['amount'], result['shipping'], result['currency']), ('999', '0', 'PHP'))
        self.assertEqual(result['product'], 'CRISPY DRIED SWEET THAI JACKFRUIT')
        self.assertEqual(result['reason'], '')

    def test_two_products_on_one_page_stay_apart(self):
        a = normalize_books(order('Buy 15 Packs = 1050 PHP + Free Ship COD', 'PEELED ROASTED WHOLE CHESTNUTS'), POLICY)
        b = normalize_books(order('Buy 3 Bags (1.5 KG) = 1000 PHP + Free Ship COD', 'TRADITIONAL SAUSAGE'), POLICY)
        self.assertNotEqual(a['product'], b['product'])
