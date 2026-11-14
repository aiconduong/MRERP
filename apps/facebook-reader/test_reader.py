from datetime import datetime, timezone
import json
import ssl
import threading
import unittest
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError
from http.client import HTTPSConnection
import meta
import server

TOKEN='FAKE-TOKEN-ONLY-NEVER-LIVE-123456789'
REV='a'*64

class BoundaryTests(unittest.TestCase):
    def setUp(self):
        clock=patch('meta.datetime'); frozen=clock.start(); frozen.now.return_value=datetime(2026,10,2,tzinfo=timezone.utc); self.addCleanup(clock.stop)
        self.pacer = patch('meta.PACER')
        self.pacer.start()
        self.addCleanup(self.pacer.stop)

    def test_operation_budget_allows_permission_and_data_quota_waits(self):
        clock = [100.0]
        pacer = meta.RequestPacer()
        pacer.interval = 60
        pacer.next_at = 160
        def sleep(seconds):
            clock[0] += seconds
        with patch('server.token_value', return_value=TOKEN), patch('server.revision', return_value=REV), patch('server.MetaClient') as client, patch('meta.time.monotonic', side_effect=lambda: clock[0]), patch('meta.time.sleep', side_effect=sleep):
            def wait_permission():
                pacer.wait(client.call_args.kwargs['deadline'])
            def read(*args):
                pacer.wait(client.call_args.kwargs['deadline'])
                return {'data': []}
            client.return_value.verify_read_only.side_effect = wait_permission
            client.return_value.get.side_effect = read
            self.assertEqual(server.dispatch('/v1/legacy/accounts')['data'], [])
            self.assertEqual(clock[0], 220)
            self.assertEqual(pacer.interval, 60)

    def test_registration_does_not_add_lead_or_rollup_events(self):
        row={'actions':[{'action_type':'offsite_conversion.fb_pixel_lead','value':'99'},
            {'action_type':'complete_registration','value':'7'},
            {'action_type':'offsite_conversion.fb_pixel_complete_registration','value':'7'}]}
        self.assertEqual(server.website_leads(row, 'offsite_conversion.fb_pixel_complete_registration'), '7')
        _,query,_,params=server.operation('/v1/legacy/insights?account=act_1&from=2026-10-01&to=2026-10-01&metric=website_registration')
        self.assertEqual(query['metric'],'website_registration')
        self.assertEqual(params['action_report_time'],'impression')

    def test_website_lead_only_normalized_and_attribution_fixed(self):
        row={'account_id':'1','campaign_id':'2','campaign_name':'QA','date_start':'2026-10-01','date_stop':'2026-10-01','spend':'22.08','account_currency':'USD',
             'actions':[{'action_type':'lead','value':'99'},{'action_type':'offsite_conversion.fb_pixel_lead','value':'3'},{'action_type':'onsite_conversion.lead_grouped','value':'50'}]}
        with patch('server.token_value',return_value=TOKEN),patch('server.revision',return_value=REV),patch('server.MetaClient') as client:
            client.return_value.get.side_effect=[{'timezone_name':'UTC'}, {'data':[row]}]
            result=server.dispatch('/v1/legacy/insights?account=act_1&from=2026-10-01&to=2026-10-01&metric=website_lead')
            self.assertEqual(result['data'][0]['website_leads'],'3')
            self.assertNotIn('actions',result['data'][0])
            params=client.return_value.get.call_args.args[1]
            self.assertEqual(params['action_report_time'],'impression')
            self.assertEqual(params['use_unified_attribution_setting'],'true')
            self.assertTrue(params['fields'].endswith(',actions'))
        self.assertEqual(server.website_leads({}), '0')
        self.assertEqual(server.website_leads({'actions':[{'action_type':'lead','value':'99'}]}), '0')
        for actions in [None, {}, [{'action_type':'offsite_conversion.fb_pixel_lead','value':'NaN'}],
                        [{'action_type':'offsite_conversion.fb_pixel_lead','value':'-1'}],
                        [{'action_type':'offsite_conversion.fb_pixel_lead','value':'2'}]*2]:
            with self.subTest(actions=actions),self.assertRaises(meta.MetaError): server.website_leads({'actions':actions})

    def test_invalid_operations_never_reach_meta(self):
        paths=['/v1/legacy/campaigns?account=act_1&status=PAUSED','/v1/legacy/insights?account=act_1&method=DELETE', '/v1/legacy/accounts?fields=access_token','/v1/legacy/accounts?url=https://evil.test', '/v1/legacy/accounts?batch=[]','/v1/legacy/accounts?access_token=x','/v1/legacy/accounts?cursor=a&cursor=b','https://evil.test/v1/legacy/accounts','/v1/legacy/%61ccounts','/v1/legacy/account?account=act_1/ads','/v1/other/accounts','/v1/legacy/insights?account=act_1&from=2026-01-01&to=2026-03-01']
        with patch('server.MetaClient') as client:
            for path in paths:
                with self.subTest(path=path), self.assertRaises((meta.MetaError,ValueError)): server.dispatch(path)
            client.assert_not_called()

    def test_upstream_fields_fixed_and_urls_removed(self):
        with patch('server.token_value',return_value=TOKEN),patch('server.revision',return_value=REV),patch('server.MetaClient') as client:
            client.return_value.get.return_value={'data':[{'id':'1','name':'NV - VIT','status':'ACTIVE','access_token':TOKEN}], 'paging':{'next':'https://evil.test/?access_token='+TOKEN,'cursors':{'after':'cursor1'}}}
            result=server.dispatch('/v1/legacy/campaigns?account=act_1')
            self.assertEqual(result,{'revision':REV,'timing':{},'cursor':'cursor1','data':[{'id':'1','name':'NV - VIT','status':'ACTIVE'}]})
            self.assertEqual(client.return_value.get.call_args.args,('act_1/campaigns',{'fields':'id,name,status','limit':500}))
            client.return_value.get.return_value['data'][0]['name']=TOKEN
            with self.assertRaises(meta.MetaError): server.dispatch('/v1/legacy/campaigns?account=act_1')

    def test_revision_rejects_before_request(self):
        with patch('server.token_value',return_value=TOKEN),patch('server.revision',return_value=REV),patch('server.MetaClient') as client:
            with self.assertRaises(meta.MetaError) as error: server.dispatch('/v1/legacy/status?revision='+'b'*64)
            self.assertEqual(error.exception.code,'revision');client.assert_not_called()

    def test_credential_changed_during_read_is_not_returned(self):
        with patch('server.token_value',return_value=TOKEN),patch('server.revision',side_effect=[REV,'b'*64]),patch('server.MetaClient') as client:
            client.return_value.get.return_value={'data':[]}
            with self.assertRaises(meta.MetaError) as error:server.dispatch('/v1/legacy/accounts')
            self.assertEqual(error.exception.code,'revision')

    def test_admin_token_permitted_only_for_read_operations(self):
        client=meta.MetaClient(token=TOKEN)
        with patch.object(client,'pages',return_value=[{'permission':p,'status':'granted'} for p in ['ads_read','ads_management','business_management']]):
            client.verify_read_only();self.assertTrue(client._read_verified)
        for grants in [[],[{'permission':'ads_read','status':'expired'}],[{'permission':'ads_read','status':'invalid'}]]:
            with patch.object(client,'pages',return_value=grants),self.assertRaises(meta.MetaError):client.verify_read_only()

    def test_transport_get_bearer_no_redirect_and_retry(self):
        client=meta.MetaClient(token=TOKEN);client._read_verified=True
        with patch('meta.build_opener') as opener:
            opener.return_value.open.return_value.__enter__.return_value.read.return_value=b'{"data":[]}'
            client.get('act_1/campaigns',{'fields':'id,name,status'})
            request=opener.return_value.open.call_args.args[0]
            self.assertEqual(request.method,'GET');self.assertNotIn(TOKEN,request.full_url);self.assertEqual(request.get_header('Authorization'),'Bearer '+TOKEN)
            self.assertIsNone(meta.NoRedirect().redirect_request(None,None,302,'',{},'https://evil.test'))
        with patch('meta.build_opener') as opener,patch('meta.time.sleep') as sleep:
            opener.return_value.open.side_effect=HTTPError('fixed',429,'',{'Retry-After':'3'},BytesIO(b'{}'))
            with self.assertRaises(meta.MetaError) as error:client.get('act_1',{})
            self.assertEqual(error.exception.code,'rate_limit')
            self.assertEqual(error.exception.retry_after,60)
            self.assertEqual(opener.return_value.open.call_count,1);sleep.assert_not_called()

    def test_business_usage_wait_is_respected_without_retry_burst(self):
        client=meta.MetaClient(token=TOKEN);client._read_verified=True
        with patch('meta.build_opener') as opener:
            opener.return_value.open.side_effect=HTTPError('fixed',429,'',{'Retry-After':'90','X-Business-Use-Case-Usage':'{"fake":[{"estimated_time_to_regain_access":10}]}'},BytesIO(b'{"error":{"code":4}}'))
            with self.assertRaises(meta.MetaError) as error:client.get('act_1',{})
            self.assertEqual(error.exception.retry_after,600)
            self.assertEqual(opener.return_value.open.call_count,1)

    def test_permission_and_expiry_errors_are_sanitized(self):
        for code,body in [(401,b'{"error":{"code":190}}'),(403,b'{"error":{"code":200}}')]:
            with patch('meta.build_opener') as opener:
                opener.return_value.open.side_effect=HTTPError('https://example/'+TOKEN,code,TOKEN,{},BytesIO(body))
                with self.assertRaises(meta.MetaError) as error:meta.MetaClient(token=TOKEN).verify_read_only()
                self.assertNotIn(TOKEN,str(error.exception));self.assertEqual(opener.return_value.open.call_count,1)

    def test_combined_read_keeps_scope_and_first_page_cursor(self):
        with patch('server.token_value',return_value=TOKEN),patch('server.revision',return_value=REV),patch('server.MetaClient') as factory:
            client=factory.return_value
            client.get.side_effect=[{'id':'act_1','name':'QA','currency':'USD','timezone_name':'UTC'}, {'data':[], 'paging':{'next':'opaque','cursors':{'after':'next1'}}}]
            result=server.dispatch('/v1/legacy/account-insights?account=act_1&from=2026-10-01&to=2026-10-01&metric=website_registration')
            self.assertEqual(result['account']['id'],'act_1')
            self.assertEqual(result['cursor'],'next1')
            self.assertEqual(client.verify_read_only.call_count,1)
            self.assertEqual([c.args[0] for c in client.get.call_args_list],['act_1','act_1/insights'])
            self.assertTrue(client.get.call_args_list[1].args[1]['fields'].endswith(',actions'))
        for suffix in ['&cursor=anything','&url=https://evil.test','&fields=access_token']:
            with patch('server.MetaClient') as factory,self.assertRaises(meta.MetaError):
                server.dispatch('/v1/legacy/account-insights?account=act_1&from=2026-10-01&to=2026-10-01'+suffix)
            factory.assert_not_called()

    def test_cost_only_insights_omit_conversion_fields_and_keep_money(self):
        row={'account_id':'1','campaign_id':'2','campaign_name':'QA','date_start':'2026-10-01','date_stop':'2026-10-01','spend':'0.123456','account_currency':'USD'}
        for operation in ['account-insights','insights']:
            with patch('server.token_value',return_value=TOKEN),patch('server.revision',return_value=REV),patch('server.MetaClient') as factory:
                client=factory.return_value
                client.get.side_effect=[{'id':'act_1','name':'QA','currency':'USD','timezone_name':'UTC'}, {'data':[row]}]
                result=server.dispatch('/v1/legacy/'+operation+'?account=act_1&from=2026-10-01&to=2026-10-01')
                query=client.get.call_args.args[1]
                self.assertNotIn('actions',query['fields'])
                self.assertNotIn('action_report_time',query)
                self.assertNotIn('use_unified_attribution_setting',query)
                self.assertEqual(result['data'],[row])
                self.assertNotIn('website_leads',result['data'][0])
                client.verify_read_only.assert_called_once()

class CurrentMonthTests(unittest.TestCase):
    def test_old_period_blocked_before_token_or_network(self):
        with patch('meta.datetime') as clock, patch('server.MetaClient') as client:
            clock.now.return_value=datetime(2027,1,1,0,tzinfo=timezone.utc)
            with self.assertRaises(meta.MetaError) as error:
                server.dispatch('/v1/legacy/insights?account=act_1&from=2026-12-31&to=2026-12-31')
            self.assertEqual(error.exception.code,'period_closed');client.assert_not_called()

    def test_account_still_previous_day_waits(self):
        params={'time_range':json.dumps({'since':'2026-11-01','until':'2026-11-01'})}
        with patch('meta.datetime') as clock:
            clock.now.return_value=datetime(2026,10,31,17,1,tzinfo=timezone.utc)
            with self.assertRaises(meta.MetaError):meta.check_period(params,'America/Los_Angeles')
            meta.check_period(params,'Asia/Ho_Chi_Minh')

    def test_rollover_during_pacing_never_sends(self):
        params={'time_range':json.dumps({'since':'2026-10-31','until':'2026-10-31'})}
        with patch('meta.datetime') as clock, patch('meta.PACER') as pacer, patch('meta.build_opener') as network:
            clock.now.return_value=datetime(2026,10,31,16,59,tzinfo=timezone.utc)
            client=meta.MetaClient(token=TOKEN);client._read_verified=True
            pacer.wait.side_effect=lambda *a:setattr(clock.now,'return_value',datetime(2026,10,31,17,tzinfo=timezone.utc))
            with self.assertRaises(meta.MetaError) as error:client.get('act_1/insights',params)
            self.assertEqual(error.exception.code,'period_closed');network.assert_not_called()

class PacerTests(unittest.TestCase):
    def clock(self):
        clock=[100.0]
        return clock, patch('meta.time.monotonic',side_effect=lambda:clock[0]), patch('meta.time.sleep',side_effect=lambda n:clock.__setitem__(0,clock[0]+n))

    def test_usage_and_missing_headers_preserve_interval(self):
        p=meta.RequestPacer();clock,mono,sleeper=self.clock()
        with mono,sleeper as sleep:
            p.observe({'X-App-Usage':'{"call_count":85}'})
            p.wait(1000);p.observe({});p.wait(1000)
            self.assertEqual(clock[0],160)
            self.assertEqual([c.args[0] for c in sleep.call_args_list],[30,30])
            p.observe({'X-Business-Use-Case-Usage':'{"x":[{"total_time":95,"estimated_time_to_regain_access":10}]}'})
            with self.assertRaises(meta.MetaError) as error:p.wait(200)
            self.assertEqual(error.exception.code,'rate_limit')
            self.assertGreaterEqual(error.exception.retry_after,600)

    def test_interval_change_logs_numeric_usage_only(self):
        import io,contextlib
        p=meta.RequestPacer();clock,mono,_=self.clock();out=io.StringIO()
        with mono,contextlib.redirect_stdout(out):
            p.observe({'X-App-Usage':'{"call_count":12}','X-Ad-Account-Usage':'{"acc_id_util_pct":64.27}'})
            p.observe({'X-Ad-Account-Usage':'{"acc_id_util_pct":61}'})
        lines=[json.loads(l) for l in out.getvalue().splitlines()]
        self.assertEqual(lines,[{'event':'meta_usage','interval':15,'previous':5,'app':12,'ad_account':64.3}])

    def test_network_elapsed_is_not_waited_again(self):
        p=meta.RequestPacer();clock,mono,sleeper=self.clock()
        with mono,sleeper:
            p.wait(1000);clock[0]+=4
            p.observe({'X-App-Usage':'{"call_count":1}'})
            self.assertEqual(p.wait(1000),1)
            self.assertEqual(clock[0],105)

    def test_waiter_rechecks_a_new_cooldown(self):
        p=meta.RequestPacer();clock,mono,_=self.clock();calls=[]
        def sleep(n):
            calls.append(n);clock[0]+=n
            if len(calls)==1:p.defer(120)
        with mono,patch('meta.time.sleep',side_effect=sleep):
            p.wait(1000);p.wait(1000)
            self.assertEqual(calls,[5,120])
            self.assertEqual(clock[0],225)

    def test_restart_keeps_quota_wait(self):
        import tempfile
        from pathlib import Path
        clock,mono,_=self.clock()
        with tempfile.TemporaryDirectory() as directory,mono,patch('meta.time.time',return_value=1000):
            path=Path(directory)/'pacing.json'
            p=meta.RequestPacer(path);p.defer(600)
            restored=meta.RequestPacer(path)
            self.assertEqual(restored.next_at,700)
            self.assertGreaterEqual(restored.interval,30)

    def test_error_and_invalid_headers_do_not_burst(self):
        p=meta.RequestPacer();clock,mono,sleeper=self.clock()
        with mono,sleeper:
            p.defer(120);p.observe({'X-App-Usage':'bad'});p.wait(1000);p.wait(1000)
            self.assertEqual(clock[0],250)


class HTTPBoundaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);tls.load_cert_chain('/run/tls/server.crt','/run/tls/server.key');tls.load_verify_locations('/run/tls/ca.crt');tls.verify_mode=ssl.CERT_REQUIRED
        cls.http=server.TLSHTTPServer(('127.0.0.1',0),server.Handler);cls.http.socket=tls.wrap_socket(cls.http.socket,server_side=True,do_handshake_on_connect=False)
        cls.thread=threading.Thread(target=cls.http.serve_forever,daemon=True);cls.thread.start()
    @classmethod
    def tearDownClass(cls):cls.http.shutdown();cls.http.server_close();cls.thread.join()
    def connection(self,cert=True):
        context=ssl.create_default_context(cafile='/qa-client/ca.crt');context.check_hostname=False
        if cert:context.load_cert_chain('/qa-client/client.crt','/qa-client/client.key')
        return HTTPSConnection('127.0.0.1',self.http.server_port,context=context,timeout=3)
    def test_certificate_required(self):
        c=self.connection(False)
        with self.assertRaises((ssl.SSLError,ConnectionError)):c.request('GET','/v1/legacy/status');c.getresponse()
        c.close()
    def test_server_certificate_cannot_impersonate_client(self):
        context=ssl.create_default_context(cafile='/qa-client/ca.crt');context.check_hostname=False
        context.load_cert_chain('/run/tls/server.crt','/run/tls/server.key')
        c=HTTPSConnection('127.0.0.1',self.http.server_port,context=context,timeout=3)
        with self.assertRaises((ssl.SSLError,ConnectionError)):c.request('GET','/v1/legacy/status');c.getresponse()
        c.close()
    def test_methods_and_override_never_dispatch(self):
        with patch('server.dispatch') as dispatch:
            for method in ['POST','PUT','PATCH','DELETE','TRACE','CONNECT']:
                c=self.connection();c.request(method,'/v1/legacy/campaigns?account=act_1');response=c.getresponse();self.assertEqual(response.status,405);response.read();c.close()
            c=self.connection();c.request('GET','/v1/legacy/status',headers={'X-HTTP-Method-Override':'DELETE'});response=c.getresponse();self.assertEqual(response.status,400);response.read();c.close()
            dispatch.assert_not_called()

if __name__=='__main__':unittest.main()
