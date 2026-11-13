import time
from datetime import timedelta
from unittest.mock import patch
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from people_domain.models import Employee, Team, TeamLeadership
from .models import IdentityLink, IdentitySession, AccountOperation
from .provider import encrypt, decrypt, InvalidIdentity, IdentityUnavailable, decode
from .views import safe_next
from .accounts import operate


@override_settings(IDENTITY_MODE='oidc', MOCK_IDENTITY_ENABLED=False, OIDC_CLIENT_SECRET='test-only', OIDC_ADMIN_CLIENT_SECRET='test-only')
class IdentityTests(TestCase):
    def setUp(self):
        self.user=get_user_model().objects.create_user('identity.test',password=None)
        self.employee=Employee.objects.create(identity_user=self.user,employee_code='IDENTITY-1',employment_status='official')
        self.link=IdentityLink.objects.create(user=self.user,issuer='http://127.0.0.1:8083/realms/mrerp-pilot',subject='subject-1')
        Group.objects.get_or_create(name='People Staff')
        self.client=APIClient()

    def authenticate(self):
        self.client.force_login(self.user)
        record=IdentitySession.objects.create(user=self.user,sid='sid-1',tokens=encrypt({'access_token':'private-access','refresh_token':'private-refresh','id_token':'private-id','expires_at':time.time()+300}))
        session=self.client.session
        session['identity_session']=str(record.pk)
        session.save()
        return record

    def test_anonymous_session_declares_oidc_without_personas(self):
        response=self.client.get('/api/v1/auth/session/')
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.data['auth_method'],'oidc')
        self.assertNotIn('debug_personas',response.data)
        self.assertFalse(response.data['debug_available'])

    def test_mock_login_is_not_available(self):
        self.assertEqual(self.client.post('/api/v1/auth/login/',{'username':'ceo.demo','password':'x'}).status_code,404)

    def test_safe_redirects(self):
        for value in ['https://evil.example','//evil.example','/\\evil.example','/\nevil','http://[invalid']:
            self.assertEqual(safe_next(value),'/')
        self.assertEqual(safe_next('/crm/orders?search=a'),'/crm/orders?search=a')

    def test_start_uses_pkce_and_unique_state(self):
        response=self.client.get('/api/v1/auth/oidc/start/?next=/crm/orders')
        self.assertEqual(response.status_code,302)
        self.assertIn('code_challenge_method=S256',response.url)
        self.assertNotIn('client_secret',response.url)
        self.assertEqual(len(self.client.session['oidc_pending']),1)

    @patch('identity_domain.views.token_request')
    def test_bad_callback_does_not_exchange_code(self, token):
        response=self.client.get('/api/v1/auth/oidc/callback/?state=wrong&code=bad')
        self.assertIn('login_error=invalid',response.url)
        token.assert_not_called()

    @patch('identity_domain.views.decode')
    @patch('identity_domain.views.token_request')
    def test_callback_maps_only_explicit_subject_and_consumes_state(self, token, claims):
        self.client.get('/api/v1/auth/oidc/start/?next=/crm/orders')
        state,attempt=next(iter(self.client.session['oidc_pending'].items()))
        token.return_value={'access_token':'private','refresh_token':'refresh','id_token':'id','expires_in':300}
        claims.return_value={'sub':'subject-1','nonce':attempt['nonce'],'sid':'kc-sid'}
        response=self.client.get('/api/v1/auth/oidc/callback/',{'state':state,'code':'one-time'})
        self.assertTrue(response.url.endswith('/crm/orders'))
        self.assertEqual(IdentitySession.objects.count(),1)
        self.assertNotIn('private',str(response))
        self.client.get('/api/v1/auth/oidc/callback/',{'state':state,'code':'one-time'})
        self.assertEqual(token.call_count,1)

    @patch('identity_domain.views.decode')
    @patch('identity_domain.views.token_request')
    def test_unknown_subject_is_not_auto_created(self, token, claims):
        self.client.get('/api/v1/auth/oidc/start/')
        state,attempt=next(iter(self.client.session['oidc_pending'].items()))
        token.return_value={'id_token':'id'}
        claims.return_value={'sub':'unknown','nonce':attempt['nonce'],'preferred_username':'identity.test'}
        response=self.client.get('/api/v1/auth/oidc/callback/',{'state':state,'code':'x'})
        self.assertIn('login_error=invalid',response.url)
        self.assertEqual(get_user_model().objects.count(),1)

    @patch('identity_domain.sessions.introspect')
    def test_authenticated_context_and_debug_denial(self, introspection):
        self.authenticate()
        introspection.return_value={'sub':self.link.subject,'iss':self.link.issuer,'active':True}
        response=self.client.get('/api/v1/auth/session/')
        self.assertEqual(response.status_code,200)
        self.assertNotIn('private',str(response.data))
        self.assertEqual(self.client.post('/api/v1/auth/debug/switch/',{'username':'ceo.demo'}).status_code,404)

    @patch('identity_domain.sessions.introspect',side_effect=IdentityUnavailable())
    def test_idp_outage_fails_closed_but_public_careers_works(self, unused):
        self.authenticate()
        self.assertEqual(self.client.get('/api/v1/auth/session/').status_code,503)
        self.assertEqual(self.client.get('/api/v1/public/recruitment/openings/').status_code,200)

    @patch('identity_domain.sessions.introspect')
    def test_idle_and_max_session_age(self, introspection):
        record=self.authenticate()
        IdentitySession.objects.filter(pk=record.pk).update(last_seen=timezone.now()-timedelta(minutes=31))
        self.assertEqual(self.client.get('/api/v1/auth/session/').status_code,401)
        IdentitySession.objects.filter(pk=record.pk).update(last_seen=timezone.now(),created_at=timezone.now()-timedelta(hours=9))
        self.assertEqual(self.client.get('/api/v1/auth/session/').status_code,401)
        introspection.assert_not_called()

    @patch('identity_domain.sessions.introspect')
    def test_terminated_employee_denied(self, introspection):
        self.authenticate()
        self.employee.employment_status='terminated'; self.employee.save()
        self.assertEqual(self.client.get('/api/v1/auth/session/').status_code,403)
        introspection.assert_not_called()

    @patch('identity_domain.sessions.token_request')
    @patch('identity_domain.sessions.introspect')
    def test_refresh_tokens_remain_server_side(self, introspection, refresh):
        record=self.authenticate()
        record.tokens=encrypt({'access_token':'old','refresh_token':'old-refresh','expires_at':0}); record.save()
        refresh.return_value={'access_token':'new-private','refresh_token':'new-refresh','expires_in':300}
        introspection.return_value={'sub':self.link.subject,'iss':self.link.issuer,'active':True}
        response=self.client.get('/api/v1/auth/session/')
        self.assertEqual(response.status_code,200)
        self.assertNotIn('new-private',str(response.data))
        record.refresh_from_db(); self.assertEqual(decrypt(record.tokens)['access_token'],'new-private')

    @patch('identity_domain.views.decode')
    def test_backchannel_logout_and_replay(self, claims):
        record=self.authenticate()
        claims.return_value={'sub':self.link.subject,'sid':record.sid,'jti':'logout-1','iat':time.time(),'events':{'http://schemas.openid.net/event/backchannel-logout':{}}}
        for _ in range(2): self.assertEqual(self.client.post('/api/v1/auth/oidc/backchannel-logout/',{'logout_token':'signed'}).status_code,204)
        record.refresh_from_db(); self.assertTrue(record.revoked); self.assertEqual(record.tokens,'')

    @patch('identity_domain.provider.call')
    def test_jwt_signature_issuer_audience_expiry(self, call):
        key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        jwk=jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key(),as_dict=True)
        jwk['kid']='test-key'; call.return_value={'keys':[jwk]}
        base={'iss':self.link.issuer,'aud':'mrerp-web','iat':int(time.time()),'exp':int(time.time())+60,'sub':self.link.subject}
        encoded=lambda payload:jwt.encode(payload,key,algorithm='RS256',headers={'kid':'test-key'})
        self.assertEqual(decode(encoded(base))['sub'],self.link.subject)
        for changed in [{'iss':'https://evil.example'},{'aud':'other'},{'exp':int(time.time())-30}]:
            with self.assertRaises(InvalidIdentity): decode(encoded({**base,**changed}))
        with self.assertRaises(InvalidIdentity): decode(jwt.encode(base,'wrong-key',algorithm='HS256',headers={'kid':'test-key'}))

    @patch('identity_domain.accounts.admin',side_effect=IdentityUnavailable())
    def test_lock_failure_preserves_local_denial(self, unused):
        record=self.authenticate()
        with self.assertRaises(IdentityUnavailable): operate(actor=None,employee=self.employee,action='lock')
        self.user.refresh_from_db(); self.link.refresh_from_db(); record.refresh_from_db()
        self.assertFalse(self.user.is_active); self.assertTrue(record.revoked)
        self.assertEqual(self.link.sync_state,'retry_required')
        self.assertEqual(AccountOperation.objects.latest('created_at').status,'retry_required')

    @patch('identity_domain.accounts.admin',side_effect=IdentityUnavailable())
    def test_unlock_failure_does_not_enable_account(self, unused):
        self.user.is_active=False; self.user.save()
        with self.assertRaises(IdentityUnavailable): operate(actor=None,employee=self.employee,action='unlock')
        self.user.refresh_from_db(); self.assertFalse(self.user.is_active)

    @patch('identity_domain.accounts.admin')
    def test_provision_conflicting_username_not_linked(self, admin):
        target=Employee.objects.create(employee_code='NEW',employment_status='probation')
        admin.return_value=[{'id':'someone-else','attributes':{}}]
        with self.assertRaises(IdentityUnavailable): operate(actor=None,employee=target,action='provision',username='new.person')
        target.refresh_from_db()
        self.assertFalse(target.identity_user.is_active)
        self.assertTrue(target.identity_user.identitylink.subject.startswith('pending:'))

    @patch('identity_domain.accounts.admin')
    def test_provision_retry_reuses_matching_subject(self, admin):
        target=Employee.objects.create(employee_code='NEW',employment_status='probation')
        admin.side_effect=IdentityUnavailable()
        with self.assertRaises(IdentityUnavailable): operate(actor=None,employee=target,action='provision',username='new.person')
        admin.side_effect=lambda path,*a,**k:[{'id':'new-subject','attributes':{'mrerp_employee_uuid':[str(target.pk)]}}] if path.startswith('/users?') else {}
        result,password=operate(actor=None,employee=target,action='provision',username='new.person')
        self.assertTrue(result.identity_user.is_active)
        self.assertFalse(result.identity_user.has_usable_password())
        self.assertEqual(get_user_model().objects.filter(username='new.person').count(),1)
        self.assertTrue(password)
        self.assertNotIn(password,str(list(AccountOperation.objects.values())))

    def test_old_password_endpoint_cannot_accept_oidc_password(self):
        from people_domain.identity_adapter import change_password, IdentityAdapterUnavailable
        with self.assertRaises(IdentityAdapterUnavailable): change_password(employee=self.employee,current_password='a',new_password='b')

    @patch('identity_domain.accounts.admin')
    def test_stale_retry_cannot_overwrite_newer_unlock(self, admin):
        from rest_framework.exceptions import ValidationError
        old=AccountOperation.objects.create(employee=self.employee, action='lock', status='retry_required',sequence=1)
        newer=AccountOperation.objects.create(employee=self.employee, action='unlock', status='succeeded',sequence=2)
        AccountOperation.objects.filter(pk=newer.pk).update(created_at=old.created_at)
        with self.assertRaises(ValidationError):
            operate(actor=None,employee=self.employee,action='lock',expected_operation=old.pk)
        admin.assert_not_called()
        self.user.refresh_from_db(); self.assertTrue(self.user.is_active)

    def test_missing_identity_session_is_401_not_server_error(self):
        self.client.force_login(self.user)
        self.assertEqual(self.client.get('/api/v1/auth/session/').status_code,401)

    @patch('identity_domain.accounts.admin')
    def test_operation_key_replay_does_not_repeat_remote_write(self, admin):
        import uuid
        key=uuid.uuid4()
        operate(actor=None,employee=self.employee,action='lock',operation_id=key)
        count=admin.call_count
        _,password=operate(actor=None,employee=self.employee,action='lock',operation_id=key)
        self.assertEqual(admin.call_count,count)
        self.assertEqual(AccountOperation.objects.filter(pk=key).count(),1)
        self.assertIsNone(password)

    def test_callback_query_redacted_from_server_log(self):
        import logging
        from .log_filter import IdentityLogFilter
        record=logging.LogRecord('django.server',20,'',0,'GET /api/v1/auth/oidc/callback/?code=private-code&state=private-state HTTP/1.1',(),None)
        self.assertTrue(IdentityLogFilter().filter(record))
        self.assertNotIn('private-code',record.getMessage())
        self.assertNotIn('private-state',record.getMessage())

    @patch('identity_domain.sessions.introspect')
    def test_self_password_redirect_uses_authenticated_session(self, introspection):
        self.authenticate()
        introspection.return_value={'sub':self.link.subject,'iss':self.link.issuer,'active':True}
        result=self.client.get('/api/v1/auth/oidc/password/')
        self.assertEqual(result.status_code,302)
        self.assertIn('kc_action=UPDATE_PASSWORD',result.url)
        introspection.side_effect=IdentityUnavailable()
        self.assertEqual(self.client.get('/api/v1/auth/oidc/password/').status_code,503)

    @patch('identity_domain.views.decode')
    def test_sid_only_backchannel_logout(self, claims):
        record=self.authenticate()
        claims.return_value={'sid':record.sid,'jti':'sid-only','iat':time.time(),'events':{'http://schemas.openid.net/event/backchannel-logout':{}}}
        self.assertEqual(self.client.post('/api/v1/auth/oidc/backchannel-logout/',{'logout_token':'signed'}).status_code,204)
        record.refresh_from_db(); self.assertTrue(record.revoked)

    @patch('identity_domain.sessions.introspect')
    def test_write_requires_csrf(self, introspection):
        self.client=APIClient(enforce_csrf_checks=True)
        self.authenticate(); introspection.return_value={'sub':self.link.subject,'iss':self.link.issuer,'active':True}
        self.assertEqual(self.client.post('/api/v1/auth/logout/').status_code,403)
