from copy import deepcopy
from unittest.mock import patch
from django.test import SimpleTestCase
from .ads_participation import filter_ads_report, filter_ads_ranking

class AdsParticipationTests(SimpleTestCase):
    @patch.dict('os.environ', {'ADS_EXCLUDED_EMPLOYEE_UUIDS': 'ads', 'ADS_RANKING_EXCLUDED_EMPLOYEE_UUIDS': 'ads', 'CRM_REPORT_HIDDEN_EMPLOYEE_UUIDS': 'ads'})
    def test_confirmed_ads_position_overrides_legacy_hidden_list(self):
        ctx = {'employees': [{'uuid': 'ads', 'job_title': 'Nhân sự chạy Ads', 'rank': 'staff'}]}
        rows = [{'employee_uuid': 'ads', 'ad_cost': '50'}]
        report = {'metrics': {'ad_cost': '50'}, 'groups': {'employee_uuid': rows, 'employee_date': rows}}
        self.assertEqual(filter_ads_report(report, ctx)['groups']['employee_uuid'], rows)
        ranking = {'results': [{'employee_uuid': 'ads', 'rank': 1}]}
        self.assertEqual(filter_ads_ranking(ranking, ctx), ranking)

    def test_position_filters_all_months_without_losing_team_money(self):
        ctx = {'employees': [
            {'uuid': 'ads', 'job_title': 'Nhân sự chạy Ads', 'rank': 'staff'},
            {'uuid': 'test', 'job_title': 'Nhân sự Test', 'rank': 'staff'},
            {'uuid': 'leader', 'job_title': 'Nhân sự chạy Ads', 'rank': 'leader'},
            {'uuid': 'unknown', 'job_title': '', 'rank': 'staff'}]}
        for month in ['2026-10', '2026-11', '2026-12']:
            rows = [{'employee_uuid': key, 'date': month+'-01', 'ad_cost': '10'} for key in ['ads', 'test', 'leader', 'unknown']]
            data = {'metrics': {'ad_cost': '40'}, 'groups': {'employee_uuid': rows, 'employee_date': rows, 'date': [{'ad_cost': '40'}]}}
            result = filter_ads_report(data, ctx)
            self.assertEqual([r['employee_uuid'] for r in result['groups']['employee_uuid']], ['ads'])
            self.assertEqual(result['metrics'], data['metrics'])
            self.assertEqual(result['groups']['date'], data['groups']['date'])
            self.assertEqual(len(data['groups']['employee_uuid']), 4)

    def test_missing_position_does_not_infer_ads_from_permission(self):
        result = filter_ads_ranking({'results': [{'employee_uuid': 'x', 'rank': 1}]},
            {'role': 'ads', 'employees': [{'uuid': 'x'}]})
        self.assertEqual(result['results'], [])

    @patch.dict('os.environ', {'ADS_EXCLUDED_EMPLOYEE_UUIDS':'leader'})
    def test_hide_person_preserves_totals_and_reranks(self):
        rows=[{'employee_uuid':'leader','ad_cost':'30'}, {'employee_uuid':'staff','ad_cost':'70'}]
        data={'metrics':{'ad_cost':'100'},'groups':{'employee_uuid':rows,'employee_date':rows,'date':[{'ad_cost':'100'}]}}
        original=deepcopy(data)
        result=filter_ads_report(data)
        self.assertEqual(result['metrics'],original['metrics'])
        self.assertEqual(result['groups']['date'],original['groups']['date'])
        self.assertEqual([r['employee_uuid'] for r in result['groups']['employee_uuid']],['staff'])
        self.assertEqual(data,original)
        board={'results':[{'employee_uuid':'leader','rank':1},{'employee_uuid':'a','rank':2},{'employee_uuid':'b','rank':2},{'employee_uuid':'c','rank':3}]}
        self.assertEqual([r['rank'] for r in filter_ads_ranking(board)['results']],[1,1,2])

    @patch.dict('os.environ', {'ADS_EXCLUDED_EMPLOYEE_UUIDS':'', 'CRM_REPORT_HIDDEN_EMPLOYEE_UUIDS':'test-a,test-b'})
    def test_report_only_hiding_keeps_all_money_and_ranking(self):
        rows=[{'key':'team/'+uid,'employee_uuid':None if uid=='__unassigned__' else uid} for uid in ['test-a','test-b','staff','__unassigned__']]
        data={'metrics':{'ad_cost':'100'},'unassigned_ad_cost':'20','groups':{'employee_uuid':rows,'employee_date':rows,'date':[{'ad_cost':'100'}]}}
        result=filter_ads_report(data)
        self.assertEqual([r['employee_uuid'] for r in result['groups']['employee_uuid']],['staff',None])  # ADR-0128: the Team's "Chưa nhận diện" row stays
        self.assertEqual(result['metrics'],data['metrics'])
        self.assertEqual(result['unassigned_ad_cost'],'20')
        self.assertEqual(result['groups']['date'],data['groups']['date'])
        board={'results':[{'employee_uuid':'test-a','rank':1}]}
        self.assertEqual(filter_ads_ranking(board),board)


class PlatformPositionTests(SimpleTestCase):
    def test_platform_positions_count_as_ads_but_sale_and_test_do_not(self):
        from .ads_participation import ads_employee_ids
        ctx = {'employees': [{'uuid': t, 'job_title': t, 'rank': 'staff'} for t in
                             ['Ads Facebook', 'Ads Shopee', 'Ads Google', 'Ads TikTok', 'Nhân sự chạy Ads', 'Sale', 'Test', 'HCNS']]
               + [{'uuid': 'lead', 'job_title': 'Ads Google', 'rank': 'leader'}]}
        self.assertEqual(ads_employee_ids(ctx), {'Ads Facebook', 'Ads Shopee', 'Ads Google', 'Ads TikTok', 'Nhân sự chạy Ads'})
