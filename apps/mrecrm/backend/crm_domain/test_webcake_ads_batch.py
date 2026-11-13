from types import SimpleNamespace
from unittest.mock import patch
from datetime import timedelta
from django.test import TestCase
from django.utils import timezone
from .models import WebcakeAdsIdentity
from .reader_client import MetaError
from .webcake_order_attribution import prefetch_ads,lookup,cached_priority


class AdsBatchTests(TestCase):
    def row(self,ad='12',campaign=None):
        return SimpleNamespace(payload={'location':'https://example.test/?ad_id='+ad+('&campaign_id='+campaign if campaign else '')})
    def identity(self,ad='12'):
        return {'ad_id':ad,'campaign_id':'34','account_id':'act_9','campaign_name':'AAA-VIT-Book'}

    @patch('crm_domain.webcake_order_attribution.MetaClient')
    def test_repeated_id_one_request_then_cached_lookup_checks_campaign(self,client):
        client.return_value.call.return_value={'data':[self.identity()],'errors':[]}
        prefetch_ads([self.row() for _ in range(30)])
        prefetch_ads([self.row()])
        client.return_value.call.assert_called_once_with('ads-identities',{'ads':'12'})
        self.assertEqual(lookup({'ad':'12','campaign':'34'}),self.identity())
        with self.assertRaises(MetaError):lookup({'ad':'12','campaign':'99'})

    @patch('crm_domain.webcake_order_attribution.MetaClient')
    def test_bounds_and_complete_response_required(self,client):
        client.return_value.call.return_value={'data':[self.identity(str(i)) for i in range(20)],'errors':[]}
        prefetch_ads([self.row(str(i)) for i in range(50)])
        self.assertEqual(WebcakeAdsIdentity.objects.count(),20)
        self.assertEqual(len(client.return_value.call.call_args.args[1]['ads'].split(',')),20)
        WebcakeAdsIdentity.objects.all().delete()
        client.return_value.call.return_value={'data':[self.identity()],'errors':[]}
        prefetch_ads([self.row(),self.row('13')])
        self.assertFalse(WebcakeAdsIdentity.objects.exists())

    @patch('crm_domain.webcake_order_attribution.MetaClient')
    def test_failure_is_cached_not_radio_fallback_or_request_storm(self,client):
        client.return_value.call.side_effect=MetaError('rate_limit',60)
        prefetch_ads([self.row(),self.row('13')]);prefetch_ads([self.row(),self.row('13')])
        self.assertEqual(client.return_value.call.call_count,1)
        with self.assertRaises(MetaError):lookup({'ad':'12'})
        self.assertEqual(WebcakeAdsIdentity.objects.get(pk='ad:12').evidence,{'error':'rate_limit'})

    @patch('crm_domain.webcake_order_attribution.MetaClient')
    def test_partial_permission_error_stays_separate(self,client):
        client.return_value.call.return_value={'data':[self.identity()],'errors':[{'ad_id':'13','code':'permission'}]}
        prefetch_ads([self.row(),self.row('13')])
        self.assertEqual(lookup({'ad':'12'}),self.identity())
        with self.assertRaises(MetaError):lookup({'ad':'13'})
        cache={x.key:x.evidence for x in WebcakeAdsIdentity.objects.all()}
        self.assertEqual(cached_priority(self.row(),cache),0)
        self.assertEqual(cached_priority(self.row('13'),cache),1)
        self.assertEqual(cached_priority(self.row('14'),cache),2)

    @patch('crm_domain.webcake_order_attribution.MetaClient')
    def test_partial_budget_keeps_verified_identity(self,client):
        client.return_value.call.return_value={'data':[self.identity()],'errors':[{'ad_id':'13','code':'rate_limit'}]}
        prefetch_ads([self.row(),self.row('13')])
        self.assertEqual(lookup({'ad':'12'}),self.identity())
        with self.assertRaises(MetaError):lookup({'ad':'13'})
        self.assertEqual(client.return_value.call.call_count,1)
