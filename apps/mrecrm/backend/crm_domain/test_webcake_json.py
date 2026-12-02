"""User 27/11/2026: Webcake "Trường tùy chỉnh JSON" sends the order from a template; a quoted {{x}} arrives as text.
The JSON-mode order must read exactly like the same order sent as the field list."""
import json
import re

from django.test import SimpleTestCase

from .webcake_setup import FIELDS, json_template
from .webcake_webhook import from_json_template


class JsonTemplateTests(SimpleTestCase):
    def test_template_lists_every_mapping_field_and_parses_once_filled(self):
        text = json_template()
        filled = re.sub(r'(?<!")\{\{\w+\}\}(?!")', '{}', text)  # Webcake's own check: unquoted {{x}} is a value
        self.assertEqual(list(json.loads(filled)), FIELDS)
        self.assertIn('"fields": {{fields}}', text)
        self.assertIn('"product": "{{product}}"', text)

    def test_text_values_get_the_field_list_types_back(self):
        sent = from_json_template({'display_id': '7001', 'status': '0', 'is_draft': 'false', 'total_price': '1299',
                                   'fields': '{"radio": {"ads": "AD01"}}', 'variations': '[{"quantity": 1}]'})
        self.assertEqual(sent, {'display_id': '7001', 'status': 0, 'is_draft': False, 'total_price': '1299',
                                'fields': {'radio': {'ads': 'AD01'}}, 'variations': [{'quantity': 1}]})

    def test_draft_sent_as_text_stays_a_draft(self):
        self.assertIs(from_json_template({'is_draft': 'true'})['is_draft'], True)
        self.assertIs(from_json_template({'is_draft': ' TRUE '})['is_draft'], True)

    def test_unfilled_placeholders_and_empty_objects_are_left_out(self):
        self.assertEqual(from_json_template({'product': '{{product}}', 'fields': '', 'variations': '', 'page_name': '{{ page_name }}',
                                             'full_name': 'Khách'}), {'full_name': 'Khách'})

    def test_field_list_values_are_untouched(self):
        old = {'display_id': 7001, 'status': 0, 'is_draft': False, 'fields': {'a': 1}, 'product': 'product', 'currency': ''}
        self.assertEqual(from_json_template(dict(old)), old)

    def test_text_that_is_not_json_is_left_for_the_normal_refusal(self):
        self.assertEqual(from_json_template({'fields': 'không phải JSON', 'status': 'Mới'}), {'fields': 'không phải JSON', 'status': 'Mới'})
