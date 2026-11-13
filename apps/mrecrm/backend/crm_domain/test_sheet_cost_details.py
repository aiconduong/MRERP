from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from .tests import context
from .models import SheetCostSnapshot
from .sheet_cost_details import import_details
from .sheet_metrics import preview_sheet, commit_sheet


class SheetCostDetailTests(TestCase):
    def setUp(self):
        self.ctx = context('ceo')
        self.team = self.ctx['team_uuid']
        self.client = APIClient()
        p = patch('crm_domain.identity.fetch_context', side_effect=lambda r: self.ctx)
        p.start(); self.addCleanup(p.stop)
        self.raw = '01/10\tPRODUCT ONE\tNV001\tAGENCY\t1.234,50\t26.250,000\t0,05\tAccount'
        self.when = timezone.now()

    def load(self, raw=None, **kwargs):
        return import_details(raw or self.raw, team=self.team, employees=self.ctx['employees'], year=2026,
                              source='Synthetic CHI PHÍ', observed_at=kwargs.get('when', self.when))

    def report(self, **params):
        return self.client.get('/api/v1/crm/reports/', {'report_source':'sheet', 'view':'product_day',
            'team':self.team, 'from':'2026-10-01', 'to':'2026-10-02', **params})

    def test_preserves_totals_decimal_duplicate_rows_and_idempotence(self):
        p = preview_sheet({'kind':'sheet_metrics','team_uuid':self.team,'from':'2026-10-01','to':'2026-10-01',
            'orders_tsv':'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t5000', 'costs_tsv':'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t999'}, self.ctx)
        commit_sheet(p['uuid'], {'version':p['version'],'complete':True}, self.ctx)
        before = self.report().data
        raw = self.raw+'\n'+self.raw
        self.load(raw); self.load(raw)
        self.assertEqual(SheetCostSnapshot.objects.count(), 1)
        after = self.report().data
        details = after.pop('product_costs')
        self.assertEqual(after, before)
        self.assertEqual(len(details['details']), 2)
        self.assertEqual(Decimal(details['ad_cost']), Decimal('2469'))
        self.assertIsNone(details['days'][1]['ad_cost'])
        self.assertFalse(details['complete'])
        self.assertEqual(details['details'][0]['rate'], '26250.000')
        self.assertEqual(details['details'][0]['ads_spend'], '0.05')
        self.assertEqual(details['details'][0]['account_name'], 'Account')

    def test_scope_before_details_and_no_source_accounts_exposed(self):
        self.load()
        self.ctx['role'] = 'ads'
        self.assertEqual(len(self.report().data['product_costs']['details']), 1)
        self.assertEqual(self.report(employee=str(uuid4())).status_code, 400)
        self.ctx['employee_uuid'] = str(uuid4())
        self.assertEqual(self.report().data['product_costs']['details'], [])
        self.ctx['role'] = 'leader'; self.ctx['teams'] = []
        self.assertEqual(self.report().status_code, 403)

    def test_replacement_not_addition_and_invalid_input_atomic(self):
        self.load()
        self.load(self.raw.replace('1.234,50','0'), when=self.when+timedelta(seconds=1))
        self.assertEqual(Decimal(self.report().data['product_costs']['ad_cost']), 0)
        for raw in [self.raw.replace('NV001','UNKNOWN'), self.raw.replace('1.234,50','NaN'), self.raw+'\textra']:
            with self.assertRaises(ValueError):
                self.load(raw)
        self.assertEqual(SheetCostSnapshot.objects.count(), 2)
