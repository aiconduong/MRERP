from decimal import Decimal
from uuid import uuid4
from unittest.mock import patch
from django.test import TestCase
from rest_framework.exceptions import PermissionDenied, AuthenticationFailed
from .test_cpqc import CpqcTests
from .models import CampaignDay, CampaignAccount, CampaignCoverage, CpqcPolicy


class CostDetailsTests(TestCase):
    setUp = CpqcTests.setUp
    snapshot = CpqcTests.snapshot
    sheet = CpqcTests.sheet
    preview = CpqcTests.preview
    commit = CpqcTests.commit
    publish = CpqcTests.publish
    report = CpqcTests.report

    def ledger(self, **changes):
        return self.client.get('/api/v1/crm/campaigns/cost-details/', {'team':self.team,'from':'2026-10-01','to':'2026-10-01',**changes})

    def test_grouping_totals_provenance_and_current_coverage(self):
        self.publish()
        # Obsolete snapshot must never be added to the replacement.
        job = self.snapshot('2.123456')
        CampaignDay.objects.create(reset=job,campaign_id='2',name='NV001 - TEST - QA',date='2026-10-01',spend='1.5',employee_uuid=self.me,team_uuid=self.team)
        with patch('crm_domain.reader_client.MetaClient.verify_read_only', side_effect=AssertionError('No Meta on read')):
            response=self.ledger();self.assertEqual(response.status_code,200,response.data)
        data=response.data
        self.assertEqual(data['count'],1)
        self.assertEqual(Decimal(data['totals']['spend']['USD']),Decimal('3.623456'))
        self.assertEqual(Decimal(data['totals']['cpqc']),Decimal(self.report(to='2026-10-01').data['metrics']['ad_cost']))
        detail=self.ledger(row=data['results'][0]['key'],signature=data['source_signature'])
        self.assertEqual(detail.data['count'],2)
        self.assertEqual({r['snapshot'] for r in detail.data['results']},{str(job.pk)})
        self.snapshot('3')
        self.assertEqual(self.ledger(row=data['results'][0]['key'],signature=data['source_signature']).status_code,409)

    def test_missing_rate_keeps_money_and_unknown_product(self):
        CampaignDay.objects.update(name='unstructured name')
        data=self.ledger().data
        self.assertEqual(data['results'][0]['product'],'Chưa xác định sản phẩm')
        self.assertEqual(Decimal(data['totals']['spend']['USD']),Decimal('82.32'))
        self.assertEqual(Decimal(data['totals']['cpqc']), 0)  # ADR-0108 default: only VIT campaigns count
        self.assertIsNone(data['results'][0]['rate'])
        self.assertFalse(data['coverage']['complete'])

    def test_zero_inventory_is_omitted_without_changing_confirmed_zero(self):
        self.snapshot('0')
        self.publish()
        data = self.ledger().data
        self.assertEqual(data['count'], 0)
        self.assertEqual(Decimal(data['totals']['cpqc']), Decimal('0'))
        self.assertTrue(data['coverage']['complete'])
        partial = self.ledger(to='2026-10-02').data
        self.assertEqual(Decimal(partial['totals']['cpqc']), Decimal('0'))
        self.assertFalse(partial['coverage']['complete'])

    def test_selected_policy_exclusion_preserves_zero_without_inventing_rate(self):
        job = CampaignCoverage.objects.first().reset
        CampaignDay.objects.create(reset=job, campaign_id='2', name='NV001 - VIT - ZERO',
            date='2026-10-01', spend=0, employee_uuid=self.me, team_uuid=self.team)
        self.publish(rules={**self.data['rules'], 'mode':'selected', 'campaigns':['act_123/2']})
        data = self.ledger().data
        self.assertEqual(Decimal(data['totals']['cpqc']), Decimal(self.report(to='2026-10-01').data['metrics']['ad_cost']))
        self.assertIsNone(data['results'][0]['rate'])

    def test_pagination_filter_and_currency_totals(self):
        self.publish()
        job=CampaignCoverage.objects.first().reset
        CampaignDay.objects.bulk_create([CampaignDay(reset=job,campaign_id=str(i+2),name=f'NV001 - VIT - ITEM {i}',date='2026-10-01',spend='1',employee_uuid=self.me,team_uuid=self.team) for i in range(51)])
        first=self.ledger().data;second=self.ledger(page=2).data
        self.assertEqual(first['count'],52)
        self.assertEqual(len(second['results']),2)
        self.assertEqual(first['totals'],second['totals'])
        filtered=self.ledger(product='ITEM 0').data
        self.assertEqual(filtered['count'],1)
        self.assertEqual(Decimal(filtered['totals']['cpqc']),Decimal('26250'))
        second_account=CampaignAccount.objects.create(connection=self.connection,account_id='act_456',name='VND',currency='VND',timezone='Asia/Shanghai')
        self.snapshot('1000',account=second_account)
        data=self.ledger().data
        self.assertEqual(Decimal(data['totals']['spend']['VND']),Decimal('1000'))
        self.assertEqual(data['totals']['cpqc'],first['totals']['cpqc'])
        self.assertFalse(data['coverage']['complete'])

    def test_ads_own_scope_options_counts_and_drilldown(self):
        other=str(uuid4())
        self.ctx['employees'].append({'uuid':other,'name':'Other','code':'OTHER','team_uuid':self.team})
        job=CampaignCoverage.objects.first().reset
        CampaignDay.objects.create(reset=job,campaign_id='secret',name='OTHER - VIT - SECRET',date='2026-10-01',spend=100,employee_uuid=other,team_uuid=self.team)
        CampaignDay.objects.create(reset=job,campaign_id='unknown',name='Unknown secret',date='2026-10-01',spend=50)
        self.publish()
        all_rows=self.ledger().data
        foreign_key=next(r['key'] for r in all_rows['results'] if r['employee_uuid']==other)
        self.ctx['role']='ads'
        data=self.ledger().data
        self.assertEqual(data['count'],1)
        self.assertNotIn('SECRET',data['products'])
        self.assertEqual(Decimal(data['totals']['spend']['USD']),Decimal('82.32'))
        self.assertEqual(self.ledger(employee=other).status_code,403)
        self.assertEqual(self.ledger(row=foreign_key,signature=data['source_signature']).status_code,404)
        self.assertEqual(self.ledger(unassigned='1').status_code,403)
        self.assertEqual(self.ledger(account=str(uuid4())).status_code,403)
        self.assertEqual(self.ledger(team=str(uuid4())).status_code,403)
        self.ctx['role']='leader'
        self.assertEqual(self.ledger().data['count'],2)
        self.assertEqual(self.ledger(unassigned='1').status_code,403)
        self.ctx['role']='ceo'
        unknown=self.ledger(unassigned='1').data
        self.assertEqual(unknown['count'],1)
        self.assertIsNone(unknown['totals']['cpqc'])
        self.ctx['role']='accountant'
        self.assertEqual(self.ledger().status_code,403)

    def test_default_period_partial_selected_and_denial(self):
        self.publish()
        data=self.client.get('/api/v1/crm/campaigns/cost-details/',{'team':self.team}).data
        self.assertEqual((data['from'],data['to']),('2026-10-01','2026-10-01'))
        partial=self.ledger(to='2026-10-02').data
        self.assertEqual(partial['totals'],data['totals'])
        self.assertEqual(partial['coverage']['complete_accounts'],0)
        self.assertFalse(partial['coverage']['complete'])
        self.assertEqual(self.ledger(to='2026-11-01').status_code,400)
        for failure in [PermissionDenied('grant revoked'), AuthenticationFailed('employment inactive')]:
            with patch('crm_domain.identity.fetch_context',side_effect=failure):
                self.assertIn(self.ledger().status_code,(401,403))
