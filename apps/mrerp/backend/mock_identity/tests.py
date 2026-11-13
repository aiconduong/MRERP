from django.core.management import call_command
from django.test import override_settings
from rest_framework import status
from rest_framework.test import APITestCase


class MockIdentityTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_demo", **{"password": "Test-" + "Only-1234!"}, verbosity=0)
        from django.contrib.auth import get_user_model
        for original, current in [('leader.demo', 'theanh'), ('staff.demo', 'datnt'), ('other.demo', 'linhtx')]:
            get_user_model().objects.filter(username=original).update(username=current)

    def test_session_bootstraps_csrf_cookie(self):
        response = self.client.get("/api/v1/auth/session/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(response.data["authenticated"])
        from django.conf import settings
        self.assertIn(settings.CSRF_COOKIE_NAME, response.cookies)

    def test_wrong_password_does_not_create_an_authenticated_session(self):
        response = self.client.post('/api/v1/auth/login/', {'username':'hr.demo', 'password':'Wrong-test-password'}, format='json')
        self.assertEqual(response.status_code, 401)
        self.assertNotIn('capabilities', response.data)
        self.assertFalse(self.client.get('/api/v1/auth/session/').data['authenticated'])

    def test_mock_login_and_logout(self):
        response = self.client.post(
            "/api/v1/auth/login/",
            {"username": "hr.demo", "password": "Test-Only-1234!"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["employee_code"], "HRA01")
        self.assertTrue(response.data["mock_identity"])
        self.assertEqual(len(response.data["debug_personas"]), 5)
        session_response = self.client.get("/api/v1/auth/session/")
        self.assertTrue(session_response.data["authenticated"])
        self.assertEqual(session_response.data["username"], "hr.demo")
        self.assertNotIn("assetcontrol", session_response.data["product_entitlements"])
        logout_response = self.client.post("/api/v1/auth/logout/")
        self.assertEqual(logout_response.status_code, status.HTTP_204_NO_CONTENT)

    @override_settings(MOCK_IDENTITY_ENABLED=False)
    def test_login_endpoint_is_closed_when_mock_identity_disabled(self):
        response = self.client.post(
            "/api/v1/auth/login/",
            {"username": "hr.demo", "password": "Test-Only-1234!"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_authenticated_user_can_switch_to_allowlisted_debug_persona(self):
        self.client.login(username="hr.demo", password="Test-Only-1234!")
        response = self.client.post("/api/v1/auth/debug/switch/", {"username": "theanh"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["employee_code"], "LDR01")
        self.assertIn("assetcontrol", response.data["product_entitlements"])
        session = self.client.get("/api/v1/auth/session/")
        self.assertEqual(session.data["username"], "theanh")

    def test_debug_switch_rejects_user_outside_allowlist(self):
        self.client.login(username="hr.demo", password="Test-Only-1234!")
        response = self.client.post("/api/v1/auth/debug/switch/", {"username": "not-allowed"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_unavailable_personas_are_hidden_and_cannot_be_switched_to(self):
        from django.contrib.auth import get_user_model
        users = get_user_model().objects
        users.filter(username='theanh').update(is_active=False)
        employee = users.get(username='datnt').employee_profile
        employee.employment_status = 'terminated'
        employee.save(update_fields=['employment_status'])
        users.filter(username='linhtx').update(username='not-a-persona')
        self.client.login(username='hr.demo', password='Test-Only-1234!')
        session = self.client.get('/api/v1/auth/session/')
        self.assertEqual([p['username'] for p in session.data['debug_personas']], ['ceo.demo', 'hr.demo'])
        for username in ['theanh', 'datnt', 'linhtx']:
            response = self.client.post('/api/v1/auth/debug/switch/', {'username': username}, format='json')
            self.assertEqual(response.status_code, 409)
        self.assertEqual(self.client.get('/api/v1/auth/session/').data['username'], 'hr.demo')

    def test_debug_switch_requires_authenticated_session(self):
        response = self.client.post("/api/v1/auth/debug/switch/", {"username": "leader.demo"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_selected_renamed_personas_show_roles_in_ceo_hr_leader_staff_order(self):
        from django.contrib.auth import get_user_model
        from django.contrib.auth.models import Group
        from .views import DEBUG_PERSONA_GROUP, available_debug_personas
        users = get_user_model().objects
        selected, _ = Group.objects.get_or_create(name=DEBUG_PERSONA_GROUP)
        mapping = [('ceo.demo', 'MRE901', 'CEO'), ('hr.demo', 'MRE902', 'HCNS'),
                   ('theanh', 'MRE903', 'Leader'), ('datnt', 'MRE904', 'Staff')]
        for old, new, _ in mapping:
            user = users.get(username=old)
            user.username = new
            user.save(update_fields=['username'])
            user.groups.add(selected)
        users.filter(username='linhtx').update(username='MRE905')
        personas = available_debug_personas()
        self.assertEqual([p['username'] for p in personas], [row[1] for row in mapping])
        self.assertEqual([p['label'].split(' · ')[0] for p in personas], [row[2] for row in mapping])
        self.client.login(username='MRE904', password='Test-Only-1234!')
        for _, username, _ in mapping:
            response = self.client.post('/api/v1/auth/debug/switch/', {'username': username}, format='json')
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data['username'], username)
        self.assertEqual(self.client.post('/api/v1/auth/debug/switch/', {'username': 'MRE905'}, format='json').status_code, 400)

    @override_settings(APP_ENV="production")
    def test_debug_switch_is_closed_outside_debug_mode(self):
        self.client.login(username="hr.demo", password="Test-Only-1234!")
        response = self.client.post("/api/v1/auth/debug/switch/", {"username": "leader.demo"}, format="json")
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
