import json
import tempfile
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.exceptions import AuthenticationFailed
from .tests import context
from .models import CampaignConnection, CampaignAccount, CampaignReset, Audit


class ConfigurationTests(TestCase):
    def setUp(self):
        self.ctx=context('leader');self.team=self.ctx['teams'][0]['uuid'];self.ctx['teams']=self.ctx['teams'][:1]
        self.client=APIClient();self.folder=tempfile.TemporaryDirectory();self.addCleanup(self.folder.cleanup)
        self.path=Path(self.folder.name)/'designation.json'
        self.path.write_text(json.dumps({'enabled':True,'employee_uuid':self.ctx['employee_uuid'],'team_uuid':self.team}))
        config=override_settings(FACEBOOK_CONFIG_DESIGNATION=str(self.path));config.enable();self.addCleanup(config.disable)
        identity=patch('crm_domain.identity.fetch_context',side_effect=lambda r:self.ctx);identity.start();self.addCleanup(identity.stop)
        self.connection=CampaignConnection.objects.create(team_uuid=self.team,source_revision='a'*64)
        self.account=CampaignAccount.objects.create(connection=self.connection,account_id='act_123',currency='USD',timezone='Asia/Shanghai')
        self.url='/api/v1/crm/facebook/configuration/'
        self.envelope={'nonce':'abc','key':'YWJj','iv':'YWJj','ciphertext':'YWJj'}

    def post(self,action='challenge',**kwargs):
        return self.client.post(self.url,{'team':self.team,'action':action,**kwargs},format='json')

    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_shared_source_only_designated_leader_or_ceo(self,call):
        # ADR-0080: replacing the shared legacy token affects every Team on it.
        call.return_value={'revision':'a'*64,'nonce':'nonce','public_key':'fake'}
        self.assertTrue(self.client.get(self.url,{'team':self.team}).data['can_configure'])
        self.assertEqual(self.post().status_code,200)
        self.ctx['role']='ceo'
        self.assertEqual(self.post().status_code,200)
        for role in ['ads','accountant']:
            self.ctx['role']=role
            self.assertEqual(self.post().status_code,403)
        self.ctx['role']='leader';self.ctx['employee_uuid']=str(uuid4())
        data=self.client.get(self.url,{'team':self.team}).data
        self.assertFalse(data['can_configure'])
        self.assertTrue(data['can_create'])  # any Leader of the Team may move it to its own source
        self.assertEqual(self.post().status_code,403)
        self.assertEqual(call.call_count,3)  # two challenges + the previous-token status for the first screen read

    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_outside_scope_disabled_bad_session_and_plaintext(self,call):
        self.assertEqual(self.post(token='DO_NOT_FORWARD').status_code,400)
        self.assertEqual(self.post('rotate',envelope={**self.envelope,'token':'DO_NOT_FORWARD'}).status_code,400)
        with patch('crm_domain.identity.fetch_context',side_effect=AuthenticationFailed()):
            self.assertIn(self.post().status_code,[401,403])
        self.ctx['teams']=[]
        self.assertEqual(self.post().status_code,403)
        call.assert_not_called()

    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_rotation_invalidates_pending_keeps_published_and_idempotent_revision(self,call):
        day=timezone.now().date()
        args=dict(account=self.account,revision=1,actor_uuid=self.ctx['employee_uuid'],date_from=day,date_to=day,currency='USD',timezone='Asia/Shanghai',source_revision='a'*64)
        pending=CampaignReset.objects.create(**args,status='ready',payload={'private':'source'})
        published=CampaignReset.objects.create(**args,status='complete')
        call.return_value={'configured':True,'revision':'b'*64}
        self.assertEqual(self.post('rotate',envelope=self.envelope).status_code,200)
        pending.refresh_from_db();published.refresh_from_db();self.connection.refresh_from_db()
        self.assertEqual(pending.status,'failed');self.assertEqual(pending.payload,{})
        self.assertEqual(published.status,'complete');self.assertEqual(self.connection.revision,2)
        self.assertEqual(self.post('rotate',envelope=self.envelope).status_code,200)
        self.connection.refresh_from_db();self.assertEqual(self.connection.revision,2)
        self.assertEqual(Audit.objects.filter(action='facebook_source_revision').count(),1)
        self.assertNotIn('ciphertext',json.dumps(Audit.objects.first().after))

    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_disabled_designation_and_reader_error_fail_closed(self,call):
        from .reader_client import MetaError
        call.side_effect=MetaError('token')
        self.assertEqual(self.post('rotate',envelope=self.envelope).status_code,409)
        self.connection.refresh_from_db();self.assertEqual(self.connection.source_revision,'a'*64)
        self.path.write_text(json.dumps({'enabled':False}))
        self.assertEqual(self.post().status_code,403)
        self.path.unlink()
        self.assertEqual(self.post().status_code,403)
        self.assertEqual(call.call_count,1)

    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_screen_shows_previous_fingerprint_only_to_people_who_may_switch(self,call):
        # ADR-0088: fingerprint and time only, never the token.
        call.return_value={'configured':True,'revision':'a'*64,'source':'legacy',
                           'previous':{'configured':True,'revision':'f'*64,'saved_at':1763450000}}
        data=self.client.get(self.url,{'team':self.team}).data
        self.assertTrue(data['can_restore'])
        self.assertEqual(data['previous']['fingerprint'],'f'*8)
        self.assertTrue(data['previous']['saved_at'].startswith('2025-11-18'))
        call.return_value={'configured':True,'revision':'a'*64,'previous':{'configured':False,'revision':None,'saved_at':None}}
        self.assertFalse(self.client.get(self.url,{'team':self.team}).data['can_restore'])
        call.reset_mock()
        self.ctx['employee_uuid']=str(uuid4())  # a Leader who is not designated for the shared token
        data=self.client.get(self.url,{'team':self.team}).data
        self.assertEqual((data['previous'],data['can_restore']),(None,False))
        call.assert_not_called()

    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_restore_switches_source_cancels_open_reads_and_is_audited(self,call):
        day=timezone.now().date()
        args=dict(account=self.account,revision=1,actor_uuid=self.ctx['employee_uuid'],date_from=day,date_to=day,currency='USD',timezone='Asia/Shanghai',source_revision='a'*64)
        pending=CampaignReset.objects.create(**args,status='running')
        published=CampaignReset.objects.create(**args,status='complete')
        call.return_value={'configured':True,'revision':'b'*64,'source':'legacy','accounts':[]}
        response=self.post('restore')
        self.assertEqual(response.status_code,200,response.data)
        self.assertTrue(response.data['restored'])
        name,body=call.call_args.args
        self.assertEqual((name,body['accounts']),('restore',['act_123']))
        self.connection.refresh_from_db();pending.refresh_from_db();published.refresh_from_db()
        self.assertEqual(self.connection.source_revision,'b'*64)
        self.assertEqual((pending.status,published.status),('failed','complete'))
        audit=Audit.objects.get(action='facebook_source_restored')
        self.assertEqual((audit.before,audit.after['revision']),({'revision':'a'*64},'b'*64))

    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_restore_refused_without_right_or_when_reader_refuses(self,call):
        from .reader_client import MetaError
        for role in ['ads','accountant']:
            self.ctx['role']=role
            self.assertEqual(self.post('restore').status_code,403)
        self.ctx['role']='leader';self.ctx['employee_uuid']=str(uuid4())
        self.assertEqual(self.post('restore').status_code,403)
        call.assert_not_called()
        self.ctx['role']='ceo'
        call.side_effect=MetaError('permission')  # previous token cannot read the accounts in use
        self.assertEqual(self.post('restore').status_code,409)
        self.connection.refresh_from_db();self.assertEqual(self.connection.source_revision,'a'*64)
        self.assertFalse(Audit.objects.filter(action='facebook_source_restored').exists())

    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_team_source_restore_mirrors_its_accounts(self,call):
        self.connection.source_id='team-0123456789ab';self.connection.save()
        self.ctx['role']='leader';self.ctx['write_teams']=[{'uuid':self.team}]
        restored={'configured':True,'revision':'c'*64,'source':'team-0123456789ab',
                  'accounts':[{'id':'act_123','name':'A','currency':'USD','timezone_name':'Asia/Shanghai'},
                              {'id':'act_456','name':'B','currency':'USD','timezone_name':'Asia/Shanghai'}]}
        call.side_effect=lambda op,body:{'configured':True,'revision':'a'*64,'previous':{'configured':True,'revision':'c'*64,'saved_at':1}} if op=='status' else restored
        response=self.post('restore')
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(call.call_args.args[0],'restore')
        self.assertEqual(call.call_args.args[1]['source'],'team-0123456789ab')
        self.assertEqual(set(CampaignAccount.objects.filter(connection=self.connection,available=True).values_list('account_id',flat=True)),{'act_123','act_456'})

    @patch('crm_domain.facebook_configuration.MetaClient')
    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_first_own_token_switches_back_to_the_shared_token(self,call,client):
        # One "Đổi token" per Team: its first own token replaced the shared one, so going back means the shared token.
        self.connection.source_id='team-0123456789ab';self.connection.source_revision='c'*64;self.connection.save()
        Audit.objects.create(actor_uuid=self.ctx['employee_uuid'],action='facebook_source_created',kind='facebook',object_uuid=self.connection.pk,before={'source':'legacy'},after={'source':'team-0123456789ab'})
        retired=CampaignAccount.objects.create(connection=self.connection,account_id='act_777',currency='USD',timezone='Asia/Shanghai',available=False)
        self.ctx['write_teams']=[{'uuid':self.team}]
        def reader(operation,body):
            if operation=='status' and body.get('source'):
                return {'configured':True,'revision':'c'*64,'source':body['source'],'previous':{'configured':False,'revision':None,'saved_at':None}}
            if operation=='status':return {'configured':True,'revision':'a'*64,'source':'legacy'}
            if operation=='remove':return {'configured':False,'revision':'0'*64,'source':body['source']}
            raise AssertionError(operation)
        call.side_effect=reader
        client.return_value.pages.return_value=[{'id':'act_123'},{'id':'act_777'}]
        data=self.client.get(self.url,{'team':self.team}).data
        self.assertEqual((data['previous']['fingerprint'],data['previous']['kind'],data['can_restore']),('a'*8,'shared',True))
        response=self.post('restore')
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(response.data['source'],'shared')
        self.connection.refresh_from_db();retired.refresh_from_db()
        self.assertEqual((self.connection.source_id,self.connection.source_revision),('legacy','a'*64))
        self.assertTrue(retired.available)
        # The Team's own token stays on the server: it is now the previous token and one click brings it back.
        self.assertNotIn('remove',[c.args[0] for c in call.call_args_list])
        self.assertTrue(Audit.objects.filter(action='facebook_source_restored',after__source='legacy').exists())
        data=self.client.get(self.url,{'team':self.team}).data
        self.assertEqual((data['previous']['fingerprint'],data['previous']['kind'],data['can_restore']),('c'*8,'own',True))
        client.return_value.pages.return_value=[{'id':'act_123','name':'A','currency':'USD','timezone_name':'Asia/Shanghai'}]
        response=self.post('restore')
        self.assertEqual(response.status_code,200,response.data)
        self.assertEqual(response.data['source'],'own')
        self.connection.refresh_from_db()
        self.assertEqual((self.connection.source_id,self.connection.source_revision),('team-0123456789ab','c'*64))
        data=self.client.get(self.url,{'team':self.team}).data
        self.assertEqual((data['previous']['fingerprint'],data['previous']['kind']),('a'*8,'shared'))  # and back again

    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_only_the_two_newest_tokens_are_kept(self,call):
        # A Team back on the shared token keeps its own token K as previous. Entering a new token N applies N at once;
        # the previous is then the shared token (the one used right before) and K is removed from the server.
        self.connection.source_id='legacy';self.connection.save()
        Audit.objects.create(actor_uuid=self.ctx['employee_uuid'],action='facebook_source_restored',kind='facebook',object_uuid=self.connection.pk,before={'source':'team-aaaaaaaaaaaa'},after={'source':'legacy'})
        self.ctx['role']='ceo'
        ops=[]
        def reader(operation,body):
            ops.append((operation,body.get('source')))
            if operation=='challenge':return {'nonce':'n','revision':'0'*64,'public_key':'k'}
            if operation=='rotate':return {'configured':True,'revision':'d'*64,'source':body['source'],'accounts':[{'id':'act_123','name':'A','currency':'USD','timezone_name':'Asia/Shanghai'}]}
            if operation=='status' and body.get('source'):
                return {'configured':True,'revision':'e'*64,'source':body['source'],'previous':{'configured':False,'revision':None,'saved_at':None}}
            if operation=='status':return {'configured':True,'revision':'a'*64,'source':'legacy'}
            return {'configured':False,'revision':'0'*64}
        call.side_effect=reader
        challenge=self.post('challenge',mode='create')
        self.assertEqual(challenge.status_code,200,challenge.data)
        response=self.post('rotate',envelope=self.envelope,source=challenge.data['source'])
        self.assertEqual(response.status_code,200,response.data)
        self.connection.refresh_from_db()
        self.assertEqual(self.connection.source_id,challenge.data['source'])
        self.assertIn(('remove','team-aaaaaaaaaaaa'),ops)
        data=self.client.get(self.url,{'team':self.team}).data
        self.assertEqual((data['previous']['fingerprint'],data['previous']['kind']),('a'*8,'shared'))
        # Replacing that own token: the previous becomes the token the reader kept on this rotation.
        def reader2(operation,body):
            if operation=='challenge':return {'nonce':'n','revision':'d'*64,'public_key':'k'}
            if operation=='rotate':return {'configured':True,'revision':'f'*64,'source':body['source'],'accounts':[]}
            if operation=='status':return {'configured':True,'revision':'f'*64,'source':body.get('source','legacy'),'previous':{'configured':True,'revision':'d'*64,'saved_at':1763450000}}
            return {}
        call.side_effect=reader2
        self.assertEqual(self.post('rotate',envelope=self.envelope).status_code,200)
        data=self.client.get(self.url,{'team':self.team}).data
        self.assertEqual((data['previous']['fingerprint'],data['previous']['kind']),('d'*8,'own'))

    @patch('crm_domain.facebook_configuration.MetaClient')
    @patch('crm_domain.facebook_configuration.configuration_call')
    def test_reconcile_lost_response_and_missing_account(self,call,client):
        call.return_value={'configured':True,'revision':'b'*64}
        client.return_value.pages.return_value=[{'id':'act_123'}]
        self.assertEqual(self.post('reconcile').status_code,200)
        self.connection.refresh_from_db();self.assertEqual(self.connection.source_revision,'b'*64)
        call.return_value={'configured':True,'revision':'c'*64}
        client.return_value.pages.return_value=[]
        self.assertEqual(self.post('reconcile').status_code,409)
        self.connection.refresh_from_db();self.assertEqual(self.connection.source_revision,'b'*64)
