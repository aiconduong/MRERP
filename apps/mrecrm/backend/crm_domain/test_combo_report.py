from copy import deepcopy
from decimal import Decimal
from unittest.mock import patch
from .test_company_orders import CompanyOrderTests, source_row
from .combo_report import apply_combo_sales
from .sheet_metrics import report_sheet


class ComboReportTests(CompanyOrderTests):
    def test_daily_overlay_missing_days_currency_and_scope(self):
        a = source_row(phone='111'); a[8] = 'Combo = 799 PHP + 80 PHP Shipping'
        b = source_row(2, phone='222'); b[8] = 'Combo = 1299 PHP, Free shipping'
        c = source_row(3, phone='333'); c[8] = 'Unknown'
        # Rows 4 and 5 repeat the same phone + product + day: only row 4 (the first) is recorded (ADR-0085, 18/11/2026).
        self.commit(self.preview([a, b, c, source_row(4), source_row(5)]))
        params = {'team': self.ctx['team_uuid'], 'from': '2026-10-01', 'to': '2026-10-03'}
        base = report_sheet(params, self.ctx)
        for r in base['groups']['employee_date']:
            r.update(value='999999', count=99, ad_cost='100', cost_complete=True)
        original = deepcopy(base)
        result = apply_combo_sales(base, params, self.ctx)
        self.assertEqual(base, original)
        self.assertEqual(result['metrics']['count'], 4)
        self.assertEqual(Decimal(result['metrics']['value']), Decimal('3477') * Decimal('398'))
        self.assertFalse(result['metrics']['ratio_applicable'])
        days = result['groups']['employee_date']
        self.assertEqual(days[0]['priced_count'], 2)  # row 4 has no shipping, so it is not fully priced
        self.assertIsNone(days[1]['value']); self.assertIsNone(days[1]['count'])
        self.assertEqual(days[1]['ad_cost'], '100')
        other = {**params, 'team': self.ctx['teams'][1]['uuid']}
        empty = apply_combo_sales(report_sheet(other, self.ctx), other, self.ctx)
        self.assertIsNone(empty['metrics']['value'])
        with patch('crm_domain.cpqc.report_cpqc', return_value=base):
            response = self.client.get('/api/v1/crm/reports/', {**params, 'report_source': 'facebook_sheet'})
        self.assertEqual(response.status_code, 200)
        # ADR-0075: the MKT report shows non-admin viewers 90% of sales, projected once.
        from .mkt_sales_display import project
        self.assertEqual(response.json(), project(base, self.ctx))
        self.assertNotIn('sales_fx', response.json())
        self.assertNotEqual(response.json()['metrics']['count'], 3)
        self.assertNotIn('Khách giả', str(response.json()))
