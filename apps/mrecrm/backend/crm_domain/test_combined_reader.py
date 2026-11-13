from unittest.mock import patch
from django.test import SimpleTestCase
from .reader_client import MetaClient,MetaError

class CombinedReaderTests(SimpleTestCase):
    def test_cost_only_first_and_later_pages_do_not_request_actions(self):
        client=MetaClient(expected_revision='a'*64)
        first={'account':{'id':'act_1','currency':'USD','timezone_name':'UTC','name':'QA'},'data':[{'campaign_id':'1'}],'cursor':'next'}
        with patch.object(client,'call',side_effect=[first,{'data':[],'cursor':None}]) as call:
            client.prepare_account_insights('act_1','2026-11-03','2026-11-03',cost_only=True)
            list(client.pages('act_1/insights',{'fields':'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency','level':'campaign','time_increment':1,'time_range':'{"since":"2026-11-03","until":"2026-11-03"}'}))
        self.assertEqual(call.call_count,2)
        self.assertTrue(all('metric' not in c.args[1] for c in call.call_args_list))

    def test_first_page_is_not_discarded_or_queried_twice(self):
        client=MetaClient(expected_revision='a'*64)
        first={'account':{'id':'act_1','currency':'USD','timezone_name':'UTC','name':'QA'},'data':[{'campaign_id':'1'}],'cursor':'next'}
        with patch.object(client,'call',side_effect=[first,{'data':[{'campaign_id':'2'}],'cursor':None}]) as call:
            client.prepare_account_insights('act_1','2026-11-03','2026-11-03')
            self.assertEqual(client.get('act_1',{'fields':'id,name,currency,timezone_name'})['currency'],'USD')
            rows=list(client.pages('act_1/insights',{'fields':'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency,actions','level':'campaign','time_increment':1,'time_range':'{"since":"2026-11-03","until":"2026-11-03"}'}))
            self.assertEqual(rows,[{'campaign_id':'1'},{'campaign_id':'2'}])
            self.assertEqual(call.call_count,2)
            self.assertEqual(call.call_args.args[0],'insights')
            self.assertEqual(call.call_args.args[1]['cursor'],'next')
            self.assertEqual(client.page_count,2)

    def test_prepared_page_cannot_be_used_for_another_period(self):
        client=MetaClient(expected_revision='a'*64)
        with patch.object(client,'call',return_value={'account':{},'data':[],'cursor':None}):
            client.prepare_account_insights('act_1','2026-11-03','2026-11-03')
            with self.assertRaises(MetaError):
                list(client.pages('act_1/insights',{'fields':'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency,actions','level':'campaign','time_increment':1,'time_range':'{"since":"2026-11-02","until":"2026-11-02"}'}))

from django.test import TestCase,override_settings
from .test_campaigns import CampaignTests
from .campaigns import collect_campaigns

@override_settings(FACEBOOK_COMBINED_READ=True)
class CombinedCollectionTests(TestCase):
    setUp=CampaignTests.setUp
    job=CampaignTests.job
    def source(self,currency='USD'):
        return {'account':{'id':'act_123','name':'QA','currency':currency,'timezone_name':self.account.timezone},'data':[{'account_id':'123','campaign_id':'1','campaign_name':'LINHTX_TEST_QA','date_start':str(self.day),'date_stop':str(self.day),'spend':'12.34','account_currency':'USD','website_leads':'2'}],'cursor':None}
    def test_complete_combined_source_keeps_exact_money(self):
        job=self.job(insights_only=True)
        with patch.object(MetaClient,'call',return_value=self.source()) as call:
            collect_campaigns(str(job.pk))
        job.refresh_from_db()
        self.assertEqual(job.status,'ready')
        self.assertEqual(job.payload['spend'],{f'1:{self.day}':'12.34'})
        self.assertEqual(job.payload['website_leads'],{})
        self.assertEqual(job.lead_query,{})
        self.assertEqual(call.call_count,1)
        self.assertEqual(call.call_args.args[0],'account-insights')
        self.assertNotIn('metric',call.call_args.args[1])

    def test_cost_only_accepts_source_without_conversion_fields(self):
        source=self.source()
        source['data'][0].pop('website_leads')
        job=self.job(insights_only=True)
        with patch.object(MetaClient,'call',return_value=source):
            collect_campaigns(str(job.pk))
        job.refresh_from_db()
        self.assertEqual(job.status,'ready')
        self.assertEqual(job.payload['spend'],{f'1:{self.day}':'12.34'})
        self.assertEqual(job.lead_query,{})
    def test_currency_change_rejected(self):
        job=self.job(insights_only=True)
        with patch.object(MetaClient,'call',return_value=self.source('PHP')):
            collect_campaigns(str(job.pk))
        job.refresh_from_db();self.assertEqual(job.status,'failed');self.assertEqual(job.payload,{})
    def test_final_permission_check_is_retained(self):
        job=self.job(insights_only=True)
        with patch.object(MetaClient,'call',return_value=self.source()),patch.object(MetaClient,'verify_read_only',side_effect=MetaError('permission')):
            collect_campaigns(str(job.pk))
        job.refresh_from_db();self.assertEqual(job.status,'failed');self.assertEqual(job.payload,{})
