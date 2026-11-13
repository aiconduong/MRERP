import time
from concurrent.futures import ThreadPoolExecutor
from unittest import skipUnless
from unittest.mock import patch
from django.test import TransactionTestCase, override_settings
from django.db import connection, close_old_connections
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.contrib.sessions.backends.db import SessionStore
from django.test import RequestFactory
from people_domain.models import Employee
from .models import IdentityLink, IdentitySession
from .provider import encrypt
from .sessions import validate_session


@skipUnless(connection.vendor == 'postgresql', 'Requires PostgreSQL row locks')
@override_settings(IDENTITY_MODE='oidc',MOCK_IDENTITY_ENABLED=False)
class RefreshConcurrencyTests(TransactionTestCase):
    def test_competing_provision_requests_create_one_identity(self):
        from .accounts import operate
        from rest_framework.exceptions import APIException
        employee=Employee.objects.create(employee_code='OIDC-NEW',employment_status='official')
        Group.objects.create(name='People Staff')
        remote=[]
        creates=[]
        def admin(path,data=None,method=None):
            if path.startswith('/users?'):
                time.sleep(.03)
                return list(remote)
            if path=='/users' and method=='POST':
                creates.append(data['username'])
                remote.append({'id':'provision-sub','attributes':data['attributes']})
            return {}
        def provision(_):
            close_old_connections()
            try:
                operate(actor=None,employee=Employee.objects.get(pk=employee.pk),action='provision',username='concurrent-new')
                return 'success'
            except APIException:
                return 'conflict'
            finally: close_old_connections()
        with patch('identity_domain.accounts.admin',side_effect=admin):
            with ThreadPoolExecutor(max_workers=2) as pool:
                results=list(pool.map(provision,range(2)))
        self.assertEqual(results.count('success'),1)
        self.assertEqual(creates,['concurrent-new'])
        self.assertEqual(IdentityLink.objects.filter(subject='provision-sub').count(),1)
        employee.refresh_from_db()
        self.assertTrue(employee.identity_user.is_active)

    def test_two_tabs_refresh_one_time_only(self):
        user=get_user_model().objects.create_user('concurrent-identity',password=None)
        Employee.objects.create(identity_user=user,employee_code='OIDC-CONCURRENT',employment_status='official')
        link=IdentityLink.objects.create(user=user,issuer='http://127.0.0.1:8083/realms/mrerp-pilot',subject='concurrent-sub')
        record=IdentitySession.objects.create(user=user,sid='concurrent-sid',tokens=encrypt({'access_token':'old','refresh_token':'private','expires_at':0}))
        def validate(_):
            close_old_connections()
            try:
                request=RequestFactory().get('/api/v1/auth/session/')
                request.user=get_user_model().objects.get(pk=user.pk)
                request.session=SessionStore()
                request.session['identity_session']=str(record.pk)
                validate_session(request)
            finally: close_old_connections()
        def refresh(**kwargs):
            time.sleep(.1)
            return {'access_token':'refreshed','expires_in':300}
        with patch('identity_domain.sessions.token_request',side_effect=refresh) as refresh_call, patch('identity_domain.sessions.introspect',return_value={'sub':link.subject,'iss':link.issuer}):
            with ThreadPoolExecutor(max_workers=2) as pool:
                list(pool.map(validate,range(2)))
            self.assertEqual(refresh_call.call_count,1)
