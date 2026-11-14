import unittest
from unittest.mock import patch
import server
from meta import MetaError


class AdsIdentityTests(unittest.TestCase):
    def setUp(self):
        server.ADS_EXPANSION['unsupported_until']=0.0
        self.addCleanup(server.ADS_EXPANSION.__setitem__,'unsupported_until',0.0)

    def test_metadata_code100_is_not_retried_as_network_failure(self):
        from io import BytesIO
        from urllib.error import HTTPError
        import meta
        client=meta.MetaClient(token='fake');client._read_verified=True
        with patch('meta.PACER'),patch('meta.build_opener') as opener,patch('meta.time.sleep') as sleep:
            opener.return_value.open.side_effect=HTTPError('fixed',500,'',{},BytesIO(b'{"error":{"code":100}}'))
            with self.assertRaises(MetaError) as error:client.get('12',{'fields':'id,account_id,campaign_id,campaign{id,account_id,name}'})
            self.assertEqual(error.exception.code,'invalid_data')
            self.assertEqual(opener.return_value.open.call_count,1)
            sleep.assert_not_called()

    def test_batch_boundary(self):
        invalid=['','ads=','ads=1,1','ads=a','ads=1&ads=2','ads=1&fields=name','ads=1&url=https://evil','ads='+','.join(map(str,range(21)))]
        for query in invalid:
            with self.subTest(query=query),self.assertRaises((MetaError,ValueError)):
                server.operation('/v1/legacy/ads-identities?'+query)

    def test_batch_reads_fixed_fields_and_redacts(self):
        ad={'id':'12','account_id':'9','campaign_id':'34','secret':'hidden','campaign':{'id':'34','account_id':'9','name':'AAA-VIT-Product','extra':'hidden'}}
        with patch('server.token_value',return_value='test-secret'),patch('server.revision',return_value='a'*64),patch('server.MetaClient') as cls:
            cls.return_value.metrics={};cls.return_value.get.side_effect=[MetaError('invalid_data'),ad,ad['campaign'],{**ad,'id':'13'},MetaError('permission')]
            result=server.dispatch('/v1/legacy/ads-identities?ads=12,13,14')
            self.assertEqual(result['data'],[{'ad_id':x,'campaign_id':'34','account_id':'act_9','campaign_name':'AAA-VIT-Product'} for x in ['12','13']])
            self.assertEqual(result['errors'],[{'ad_id':'14','code':'permission'}])
            self.assertEqual([c.args for c in cls.return_value.get.call_args_list],[('12',{'fields':'id,account_id,campaign_id,campaign{id,account_id,name}'}),('12',{'fields':'id,account_id,campaign_id'}),('34',{'fields':'id,account_id,name'}),('13',{'fields':'id,account_id,campaign_id'}),('14',{'fields':'id,account_id,campaign_id'})])
            cls.return_value.verify_read_only.assert_called_once()

    def test_batch_mismatch_missing_or_extra_fails_closed(self):
        base={'id':'12','account_id':'9','campaign_id':'34','campaign':{'id':'34','account_id':'9','name':'AAA'}}
        from copy import deepcopy
        wrong=deepcopy(base);wrong['campaign']['account_id']='10'
        for raw in ({},wrong,{**base,'campaign_id':'35'},{**base,'id':'13'}):
            with patch('server.token_value',return_value='test-secret'),patch('server.revision',return_value='a'*64),patch('server.MetaClient') as cls:
                cls.return_value.get.side_effect=[raw,raw.get('campaign',{})]
                result=server.dispatch('/v1/legacy/ads-identities?ads=12')
                self.assertEqual(result['data'],[])
                self.assertEqual(result['errors'],[{'ad_id':'12','code':'invalid_data'}])

    def test_batch_keeps_verified_rows_when_budget_ends(self):
        with patch('server.token_value',return_value='test-secret'),patch('server.revision',return_value='a'*64),patch('server.MetaClient') as cls:
            cls.return_value.get.side_effect=[{'id':'12','account_id':'9','campaign_id':'34','campaign':{'id':'34','account_id':'9','name':'AAA'}},MetaError('rate_limit',60)]
            result=server.dispatch('/v1/legacy/ads-identities?ads=12,13,14')
            self.assertEqual([x['ad_id'] for x in result['data']],['12'])
            self.assertEqual(result['errors'],[{'ad_id':x,'code':'rate_limit'} for x in ['13','14']])
            self.assertEqual(cls.return_value.get.call_count,2)

    def test_expanded_identity_uses_one_read_per_ad(self):
        with patch('server.token_value',return_value='test-secret'),patch('server.revision',return_value='a'*64),patch('server.MetaClient') as cls:
            cls.return_value.get.side_effect=[{'id':x,'account_id':'9','campaign_id':'34','campaign':{'id':'34','account_id':'9','name':'AAA'}} for x in ['12','13']]
            result=server.dispatch('/v1/legacy/ads-identities?ads=12,13')
            self.assertEqual(len(result['data']),2)
            self.assertEqual(result['errors'],[])
            self.assertEqual(cls.return_value.get.call_count,2)

    def test_batch_cannot_open_arbitrary_graph_root(self):
        import meta
        client=meta.MetaClient(token='fake');client._read_verified=True
        for params in ({'ids':'12','fields':'access_token'}, {'ids':'12','fields':'id'}, {'ids':'12/anything','fields':'id,account_id,campaign_id,campaign{id,account_id,name}'}, {'ids':'12','fields':'id,account_id,campaign_id,campaign{id,account_id,name}','method':'POST'}):
            with self.assertRaises(MetaError):client.get('',params)

    def test_closed_operation(self):
        for query in ('','ad=abc','ad=1&ad=2','ad=1&fields=secret','campaign=1&url=https://x','ad=1&cursor=a'):
            with self.assertRaises(MetaError):server.operation('/v1/legacy/ads-identity?'+query)

    def test_verified_pair_returns_only_identity(self):
        with patch('server.token_value',return_value='test-secret'),patch('server.revision',return_value='a'*64),patch('server.MetaClient') as cls:
            client=cls.return_value;client.metrics={}
            client.get.side_effect=[{'id':'12','account_id':'9','campaign_id':'34'}, {'id':'34','account_id':'9','name':'AAA-VIT-Product','secret':'hidden'}]
            result=server.dispatch('/v1/legacy/ads-identity?ad=12&campaign=34')
            self.assertEqual(result['data'],{'ad_id':'12','campaign_id':'34','account_id':'act_9','campaign_name':'AAA-VIT-Product'})
            self.assertEqual(client.get.call_args_list[0].args,('12',{'fields':'id,account_id,campaign_id'}))
    def test_wrong_campaign_or_account_fails(self):
        for campaign,account in [('35','9'),('34','10')]:
            with patch('server.token_value',return_value='test-secret'),patch('server.revision',return_value='a'*64),patch('server.MetaClient') as cls:
                cls.return_value.get.side_effect=[{'id':'12','account_id':'9','campaign_id':campaign},{'id':'34','account_id':account,'name':'AAA'}]
                with self.assertRaises(MetaError):server.dispatch('/v1/legacy/ads-identity?ad=12&campaign=34')


class AdsExpansionMemoryTests(unittest.TestCase):
    """Unsupported expansion is remembered across batches; a bad Ad ID is not."""
    EXPANDED={'fields':'id,account_id,campaign_id,campaign{id,account_id,name}'}
    FLAT={'fields':'id,account_id,campaign_id'}

    def setUp(self):
        server.ADS_EXPANSION['unsupported_until']=0.0
        self.addCleanup(server.ADS_EXPANSION.__setitem__,'unsupported_until',0.0)

    def batch(self,side_effect,ads='12'):
        with patch('server.token_value',return_value='test-secret'),patch('server.revision',return_value='a'*64),patch('server.MetaClient') as cls:
            cls.return_value.metrics={};cls.return_value.get.side_effect=side_effect
            result=server.dispatch('/v1/legacy/ads-identities?ads='+ads)
            return result,[c.args for c in cls.return_value.get.call_args_list]

    def flat(self,x):return {'id':x,'account_id':'9','campaign_id':'34'}
    campaign={'id':'34','account_id':'9','name':'AAA'}

    def test_next_batch_skips_rejected_expansion(self):
        self.batch([MetaError('invalid_data'),self.flat('12'),self.campaign])
        result,calls=self.batch([self.flat('13'),self.campaign],ads='13')
        self.assertEqual(calls,[('13',self.FLAT),('34',{'fields':'id,account_id,name'})])
        self.assertEqual(len(result['data']),1)

    def test_bad_ad_id_does_not_disable_expansion(self):
        result,_=self.batch([MetaError('invalid_data'),MetaError('invalid_data')])
        self.assertEqual(result['errors'],[{'ad_id':'12','code':'invalid_data'}])
        self.assertEqual(server.ADS_EXPANSION['unsupported_until'],0.0)
        _,calls=self.batch([{**self.flat('13'),'campaign':self.campaign}],ads='13')
        self.assertEqual(calls,[('13',self.EXPANDED)])

    def test_flat_success_of_other_ad_does_not_count_as_proof(self):
        # Ad 12: expansion and flat both fail (bad ID); ad 13 then reads flat in the same batch.
        self.batch([MetaError('invalid_data'),MetaError('invalid_data'),self.flat('13'),self.campaign],ads='12,13')
        self.assertEqual(server.ADS_EXPANSION['unsupported_until'],0.0)

    def test_expansion_is_probed_again_after_retry_window(self):
        self.batch([MetaError('invalid_data'),self.flat('12'),self.campaign])
        server.ADS_EXPANSION['unsupported_until']=0.0  # window elapsed
        _,calls=self.batch([{**self.flat('13'),'campaign':self.campaign}],ads='13')
        self.assertEqual(calls,[('13',self.EXPANDED)])

    def test_rate_limit_on_expansion_is_not_learned(self):
        result,_=self.batch([MetaError('rate_limit',60)],ads='12,13')
        self.assertEqual(server.ADS_EXPANSION['unsupported_until'],0.0)
        self.assertEqual(result['errors'],[{'ad_id':x,'code':'rate_limit'} for x in ['12','13']])
