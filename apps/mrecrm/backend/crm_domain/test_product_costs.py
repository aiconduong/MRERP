from decimal import Decimal
from uuid import uuid4
from unittest.mock import patch
from rest_framework.exceptions import PermissionDenied
from .test_cpqc import CpqcTests
from .models import CampaignDay, CampaignCoverage, CampaignAccount
from .cpqc import campaign_product


class ProductCostTests(CpqcTests):
    def test_products_sum_same_source_and_do_not_change_sheet(self):
        job = CampaignCoverage.objects.first().reset
        CampaignDay.objects.filter(reset=job).update(name='NV001-VIT-ALPHA-[AD1] - Test 3')
        CampaignDay.objects.create(reset=job,campaign_id='2',name='NV001-TEST-ALPHA-[AD2]',date='2026-10-01',spend='1.234567',employee_uuid=self.me,team_uuid=self.team)
        CampaignDay.objects.create(reset=job,campaign_id='3',name='ambiguous',date='2026-10-01',spend='3',employee_uuid=self.me,team_uuid=self.team)
        self.publish()
        normal = self.report().data
        response = self.report(view='product_day').data
        products = response.pop('product_costs')
        self.assertEqual(response, normal)
        self.assertEqual(sum(Decimal(r['ad_cost']) for r in products['rows']), Decimal(normal['metrics']['ad_cost']))
        self.assertEqual({r['name'] for r in products['rows']}, {'ALPHA', 'Chưa xác định sản phẩm'})
        self.assertIsNone(products['days'][1]['ad_cost'])
        self.assertFalse(products['complete'])
        self.assertEqual(products['ad_cost'], products['days'][0]['ad_cost'])
        before = self.client.get('/api/v1/crm/reports/',{'report_source':'sheet','team':self.team,'from':'2026-10-01','to':'2026-10-31'}).data
        after = self.client.get('/api/v1/crm/reports/',{'report_source':'sheet','view':'product_day','team':self.team,'from':'2026-10-01','to':'2026-10-31'}).data
        self.assertEqual(before, after)
        self.assertEqual(Decimal(after['metrics']['ad_cost']), 999)

    def test_product_names_are_not_fuzzy_merged(self):
        self.assertEqual(campaign_product(' NV001 - TEST - alpha   beta -[AD1] - V2'), 'ALPHA BETA')
        self.assertNotEqual(campaign_product('NV001-VIT-ROLL'), campaign_product('NV001-VIT-ROLLS'))
        self.assertEqual(campaign_product('NV001-VIT-ALPHA-other-suffix'), 'Chưa xác định sản phẩm')
        self.assertEqual(campaign_product('ALPHA'), 'Chưa xác định sản phẩm')

    def test_product_scope_precedes_labels_totals_and_count(self):
        other = str(uuid4())
        self.ctx['performance_employees'] = self.ctx['employees'] + [{'uuid':other,'team_uuid':self.team,'code':'OTHER','name':'Other'}]
        job = CampaignCoverage.objects.first().reset
        CampaignDay.objects.create(reset=job,campaign_id='2',name='OTHER-VIT-PRIVATE PRODUCT',date='2026-10-01',spend='100',employee_uuid=other,team_uuid=self.team)
        self.publish()
        self.assertIn('PRIVATE PRODUCT', str(self.report(view='product_day').data['product_costs']))
        selected = self.report(view='product_day', employee=self.me).data['product_costs']
        self.assertNotIn('PRIVATE PRODUCT', str(selected))
        self.ctx['role'] = 'ads'
        self.assertEqual(self.report(view='product_day').data['product_costs'], selected)
        self.assertEqual(self.report(view='product_day',employee=other).status_code,403)
        self.ctx['role'] = 'leader'; self.ctx['teams'] = []
        self.assertEqual(self.report(view='product_day').status_code,403)
        with patch('crm_domain.identity.fetch_context',side_effect=PermissionDenied('revoked')):
            self.assertEqual(self.report(view='product_day').status_code,403)

    def test_product_partial_zero_and_multiple_accounts(self):
        second = CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='VND',currency='VND',timezone='Asia/Shanghai')
        self.snapshot('0')
        rules = {**self.data['rules'],'accounts':self.data['rules']['accounts']+[{'account_id':'act_456','currency':'VND','rate':'1'}]}
        self.publish(rules=rules)
        partial = self.report(view='product_day',to='2026-10-01').data['product_costs']
        self.assertIsNone(partial['ad_cost'])
        # Zero-spend inventory has no product trace (existing nonzero-only report).
        self.assertEqual(partial['rows'], [])
        self.snapshot('0', account=second)
        complete = self.report(view='product_day',to='2026-10-01').data['product_costs']
        self.assertTrue(complete['complete'])
        self.assertEqual(Decimal(complete['ad_cost']), 0)
        self.snapshot('2.123456', account=second)
        result = self.report(view='product_day',to='2026-10-01').data['product_costs']
        self.assertEqual(Decimal(result['ad_cost']), Decimal('2.123456'))
        self.assertEqual(sum(Decimal(r['ad_cost']) for r in result['rows']), Decimal(result['ad_cost']))

    def test_detail_rows_keep_person_date_currency_and_rate(self):
        second=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='Other USD',currency='USD',timezone='Asia/Shanghai')
        self.snapshot('10',account=second)
        rules={**self.data['rules'],'accounts':self.data['rules']['accounts']+[{'account_id':'act_456','currency':'USD','rate':'27500'}]}
        self.publish(rules=rules)
        products=self.report(view='product_day').data['product_costs']
        details=products['details']
        self.assertEqual(len(details),2)
        self.assertEqual({r['rate'] for r in details},{'26250','27500'})
        self.assertEqual({r['date'] for r in details},{'2026-10-01'})
        self.assertEqual({r['employee_uuid'] for r in details},{self.me})
        self.assertEqual({r['employee_code'] for r in details},{'NV001'})
        self.assertTrue(all(r['note'] == 'AGENCY' for r in details))
        self.assertEqual(sum(Decimal(r['ad_cost']) for r in details),Decimal(products['ad_cost']))
        self.assertNotIn('account_id',str(details))
        self.assertNotIn('campaign_id',str(details))

    def test_accounts_with_same_rate_remain_separate_without_changing_totals(self):
        other = CampaignAccount.objects.create(connection=self.connection, account_id='act_456', name='MREDU102', currency='USD', timezone='Asia/Shanghai')
        self.account.name = 'MREDU101'; self.account.save(update_fields=['name'])
        self.snapshot('5.123456', account=other)
        rules = {**self.data['rules'], 'accounts': self.data['rules']['accounts'] + [{'account_id':'act_456','currency':'USD','rate':'26250'}]}
        self.publish(rules=rules)
        normal = self.report().data
        result = self.report(view='product_day').data
        product = result.pop('product_costs')
        self.assertEqual(result, normal)
        self.assertEqual(len(product['details']), 2)
        self.assertEqual({r['account_name'] for r in product['details']}, {'MREDU101','MREDU102'})
        self.assertEqual(len({r['source_row'] for r in product['details']}), 2)
        for row in product['details']:
            self.assertEqual(Decimal(row['ads_spend']) * Decimal(row['rate']), Decimal(row['ad_cost']))
        self.assertEqual(sum(Decimal(r['ad_cost']) for r in product['details']), Decimal(product['ad_cost']))

    def test_context_report_labels_do_not_change_employee_identity_or_scope(self):
        from .models import CampaignRecognition
        CampaignRecognition.objects.create(account_id=self.account.account_id, campaign_id='label-test', history=[{'employee_uuid': self.me, 'team_uuid': self.team, 'employee_code': 'LINHTX'}])
        self.ctx['employees'][0]['code'] = 'MRE001'
        response = self.client.get('/api/v1/crm/context/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['employees'], self.ctx['employees'])
        labels = response.data['report_employees']
        self.assertEqual({p['uuid'] for p in labels}, {p['uuid'] for p in self.ctx.get('performance_employees', self.ctx['employees'])})
        self.assertEqual(next(p for p in labels if p['uuid'] == self.me)['code'], 'LINHTX')

    def test_saved_history_projects_spend_account_without_changing_amounts(self):
        from .sheet_history import cost_projection
        from datetime import date
        details = [{'product':'QA', 'ad_cost':'26250', 'rate':'26250', 'spend':'1', 'account_name':'MREDU101', 'note':'old', 'source_row':2}]
        daily = [{'date':'2026-10-01', 'employee_uuid':self.me, 'employee_code':'NV001', 'name':'QA', 'ad_cost':'26250', 'cost_complete':True, 'version':'1', 'history_costs':details}]
        result = cost_projection({'details':[]}, daily, {'2026-10-01'}, self.team, [date(2026,10,1)])
        row = result['details'][0]
        self.assertEqual(row['ads_spend'], '1')
        self.assertEqual(row['account_name'], 'MREDU101')
        self.assertEqual(row['note'], 'AGENCY')
        self.assertEqual(result['ad_cost'], '26250')
        self.assertEqual(details[0]['note'], 'old')
