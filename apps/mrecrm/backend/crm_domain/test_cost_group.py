import os
from copy import deepcopy
from unittest.mock import patch
from django.test import TestCase
from django.utils import timezone
from .test_campaigns import CampaignTests
from .models import CampaignAccount, CampaignCollection, CampaignCollectionItem, CampaignReset
from .cost_group import collect_cost_group
from .campaign_collection import step
from .reader_client import MetaError


class CostGroupTests(TestCase):
    setUp = CampaignTests.setUp

    def group(self, kind='slot'):
        self.connection.source_revision='a'*64;self.connection.save()
        batch=CampaignCollection.objects.create(connection=self.connection, actor_uuid=self.me,
            revision=self.connection.revision, source_revision=self.connection.source_revision,
            date_from=self.day, date_to=self.day, selective=True, telemetry={'kind':kind})
        accounts=[self.account]
        for number in ['124','125']:
            accounts.append(CampaignAccount.objects.create(connection=self.connection, account_id='act_'+number,
                name='QA '+number, currency='USD', timezone=self.account.timezone))
        for account in accounts:
            CampaignCollectionItem.objects.create(collection=batch, account=account, date_to=self.day)
        return batch

    def response(self, operation, query):
        self.assertEqual(operation,'cost-group')
        return {'revision':'a'*64, 'from':str(self.day), 'to':str(self.day), 'complete':True,
            'accounts':{aid:{'account':{'id':aid, 'name':'QA', 'currency':'USD', 'timezone_name':self.account.timezone},
                'data':[{'account_id':aid[4:], 'campaign_id':'9', 'campaign_name':'LINHTX - QA',
                         'date_start':str(self.day), 'date_stop':str(self.day), 'spend':'12.345678', 'account_currency':'USD'}],
                'pages':1} for aid in query['accounts'].split(',')}}

    def run_step(self, batch, response=None):
        with patch.dict(os.environ, {'FACEBOOK_CPQC_GROUP_READ':'1'}), patch('crm_domain.reader_client.MetaClient.call', side_effect=response or self.response) as call:
            result=step(batch)
        batch.refresh_from_db()
        return result,call

    def test_scheduled_group_preserves_exact_money_and_original_validation(self):
        batch=self.group()
        result,call=self.run_step(batch)
        self.assertTrue(result);self.assertEqual(call.call_count,1)
        jobs=list(CampaignReset.objects.all())
        self.assertEqual(len(jobs),3)
        self.assertTrue(all(j.status=='ready' for j in jobs))
        for job in jobs:
            self.assertEqual(job.payload['spend'],{f'9:{self.day}':'12.345678'})
            self.assertEqual(job.payload['website_leads'],{})
        self.assertEqual(batch.status,'collecting')

    def test_whole_group_permission_failure_never_readies_or_publishes(self):
        batch=self.group()
        _,call=self.run_step(batch,MetaError('permission'))
        self.assertEqual(batch.status,'blocked')
        self.assertEqual(batch.error_code,'permission')
        self.assertEqual(CampaignReset.objects.filter(status='failed',payload={}).count(),3)

    def test_partial_response_rejected(self):
        batch=self.group()
        def partial(*args):
            result=self.response(*args);result['accounts'].pop(next(iter(result['accounts'])));return result
        self.run_step(batch,partial)
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(),0)

    def test_invalid_account_isolated_others_keep_complete_data(self):
        batch=self.group()
        def bad(*args):
            result=self.response(*args);result['accounts']['act_124']={'error':'invalid_data'};return result
        result,_=self.run_step(batch,bad)
        self.assertTrue(result)
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(),2)
        self.assertEqual(CampaignReset.objects.get(account__account_id='act_124').payload,{})

    def test_malformed_group_entry_fails_every_job_without_stranding_queue(self):
        batch=self.group()
        def malformed(*args):
            result=self.response(*args);result['accounts']['act_124']=None;return result
        self.run_step(batch,malformed)
        self.assertEqual(CampaignReset.objects.filter(status='failed',payload={}).count(),3)

    def test_currency_timezone_and_wrong_row_account_still_rejected(self):
        for field,value in [('currency','PHP'),('timezone_name','UTC'),('wrong_row_account','999')]:
            with self.subTest(field=field):
                CampaignCollection.objects.all().delete();CampaignReset.objects.all().delete()
                CampaignAccount.objects.exclude(pk=self.account.pk).delete()
                batch=self.group()
                def bad(*args):
                    result=self.response(*args)
                    if field=='wrong_row_account': result['accounts']['act_124']['data'][0]['account_id']=value
                    else: result['accounts']['act_124']['account'][field]=value
                    return result
                self.run_step(batch,bad)
                self.assertEqual(CampaignReset.objects.get(account__account_id='act_124').status,'failed')
                self.assertEqual(CampaignReset.objects.filter(status='ready').count(),2)

    def test_revision_change_during_group_rejects_all(self):
        batch=self.group()
        def changed(*args):
            self.connection.source_revision='b'*64;self.connection.save()
            return self.response(*args)
        self.run_step(batch,changed)
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(),0)
        self.assertEqual(batch.status,'blocked')

    def test_pause_during_read_preserves_checkpoint_but_does_not_continue(self):
        batch=self.group()
        def paused(*args):
            CampaignCollection.objects.filter(pk=batch.pk).update(status='paused')
            return self.response(*args)
        result,_=self.run_step(batch,paused)
        self.assertIsNone(result);self.assertEqual(batch.status,'paused')
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(),3)

    def test_cooldown_preserved_and_attempt_not_burned(self):
        batch=self.group()
        self.run_step(batch,MetaError('rate_limit',900))
        self.assertGreater(batch.retry_at,timezone.now())
        self.assertEqual(list(batch.items.values_list('attempts',flat=True)),[0,0,0])
        self.assertEqual(CampaignReset.objects.filter(status='ready').count(),0)

    def test_timeout_retries_accounts_individually(self):
        batch=self.group()
        self.run_step(batch,MetaError('timeout'))
        with patch.dict(os.environ,{'FACEBOOK_CPQC_GROUP_READ':'1'}),patch('crm_domain.campaign_collection.collect_campaigns') as single,patch('crm_domain.cost_group.collect_cost_group') as grouped:
            step(batch)
        single.assert_called_once();grouped.assert_not_called()

    def test_other_collection_and_disabled_flag_keep_single_path(self):
        batch=self.group(kind='manual')
        with patch.dict(os.environ,{'FACEBOOK_CPQC_GROUP_READ':'1'}),patch('crm_domain.campaign_collection.collect_campaigns') as single:
            step(batch)
        single.assert_called_once();self.assertEqual(batch.items.filter(job__isnull=False).count(),1)

    def test_different_period_or_priority_not_coalesced(self):
        batch=self.group()
        batch.items.filter(account__account_id='act_124').update(priority=9)
        from datetime import timedelta
        batch.items.filter(account__account_id='act_125').update(date_from=self.day-timedelta(days=1))
        with patch.dict(os.environ,{'FACEBOOK_CPQC_GROUP_READ':'1'}),patch('crm_domain.campaign_collection.collect_campaigns') as single:
            step(batch)
        single.assert_called_once();self.assertEqual(batch.items.filter(job__isnull=False).count(),1)
