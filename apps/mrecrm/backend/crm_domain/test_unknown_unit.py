"""Prod 01/12/2026: "Chưa xác định sản phẩm" opened from Trend GG showed the FB numbers (same as Trend FB): the
breakdown rebuilt its report query without the Ads unit. It now carries the unit like the product table does."""
from unittest.mock import patch

from django.test import SimpleTestCase

from . import product_unknown


class UnknownUnitTests(SimpleTestCase):
    def run_breakdown(self, params, unit):
        seen = []
        empty = {'groups': {'employee_uuid': [], 'employee_date': []}, 'historical_periods': [], 'selected_account': None}
        def base(q, ctx):
            seen.append(dict(q))
            return empty
        projection = {'groups': {'employee_date': []}, 'historical_sources': []}
        with patch.object(product_unknown, 'parameters', return_value=('team-1', ['2026-12-01', '2026-12-31'], '')), \
             patch('crm_domain.ads_units.selected_unit', return_value=unit), \
             patch.object(product_unknown, 'team_base_report', side_effect=base), \
             patch.object(product_unknown, 'report_cpqc', side_effect=base), \
             patch.object(product_unknown, 'load_catalog', return_value=[]), \
             patch.object(product_unknown, 'project', return_value=projection), \
             patch.object(product_unknown, 'sales_rows', return_value=iter(())), \
             patch.object(product_unknown, 'converted', return_value=({}, [], None, {})), \
             patch('crm_domain.product_unknown.ProductReference.objects.filter') as products:
            products.return_value.order_by.return_value.values.return_value = []
            product_unknown.breakdown(params, {'role': 'ceo', 'employees': [], 'employee_uuid': 'me'})
        return seen

    def test_gg_unit_reaches_the_report_query(self):
        self.assertEqual([q.get('unit') for q in self.run_breakdown({'team': 'team-1', 'unit': 'GG'}, 'GG')], ['GG'])

    def test_whole_team_has_no_unit(self):
        self.assertEqual([q.get('unit') for q in self.run_breakdown({'team': 'team-1'}, '')], [None])
