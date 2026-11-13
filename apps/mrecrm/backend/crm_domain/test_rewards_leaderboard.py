from copy import deepcopy
from decimal import Decimal
from unittest.mock import patch, MagicMock
from uuid import uuid4
import json
from django.test import TestCase
from rest_framework.test import APIClient
from .tests import context
from .sheet_metrics import preview_sheet, commit_sheet, report_sheet
from .rewards_leaderboard import ranking
from .identity import fetch_context, IdentityUnavailable


class RewardsRankingTests(TestCase):
    def setUp(self):
        self.ctx = context()
        self.person = self.ctx['employee_uuid']
        self.team, self.other = [t['uuid'] for t in self.ctx['teams']]

    def publish(self, team, sales, cost, person=None):
        ctx = deepcopy(self.ctx)
        ctx['employees'] = [dict(ctx['employees'][0], team_uuid=team, uuid=person or self.person)]
        data = {'kind':'sheet_metrics', 'team_uuid':team, 'from':'2026-10-01', 'to':'2026-10-01',
                'orders_tsv':f'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t{sales}',
                'costs_tsv':f'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t{cost}'}
        p = preview_sheet(data, ctx)
        commit_sheet(p['uuid'], {'version':p['version'], 'complete':True}, ctx)

    def test_company_merge_matches_crm_each_team_and_historical_team(self):
        self.publish(self.team, '1000', '200')
        self.publish(self.other, '2000', '300')
        self.ctx['employees'][0]['team_uuid'] = self.other
        self.ctx['role'] = 'rewards_reader'
        rows = ranking({'month':'2026-10'}, self.ctx)['results']
        self.assertEqual(len(rows), 1)
        self.assertEqual(Decimal(rows[0]['profit']), Decimal('2500'))
        self.assertEqual(len(rows[0]['teams']), 2)
        for contribution in rows[0]['teams']:
            report = report_sheet({'from':'2026-10-01','to':'2026-10-31','team':contribution['team_uuid']}, self.ctx)
            self.assertEqual(contribution['sales'], report['metrics']['value'])
            self.assertEqual(contribution['ad_cost'], report['metrics']['ad_cost'])
        self.assertFalse(rows[0]['complete'])

    def test_missing_zero_ties_and_ratio_ranking(self):
        refs=[]; daily=[]
        for i, (sales,cost) in enumerate([('100','20'),('90','10'),('0','0'),('100',None),(None,None)]):
            uid=str(uuid4());refs.append({'uuid':uid,'code':f'NV{i}','name':f'Person {i}','job_title':'Nhân sự chạy Ads','team_uuid':self.team})
            daily.append({'employee_uuid':uid,'team_uuid':self.team,'key':uid,'date':'2026-10-01','value':sales,'ad_cost':cost,'count':1})
        self.ctx['employees']=refs
        with patch('crm_domain.rewards_leaderboard.report_sheet', return_value={'groups':{'employee_date':daily}}):
            rows=ranking({'month':'2026-10','sort':'profit'},self.ctx)['results']
            self.assertEqual([r['rank'] for r in rows],[1,1,2,None])
            self.assertEqual(rows[-1]['profit'],None)
            self.assertIsNone(rows[2]['ratio'])
            ratios=ranking({'month':'2026-10','sort':'ratio'},self.ctx)['results']
            self.assertEqual([r['employee_code'] for r in ratios],['NV1','NV0','NV2','NV3'])

    def test_revenue_default_ignores_cost_and_preserves_zero_missing_ties(self):
        refs, daily = [], []
        for i, (sales, cost) in enumerate([('100', '99'), ('90', '1'), ('100', None), ('0', '10'), (None, '10')]):
            uid = str(uuid4())
            refs.append({'uuid': uid, 'code': f'NV{i}', 'name': f'Person {i}', 'job_title': 'Nhân sự chạy Ads', 'team_uuid': self.team})
            daily.append({'employee_uuid': uid, 'team_uuid': self.team, 'key': uid, 'date': '2026-10-01', 'value': sales, 'ad_cost': cost, 'count': 1})
        self.ctx['employees'] = refs
        with patch('crm_domain.rewards_leaderboard.report_sheet', return_value={'groups': {'employee_date': daily}}):
            result = ranking({'month': '2026-10'}, self.ctx)
        self.assertEqual(result['sort'], 'revenue')
        self.assertEqual([r['employee_code'] for r in result['results']], ['NV0', 'NV2', 'NV1', 'NV3', 'NV4'])
        self.assertEqual([r['rank'] for r in result['results']], [1, 1, 2, 3, None])

    def test_direct_source_calls_each_team_once_and_does_not_mix_sheet_cost(self):
        self.publish(self.team,'1000','200')
        def direct(params,ctx):
            result=report_sheet(params,ctx)
            for row in result['groups']['employee_date']:
                if row['value'] is not None: row['ad_cost']='50'
            return result
        with patch('crm_domain.rewards_leaderboard.report_cpqc',side_effect=direct) as reader:
            row=ranking({'month':'2026-10','report_source':'facebook_sheet'},self.ctx)['results'][0]
            self.assertEqual(reader.call_count,2)
            self.assertEqual(Decimal(row['ad_cost']),Decimal(50))

    def test_projection_redacts_raw_fields_and_rejects_mutation(self):
        self.publish(self.team,'1000','200')
        client=APIClient()
        ctx={**self.ctx,'role':'rewards_reader','purpose':'rewards_leaderboard'}
        with patch('crm_domain.identity.fetch_context',return_value=ctx):
            response=client.get('/api/v1/crm/rewards-leaderboard/?month=2026-10')
            self.assertEqual(response.status_code,200,response.data)
            self.assertEqual(set(response.data['results'][0]),{'employee_uuid','employee_code','display_name','teams','sales','ad_cost','profit','ratio','complete','rank'})
            self.assertEqual(client.post('/api/v1/crm/rewards-leaderboard/').status_code,405)
            self.assertEqual(client.get('/api/v1/crm/rewards-leaderboard/?month=2026-99').status_code,400)
            self.assertEqual(client.get('/api/v1/crm/rewards-leaderboard/?report_source=raw').status_code,400)

    def test_context_is_fixed_purpose_and_not_accepted_by_regular_bridge(self):
        request=MagicMock(headers={'Cookie':'sessionid=test'})
        ctx={**self.ctx,'role':'rewards_reader','purpose':'rewards_leaderboard'}
        with patch('crm_domain.identity.build_opener') as opener:
            opener.return_value.open.return_value.__enter__.return_value.read.return_value=json.dumps(ctx).encode()
            fetch_context(request,rewards=True)
            self.assertTrue(opener.return_value.open.call_args.args[0].full_url.endswith('/rewards-context/'))
            with self.assertRaises(IdentityUnavailable): fetch_context(request)
            ctx.pop('purpose')
            opener.return_value.open.return_value.__enter__.return_value.read.return_value=json.dumps(ctx).encode()
            with self.assertRaises(IdentityUnavailable): fetch_context(request,rewards=True)
