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
        self.assertEqual(Decimal(rows[0]['profit']), Decimal('2200'))  # ADR-0075 (04/12/2026): 90% of 3000 sales - 500 CPQC
        self.assertEqual(len(rows[0]['teams']), 2)
        for contribution in rows[0]['teams']:
            report = report_sheet({'from':'2026-10-01','to':'2026-10-31','team':contribution['team_uuid']}, self.ctx)
            self.assertEqual(Decimal(contribution['sales']), Decimal(report['metrics']['value']) * Decimal('0.9'))
            self.assertEqual(contribution['ad_cost'], report['metrics']['ad_cost'])
        self.assertFalse(rows[0]['complete'])

    def test_missing_zero_ties_and_ratio_ranking(self):
        refs=[]; daily=[]
        # Profits on the 90% sales (ADR-0075): 100*0.9-20 = 80*0.9-2 = 70, a tie.
        for i, (sales,cost) in enumerate([('100','20'),('80','2'),('0','0'),('100',None),(None,None)]):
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


class NinetyPercentTests(TestCase):
    """User 04/12/2026: "0.9 cho tất cả mọi nơi … kể cả bảng xếp hạng, kể cả top doanh số" (ADR-0075)."""

    def test_ranking_sales_profit_and_ratio_use_ninety_percent(self):
        ctx = context()
        team = ctx['teams'][0]['uuid']
        uid = str(uuid4())
        ctx['employees'] = [{'uuid': uid, 'code': 'NV9', 'name': 'P', 'job_title': 'Nhân sự chạy Ads', 'team_uuid': team}]
        daily = [{'employee_uuid': uid, 'team_uuid': team, 'key': uid, 'date': '2026-10-01', 'value': '1000', 'ad_cost': '180', 'count': 1}]
        with patch('crm_domain.rewards_leaderboard.report_sheet', return_value={'groups': {'employee_date': daily}}):
            row = ranking({'month': '2026-10'}, ctx)['results'][0]
        self.assertEqual(Decimal(row['sales']), Decimal('900'))
        self.assertEqual(Decimal(row['teams'][0]['sales']), Decimal('900'))
        self.assertEqual(Decimal(row['profit']), Decimal('720'))
        self.assertEqual(Decimal(row['ratio']), Decimal('20.00'))
        self.assertEqual(daily[0]['value'], '1000')  # the shared report rows are never changed


class FeedTopSellersTests(TestCase):
    """User 04/12/2026 (ADR-0135): Bảng tin shows the company Ads revenue ranking as three names and Teams."""

    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        self.ctx = {**context(), 'role': 'rewards_reader', 'purpose': 'rewards_leaderboard'}
        self.team, self.other = [t['uuid'] for t in self.ctx['teams']]
        names = {t['uuid']: t['name'] for t in self.ctx['teams']}
        self.team_name, self.other_name = names[self.team], names[self.other]
        self.refs, self.daily = [], []
        for i, (team, sales) in enumerate([(self.team, '300'), (self.other, '900'), (self.team, '0'), (self.other, '500'), (self.team, '400'), (self.team, None)]):
            uid = str(uuid4())
            self.refs.append({'uuid': uid, 'code': f'NV{i}', 'name': f'Person {i}', 'job_title': 'Nhân sự chạy Ads', 'team_uuid': team})
            self.daily.append({'employee_uuid': uid, 'team_uuid': team, 'key': uid, 'date': '2026-10-01', 'value': sales, 'ad_cost': '10', 'count': 1})
        # Person 4 also sold a little for the other Team; the bigger Team is the one shown.
        self.daily.append({'employee_uuid': self.refs[4]['uuid'], 'team_uuid': self.other, 'key': 'x', 'date': '2026-10-02', 'value': '50', 'ad_cost': None, 'count': 1})
        self.ctx['employees'] = self.refs

    def report(self, params, ctx):
        return {'groups': {'employee_date': [row for row in self.daily if row['team_uuid'] == params['team']]}}

    def get(self, client, query):
        with patch('crm_domain.identity.fetch_context', return_value=self.ctx):
            return client.get('/api/v1/crm/rewards-leaderboard/?' + query)

    def test_top_three_by_revenue_names_and_team_only(self):
        with patch('crm_domain.rewards_leaderboard.report_cpqc', side_effect=self.report):
            response = self.get(APIClient(), 'month=2026-10&report_source=facebook_sheet&top=3')
        self.assertEqual(response.status_code, 200, response.data)
        rows = response.data['results']
        self.assertEqual([r['display_name'] for r in rows], ['Person 1', 'Person 3', 'Person 4'])
        self.assertEqual([r['rank'] for r in rows], [1, 2, 3])
        self.assertEqual([r['team_name'] for r in rows], [self.other_name, self.other_name, self.team_name])
        for row in rows:
            self.assertEqual(set(row), {'employee_uuid', 'employee_code', 'display_name', 'team_name', 'rank'})
        self.assertNotIn('sales', json.dumps(response.data))

    def test_zero_and_missing_sales_never_rank(self):
        with patch('crm_domain.rewards_leaderboard.report_cpqc', side_effect=self.report):
            rows = self.get(APIClient(), 'month=2026-10&report_source=facebook_sheet&top=5').data['results']
        self.assertEqual([r['display_name'] for r in rows], ['Person 1', 'Person 3', 'Person 4', 'Person 0'])

    def test_company_result_is_shared_for_ten_minutes(self):
        client = APIClient()
        with patch('crm_domain.rewards_leaderboard.report_cpqc', side_effect=self.report) as reader:
            self.get(client, 'month=2026-10&report_source=facebook_sheet&top=3')
            calls = reader.call_count
            self.get(client, 'month=2026-10&report_source=facebook_sheet&top=3')
            self.assertEqual(reader.call_count, calls)
            # The full Đổi thưởng table and its "Làm mới" button still read fresh numbers.
            self.get(client, 'month=2026-10&report_source=facebook_sheet')
            self.assertGreater(reader.call_count, calls)

    def test_rejects_bad_top_and_needs_the_rewards_context(self):
        client = APIClient()
        with patch('crm_domain.rewards_leaderboard.report_cpqc', side_effect=self.report):
            for bad in ('0', '6', 'abc'):
                self.assertEqual(self.get(client, f'month=2026-10&top={bad}').status_code, 400)
        with patch('crm_domain.identity.fetch_context', side_effect=IdentityUnavailable()):
            self.assertIn(client.get('/api/v1/crm/rewards-leaderboard/?month=2026-10&top=3').status_code, (401, 403, 503))
