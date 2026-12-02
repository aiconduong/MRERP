"""Breakdown of "Chưa xác định sản phẩm": groups add up to the report row; Leader/CEO alias assignment."""
from decimal import Decimal
from uuid import uuid4
from .models import Audit, CampaignDay, ProductReference
from .test_product_report import ProductReportTests

URL = '/api/v1/crm/reports/products/unknown/'
ALIAS = '/api/v1/crm/reports/products/aliases/'


class UnknownProductTests(ProductReportTests):
    def unknown(self, **kw):
        r = self.client.get(URL, {**self.q, **kw}, HTTP_X_REPORT_FRESH='1')
        self.assertEqual(r.status_code, 200, getattr(r, 'data', r))
        return r.data

    def add_campaign(self, name, spend='5', campaign='7'):
        latest = CampaignDay.objects.order_by('-id').first()
        CampaignDay.objects.create(reset=latest.reset, campaign_id=campaign, name=name, date='2026-10-01', spend=spend,
                                   employee_uuid=self.me, team_uuid=self.team)

    def test_groups_add_up_to_the_report_row_at_ninety_percent(self):
        data = self.unknown()
        row = next(p for p in self.products(fresh=True).data['groups']['employee_uuid'] if p['employee_uuid'] == 'unknown')
        self.assertEqual(Decimal(data['report']['value']), Decimal(row['value']))
        self.assertEqual(Decimal(data['report']['gross']), Decimal('10000000'))
        self.assertTrue(data['sales']['matches'])
        self.assertEqual(sum(Decimal(g['amount']) for g in data['sales']['groups']), Decimal(row['value']))
        sheet = next(g for g in data['sales']['groups'] if g['reason_code'] == 'sheet_no_product')
        self.assertEqual(sheet['reason'], 'Doanh số từ Sheet, không có chi tiết sản phẩm')
        self.assertFalse(sheet['assignable'])
        cost = sum((Decimal(g['amount']) for g in data['costs']['groups']), Decimal(0))
        self.assertEqual(cost, Decimal(data['report']['ad_cost']))
        self.assertNotIn('customer', str(data))

    def test_unknown_campaign_names_their_product_and_reason(self):
        self.add_campaign('NV001-VIT-NEW BOOK', campaign='7')
        self.add_campaign('random camp 0711', campaign='8')
        groups = {(g['raw'], g['reason_code']): g for g in self.unknown()['costs']['groups']}
        self.assertTrue(groups[('NEW BOOK', 'unknown_product')]['assignable'])
        self.assertEqual(groups[('NEW BOOK', 'unknown_product')]['rows'][0]['label'], 'NV001-VIT-NEW BOOK')
        self.assertIn(('', 'invalid_campaign_format'), groups)
        self.assertFalse(groups[('', 'invalid_campaign_format')]['assignable'])

    def test_leader_assigns_a_raw_name_and_it_leaves_unknown(self):
        self.add_campaign('NV001-VIT-NEW BOOK')
        self.ctx['role'] = 'leader'
        data = self.unknown()
        self.assertTrue(data['can_assign'])
        product = next(p for p in data['products'] if p['name'] == 'QA')
        body = {'team': self.team, 'product': product['uuid'], 'alias': 'NEW BOOK', 'version': product['version']}
        r = self.client.post(ALIAS, body, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIn('NEW BOOK', r.data['aliases'])
        self.assertTrue(Audit.objects.filter(action='product.reference.aliases', object_uuid=self.product.pk).exists())
        self.assertNotIn('NEW BOOK', [g['raw'] for g in self.unknown()['costs']['groups']])
        # Same name again is a no-op; a stale version is refused.
        self.assertEqual(self.client.post(ALIAS, {**body, 'version': r.data['version']}, format='json').status_code, 200)
        self.assertEqual(self.client.post(ALIAS, {**body, 'alias': 'OTHER'}, format='json').status_code, 409)

    def test_assignment_is_limited_to_leader_or_ceo_and_the_team(self):
        other = ProductReference.objects.create(team_uuid=self.team, name='OTHER', name_key='other', aliases=['TAKEN'])
        body = {'team': self.team, 'product': str(self.product.pk), 'alias': 'NEW BOOK', 'version': self.product.version}
        self.assertEqual(self.client.post(ALIAS, {**body, 'alias': 'TAKEN'}, format='json').status_code, 400)
        self.assertEqual(self.client.post(ALIAS, {**body, 'product': str(uuid4())}, format='json').status_code, 403)
        self.assertEqual(self.client.post(ALIAS, {**body, 'team': str(uuid4())}, format='json').status_code, 403)
        self.assertEqual(self.client.post(ALIAS, {**body, 'alias': 'Buy 1 Book'}, format='json').status_code, 400)
        for role in ['ads', 'accountant']:
            self.ctx['role'] = role
            with self.subTest(role=role):
                self.assertEqual(self.client.post(ALIAS, body, format='json').status_code, 403)
        self.ctx['role'] = 'accountant'
        data = self.client.get(URL, self.q, HTTP_X_REPORT_FRESH='1')
        if data.status_code == 200:
            self.assertFalse(data.data['can_assign'])
            self.assertEqual(data.data['products'], [])
        other.refresh_from_db()
        self.assertEqual(other.aliases, ['TAKEN'])
