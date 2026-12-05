from copy import deepcopy
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch
from django.test import TestCase, override_settings
from rest_framework.test import APIRequestFactory, force_authenticate
from .mkt_sales_display import project
from .views import ReportsView


def sample():
    daily = [{'key':'t/a','date':'2026-11-11','employee_uuid':'a','value':'391600','count':1,'ad_cost':'120000'},
             {'key':'t/b','date':'2026-11-11','employee_uuid':'b','value':None,'count':None,'ad_cost':None},
             {'key':'t/c','date':'2026-11-11','employee_uuid':'c','value':'0','count':0,'ad_cost':'0'}]
    return {'source':'facebook_sheet','metrics':{'value':'391600','ad_cost':'120000','count':1},
        'groups':{'employee_date':daily,'employee_uuid':deepcopy(daily),'date':[{'key':'2026-11-11','value':'391600','count':1,'ad_cost':'120000'}],
                  'team_uuid':[{'key':'t','value':'391600','count':1,'ad_cost':'120000'}]},'sales_fx':{'rate':'400'}}


class MKTSalesDisplayTests(TestCase):
    def test_all_roles_including_admin_ninety_and_source_immutable(self):
        original=sample(); before=deepcopy(original)
        for role in ('admin','ceo','accountant','leader','ads','viewer'):
            result=project(original,{'role':role,'mkt_sales_gross':role=='admin'})
            self.assertEqual(Decimal(result['metrics']['value']),Decimal('352440'))
            for rows in result['groups'].values():
                self.assertEqual(Decimal(rows[0]['value']),Decimal('352440'))
            self.assertEqual(result['metrics']['count'],1)
            self.assertEqual(result['metrics']['ad_cost'],'120000')
            self.assertEqual(result['sales_fx'],{'rate':'400'})
            self.assertIsNone(result['groups']['employee_date'][1]['value'])
            self.assertEqual(Decimal(result['groups']['employee_date'][2]['value']),0)
        self.assertEqual(original,before)

    def test_legacy_admin_claim_has_no_exception_and_projection_is_idempotent(self):
        net=project(sample(),{})
        for value in (None,False,True,'true',1):
            self.assertEqual(project(sample(),{'mkt_sales_gross':value}),net)
            self.assertEqual(project(net,{'mkt_sales_gross':value}),net)
        self.assertEqual(project(net,{}),net)
        old=sample();old['sales_display']={'policy':'mkt-viewer-v1','factor':'1'}
        with self.assertRaises(ValueError):project(old,{})

    def test_decimal_precision_and_derived_ratio(self):
        source=sample();source['metrics']['value']='12345678901234567890.123456'
        result=project(source,{})
        self.assertEqual(result['metrics']['value'],'11111111011111111101.1111104')
        normal=project(sample(),{})
        self.assertEqual(Decimal(normal['metrics']['ad_cost'])/Decimal(normal['metrics']['value']),Decimal('120000')/Decimal('352440'))

    @override_settings(CRM_REPORT_CACHE_ENABLED=False)
    def test_api_ignores_claim_in_query_and_headers(self):
        ctx={'role':'ceo','teams':[],'employees':[],'mkt_sales_gross':True}
        request=APIRequestFactory().get('/api/v1/crm/reports/?report_source=facebook_sheet&mkt_sales_gross=true',HTTP_X_MKT_SALES_GROSS='true')
        force_authenticate(request,user=SimpleNamespace(is_authenticated=True),token=ctx)
        with patch('crm_domain.cpqc.report_cpqc',return_value=sample()),patch('crm_domain.ads_participation.filter_ads_report',side_effect=lambda r,c:r):
            response=ReportsView.as_view()(request)
        self.assertEqual(response.status_code,200)
        self.assertEqual(Decimal(response.data['metrics']['value']),Decimal('352440'))

    @override_settings(CRM_REPORT_CACHE_ENABLED=False)
    def test_sheet_source_also_projected(self):
        # ADR-0075 update 04/12/2026 (user: "0.9 cho tất cả mọi nơi"): the Sheet source shows 90% too.
        request=APIRequestFactory().get('/api/v1/crm/reports/?report_source=sheet')
        force_authenticate(request,user=SimpleNamespace(is_authenticated=True),token={'role':'ceo','teams':[],'employees':[]})
        with patch('crm_domain.sheet_metrics.report_sheet',return_value=sample()),patch('crm_domain.ads_participation.filter_ads_report',side_effect=lambda r,c:r):
            response=ReportsView.as_view()(request)
        self.assertEqual(response.data,project(sample(),{'role':'ceo'}))
