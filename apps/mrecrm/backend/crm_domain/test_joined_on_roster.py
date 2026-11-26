"""User 26/11/2026: a person is not listed in report periods before their join day ("Ngày vào làm" in ERP)."""
from unittest.mock import patch

from django.test import TestCase

from . import sheet_metrics
from .models import WebcakeReportOrder
from .test_ads_units import split_context


class JoinedOnRosterTests(TestCase):
    def setUp(self):
        self.ctx, self.team, *_ = split_context()
        self.new = self.ctx['employees'][1]  # the Ads Google person

    def listed(self, start, end):
        self.ctx['performance_employees'] = list(self.ctx['employees'])
        result = sheet_metrics.report_sheet({'team': self.team, 'from': start, 'to': end}, self.ctx, False)
        return {p['employee_uuid'] for p in result['groups']['employee_uuid']}

    def test_joiner_is_left_out_of_months_before_the_join_day(self):
        self.new['joined_on'] = '2026-12-10'
        self.assertNotIn(self.new['uuid'], self.listed('2026-11-01', '2026-11-30'))
        self.assertNotIn(self.new['uuid'], self.listed('2026-12-01', '2026-12-09'))
        self.assertIn(self.new['uuid'], self.listed('2026-12-01', '2026-12-10'))
        self.assertIn(self.new['uuid'], self.listed('2027-01-01', '2027-01-31'))

    def test_no_join_day_keeps_the_old_behaviour(self):
        self.new['joined_on'] = None
        self.assertIn(self.new['uuid'], self.listed('2026-11-01', '2026-11-30'))

    def test_wrong_join_day_never_hides_webcake_sales(self):
        self.new['joined_on'] = '2026-12-10'
        with patch.object(WebcakeReportOrder.objects, 'filter') as orders:
            orders.return_value.values_list.return_value = [self.new['uuid']]
            self.assertIn(self.new['uuid'], self.listed('2026-11-01', '2026-11-30'))
