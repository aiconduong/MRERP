"""Regression tests for report integrity; synthetic data only."""
from decimal import Decimal
from unittest.mock import patch
from django.test import TestCase
from crm_domain.test_cpqc import CpqcTests
from crm_domain.models import CampaignDay
from crm_domain.rewards_leaderboard import ranking

class ReportIntegrityTests(TestCase):
    setUp = CpqcTests.setUp
    snapshot = CpqcTests.snapshot
    sheet = CpqcTests.sheet
    preview = CpqcTests.preview
    commit = CpqcTests.commit
    publish = CpqcTests.publish
    report = CpqcTests.report

    def test_unassigned_money_is_retained_without_exposing_campaigns(self):
        self.publish()
        # Unknown ownership = held for review (26/11/2026: a never-owned row named with a current ERP code is that person's).
        CampaignDay.objects.update(employee_uuid=None, team_uuid=None, basis='review_required')
        source_before = list(CampaignDay.objects.values())
        result = self.report(to='2026-10-01').data
        self.assertEqual(CampaignDay.objects.get().spend, Decimal('82.32'))
        self.assertEqual(Decimal(result['metrics']['ad_cost']), Decimal('2160900'))
        # Unknown ownership is not an Ads employee. ADR-0128 (user 03/12/2026): the money is in the Team's one
        # "Chưa nhận diện" row (no person uuid), never on a person's row.
        for group in ('employee_uuid', 'employee_date'):
            self.assertEqual({r['employee_uuid'] for r in result['groups'][group]}, {self.me, None})
            self.assertTrue(all(r['ad_cost'] is None for r in result['groups'][group] if r['employee_uuid']))
        unrecognised = next(r for r in result['groups']['employee_uuid'] if r['employee_uuid'] is None)
        self.assertEqual((unrecognised['name'], Decimal(unrecognised['ad_cost'])), ('Chưa nhận diện', Decimal('2160900')))
        result['groups']['employee_uuid'].remove(unrecognised)
        # ADR-0075: every viewer, CEO included, sees 90% of source sales in Tổng hợp MKT.
        self.assertEqual(Decimal(result['groups']['employee_uuid'][0]['value']), Decimal('9000000'))
        self.assertEqual(result['groups']['employee_uuid'][0]['count'], 1)
        self.assertEqual(Decimal(result['unassigned_ad_cost']), Decimal('2160900'))
        self.assertEqual(sum(Decimal(r['ad_cost'] or 0) for r in result['groups']['date']), Decimal('2160900'))
        self.assertNotIn('NV001 - VIT - QA',str(result))
        self.assertEqual(list(CampaignDay.objects.values()), source_before)

    def test_unavailable_account_preserves_published_historical_cost(self):
        self.publish()
        self.assertEqual(Decimal(self.report(to='2026-10-01').data['metrics']['ad_cost']), Decimal('2160900'))
        self.account.available = False
        self.account.save(update_fields=['available'])
        self.assertEqual(Decimal(self.report(to='2026-10-01').data['metrics']['ad_cost']), Decimal('2160900'))
        self.assertEqual(CampaignDay.objects.get().spend, Decimal('82.32'))

    def test_ranking_rejects_nonoverlapping_sales_cost_days(self):
        person=self.me; team=self.team
        daily=[{'key':person,'employee_uuid':person,'team_uuid':team,'date':'2026-10-01','value':'100','ad_cost':None,'count':1,'cost_complete':False},
               {'key':person,'employee_uuid':person,'team_uuid':team,'date':'2026-10-02','value':None,'ad_cost':'20','count':None,'cost_complete':False}]
        with patch('crm_domain.rewards_leaderboard.report_sheet', return_value={'groups':{'employee_date':daily}}):
            row=ranking({'month':'2026-10','sort':'profit'},self.ctx)['results'][0]
        self.assertFalse(row['complete'])
        self.assertIsNone(row['rank'])
        self.assertIsNone(row['ratio'])
        self.assertIsNone(row['profit'])

    def test_zero_sales_has_no_ratio_rank(self):
        daily=[{'key':self.me,'employee_uuid':self.me,'team_uuid':self.team,'date':'2026-10-01','value':'0','ad_cost':'20','count':0,'cost_complete':True}]
        with patch('crm_domain.rewards_leaderboard.report_sheet', return_value={'groups':{'employee_date':daily}}):
            row=ranking({'month':'2026-10','sort':'ratio'},self.ctx)['results'][0]
        self.assertIsNone(row['ratio'])
        self.assertIsNone(row['rank'])

    def test_sheet_publication_changes_report_and_poll_version(self):
        from types import SimpleNamespace
        from crm_domain.report_freshness import ReportFreshnessView
        from crm_domain.sheet_metrics import preview_sheet,commit_sheet
        self.publish()
        request=SimpleNamespace(auth=self.ctx,query_params={'team':self.team,'from':'2026-10-01','to':'2026-10-31'})
        before=ReportFreshnessView().get(request).data['version']
        previous=self.report().data['metrics']['value']
        payload={'kind':'sheet_metrics','team_uuid':self.team,'from':'2026-10-01','to':'2026-10-01',
                 'orders_tsv':'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t20.000.000',
                 'costs_tsv':'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t999'}
        p=preview_sheet(payload,self.ctx)
        commit_sheet(p['uuid'],{'version':p['version'],'complete':True,'reason':'Synthetic audit replacement'},self.ctx)
        self.assertNotEqual(previous,self.report().data['metrics']['value'])
        self.assertNotEqual(before,ReportFreshnessView().get(request).data['version'])

    def test_unassigned_is_hidden_for_ads_and_employee_filters(self):
        from crm_domain.models import CampaignCoverage
        job=CampaignCoverage.objects.first().reset
        CampaignDay.objects.create(reset=job,campaign_id='unknown',date='2026-10-01',spend='100',name='PRIVATE_UNKNOWN',basis='unassigned')
        self.publish()
        filtered=self.report(employee=self.me).data
        self.assertNotIn('unassigned_ad_cost',filtered)
        self.assertEqual(Decimal(filtered['metrics']['ad_cost']),Decimal('2160900'))
        self.ctx['role']='ads'
        own=self.report().data
        self.assertNotIn('unassigned_ad_cost',own)
        self.assertNotIn('PRIVATE_UNKNOWN',str(own))
        self.assertFalse(any(p.get('employee_uuid') is None for p in own['groups']['employee_uuid']))

    def test_historical_person_keeps_team_cost_without_current_roster(self):
        from crm_domain.models import SheetDay
        self.publish()
        SheetDay.objects.all().delete()
        original_people = self.ctx['employees']
        source_before = list(CampaignDay.objects.values())
        self.ctx['employees']=[]
        self.ctx['performance_employees']=[]
        result=self.report(to='2026-10-01').data
        self.assertEqual(Decimal(result['metrics']['ad_cost']),Decimal('2160900'))
        # Current position determines row visibility even for historical months.
        # Missing current ERP position must not erase historical Team costs.
        self.assertEqual(result['groups']['employee_uuid'], [])
        self.assertEqual(result['groups']['employee_date'], [])
        self.assertEqual(sum(Decimal(r['ad_cost'] or 0) for r in result['groups']['date']), Decimal('2160900'))
        self.ctx['employees'] = original_people
        self.ctx['performance_employees'] = original_people
        restored = self.report(to='2026-10-01').data
        self.assertEqual(restored['metrics'], result['metrics'])
        self.assertEqual(restored['groups']['employee_uuid'][0]['employee_uuid'], self.me)
        self.assertEqual(Decimal(restored['groups']['employee_uuid'][0]['ad_cost']), Decimal('2160900'))
        self.assertEqual(list(CampaignDay.objects.values()), source_before)

    def test_archived_account_trace_and_other_team_denial(self):
        self.publish()
        self.account.available=False
        self.account.save(update_fields=['available'])
        trace=self.client.get('/api/v1/crm/cpqc/trace/',{'team':self.team,'employee':self.me,'date':'2026-10-01','account':str(self.account.pk)})
        self.assertEqual(trace.status_code,200)
        self.assertEqual(Decimal(trace.data['calculation']['ad_cost']),Decimal('2160900'))
        self.ctx['role']='leader'
        self.ctx['teams']=[t for t in self.ctx['teams'] if t['uuid']==self.team]
        self.assertEqual(self.report(team='00000000-0000-0000-0000-000000000001').status_code,403)
