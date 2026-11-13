import time
from unittest.mock import patch
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from people_domain.models import Employee, EmployeeAccountState


@override_settings(IDENTITY_MODE='native', MOCK_IDENTITY_ENABLED=False)
class NativeIdentityTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        with override_settings(IDENTITY_MODE='mock', MOCK_IDENTITY_ENABLED=True):
            call_command('seed_demo', password='Native-test-Only123!', verbosity=0)

    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.employee = Employee.objects.get(identity_user__username='staff.demo')
        EmployeeAccountState.objects.update_or_create(employee=self.employee, defaults={'must_change_password': False})

    def login(self):
        return self.client.post('/api/v1/auth/login/', {'username': 'staff.demo', 'password': 'Native-test-Only123!'}, format='json')

    def test_login_logout_and_no_debug(self):
        self.assertEqual(self.login().status_code, 200)
        r = self.client.get('/api/v1/auth/session/')
        self.assertTrue(r.data['authenticated'])
        self.assertFalse(r.data['debug_available'])
        self.assertEqual(r.data['auth_method'], 'native')
        self.assertEqual(self.client.post('/api/v1/auth/debug/switch/', {'username': 'ceo.demo'}).status_code, 404)
        self.assertEqual(self.client.post('/api/v1/auth/logout/').status_code, 204)
        self.assertFalse(self.client.get('/api/v1/auth/session/').data['authenticated'])

    def test_idle_and_absolute_expiry(self):
        for key, age in [('native_seen', 1801), ('native_started', 28801)]:
            self.assertEqual(self.login().status_code, 200)
            session = self.client.session
            session[key] = time.time()-age
            session.save()
            self.assertFalse(self.client.get('/api/v1/auth/session/').data['authenticated'])

    def test_account_and_employment_rechecked(self):
        self.login()
        Employee.objects.filter(pk=self.employee.pk).update(employment_status='terminated')
        self.assertFalse(self.client.get('/api/v1/auth/session/').data['authenticated'])
        self.assertEqual(self.login().status_code, 401)

    def test_temporary_password_blocks_business_but_can_change(self):
        self.employee.identity_user.groups.clear()
        self.employee.identity_user.user_permissions.clear()
        EmployeeAccountState.objects.filter(employee=self.employee).update(must_change_password=True)
        self.login()
        self.assertEqual(self.client.get('/api/v1/people/employees/').json()['code'], 'password_change_required')
        r = self.client.post('/api/v1/people/employees/me/change-password/', {'current_password': 'Native-test-Only123!', 'new_password': 'New-Private-Test-456!'}, format='json')
        self.assertEqual(r.status_code, 204)
        self.assertFalse(self.client.get('/api/v1/auth/session/').data['must_change_password'])

    def test_throttle_and_cache_failure_fail_closed(self):
        for _ in range(10):
            self.assertEqual(self.client.post('/api/v1/auth/login/', {'username': 'absent', 'password': 'wrong'}, format='json').status_code, 401)
        self.assertEqual(self.client.post('/api/v1/auth/login/', {'username': 'absent', 'password': 'wrong'}, format='json').status_code, 429)
        with patch('identity_domain.native.cache.add', side_effect=ConnectionError):
            self.assertEqual(self.login().status_code, 503)

    def test_login_requires_csrf(self):
        self.client = APIClient(enforce_csrf_checks=True)
        self.assertEqual(self.login().status_code, 403)

    def test_lock_then_unlock_does_not_revive_old_session(self):
        from people_domain.identity_adapter import set_account_active
        self.login()
        set_account_active(employee=self.employee, active=False)
        set_account_active(employee=self.employee, active=True)
        self.assertFalse(self.client.get('/api/v1/auth/session/').data['authenticated'])

    def test_logged_out_cookie_cannot_be_replayed(self):
        from django.conf import settings
        self.assertEqual(self.login().status_code, 200)
        old_cookie = self.client.cookies[settings.SESSION_COOKIE_NAME].value
        self.assertEqual(self.client.post('/api/v1/auth/logout/').status_code, 204)
        replay = APIClient()
        replay.cookies[settings.SESSION_COOKIE_NAME] = old_cookie
        self.assertFalse(replay.get('/api/v1/auth/session/').data['authenticated'])

    def test_authenticated_session_still_requires_csrf_for_profile_write(self):
        from django.conf import settings
        self.assertEqual(self.login().status_code, 200)
        browser = APIClient(enforce_csrf_checks=True)
        browser.cookies[settings.SESSION_COOKIE_NAME] = self.client.cookies[settings.SESSION_COOKIE_NAME].value
        before = self.employee.display_name
        response = browser.patch('/api/v1/people/employees/me/',
            {'display_name': 'QA forged request', 'expected_version': self.employee.version}, format='json')
        self.assertEqual(response.status_code, 403)
        self.employee.refresh_from_db()
        self.assertEqual(self.employee.display_name, before)

    def test_native_staff_cannot_switch_role_using_headers(self):
        self.assertEqual(self.login().status_code, 200)
        response = self.client.get('/api/v1/integrations/crm/context/',
            HTTP_X_ROLE='ceo', HTTP_X_EMPLOYEE_UUID='ceo.demo')
        self.assertEqual(response.status_code, 403)
