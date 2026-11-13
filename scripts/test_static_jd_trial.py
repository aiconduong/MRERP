"""Synthetic HTML only. Run with: python -m unittest discover -s scripts -p test_static_jd_trial.py"""
import unittest

from build_static_jd_trial import CleanJD


class StaticJDTests(unittest.TestCase):
    def clean(self, source):
        parser = CleanJD()
        parser.feed(source)
        return parser.output()

    def test_keeps_content_formatting_and_responsive_table_ratios(self):
        result = self.clean('<h6><strong>Nội dung HR</strong></h6><div class="callout-block" style="background-color:rgb(217,245,214);white-space:pre;">Một\nHai</div><table data-ace-table-col-widths="3;1"><colgroup><col width="3"><col width="1"></colgroup><tr><td colspan="2">Giữ bảng</td></tr></table>')
        self.assertIn('<strong>Nội dung HR</strong>', result)
        self.assertIn('background-color:rgb(217,245,214)', result)
        self.assertIn('white-space:pre-wrap', result)
        self.assertIn('width:75.000%', result)
        self.assertIn('width:25.000%', result)
        self.assertIn('colspan="2"', result)

    def test_removes_active_content_remote_images_and_collaboration_metadata(self):
        result = self.clean('<script>alert(1)</script><iframe src="https://example.test"></iframe><span class="lark-record-clipboard" data-secret="value">metadata</span><div onclick="bad()" data-author="private" style="color:red;background-image:url(https://example.test);font-size:expression(bad);">HR<img src="https://example.test/?token=private" onerror="bad()"></div><a href="javascript:alert(1)">Link</a>')
        for forbidden in ('script', 'iframe', 'metadata', 'onclick', 'onerror', 'private', 'example.test', 'expression', 'javascript', 'data-author'):
            self.assertNotIn(forbidden, result)
        self.assertIn('src="./logo.webp"', result)
        self.assertIn('color:red', result)
        self.assertIn('HR', result)

    def test_fails_on_unmapped_extra_images(self):
        with self.assertRaises(ValueError):
            self.clean('<img src="one"><img src="two">')


if __name__ == '__main__':
    unittest.main()
