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
        self.assertEqual(call.call_count,2)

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
