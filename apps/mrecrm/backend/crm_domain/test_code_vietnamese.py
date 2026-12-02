"""Prod 01/12/2026 (Trend FB): campaigns "ĐAIGG-VIT-…" / "ĐAINP-VIT-…" went to "Chưa phân bổ" (~4,47 triệu in
December) although ĐAIGG and ĐAINP are in the Team's Ads code table: the code reader only took A–Z. Codes may now
use Vietnamese capital letters (Đ, Â…); spaces and other signs still break the rule."""
from django.test import SimpleTestCase

from .google_ads_codes import CODE
from .google_cost import unknown_code


class VietnameseCodeTests(SimpleTestCase):
    def test_campaign_codes_with_vietnamese_letters(self):
        self.assertEqual(unknown_code('ĐAIGG-VIT-ANTI-RUST PAINT IMPORTED FROM GERMANY-MR101'), 'ĐAIGG')
        self.assertEqual(unknown_code('đainp - VIT - BIOLOGICAL WEED KILLER POWDER'), 'ĐAINP')
        self.assertEqual(unknown_code('DONGNT - VIT - SOMETHING'), 'DONGNT')

    def test_broken_names_still_have_no_code(self):
        for name in ('Chiến dịch mới - VIT - X', 'ĐAIGG', 'A-VIT-X', 'MR.A-VIT-X', ''):
            self.assertEqual(unknown_code(name), '')

    def test_code_table_accepts_the_same_codes(self):
        self.assertTrue(CODE.fullmatch('ĐAIGG'))
        self.assertFalse(CODE.fullmatch('ĐAI GG'))
