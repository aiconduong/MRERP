import json
from unittest.mock import patch, MagicMock
from django.test import SimpleTestCase, RequestFactory, override_settings
from .identity import fetch_context


class PilotCookieTests(SimpleTestCase):
    @override_settings(MRERP_SESSION_COOKIE_NAME='mrerp_pilot_session',MRERP_CSRF_COOKIE_NAME='mrerp_pilot_csrf')
    @patch('crm_domain.identity.build_opener')
    def test_bridge_forwards_only_configured_pilot_cookies(self, opener):
        response=MagicMock()
        response.read.return_value=json.dumps({'role':'ceo','employee_uuid':'fake','teams':[],'employees':[]}).encode()
        opener.return_value.open.return_value.__enter__.return_value=response
        request=RequestFactory().post('/',HTTP_COOKIE='sessionid=debug; csrftoken=debug; mrerp_pilot_session=pilot; mrerp_pilot_csrf=csrf',HTTP_X_CSRFTOKEN='csrf')
        self.assertEqual(fetch_context(request)['role'],'ceo')
        upstream=opener.return_value.open.call_args.args[0]
        self.assertEqual(upstream.get_header('Cookie'),'mrerp_pilot_session=pilot; mrerp_pilot_csrf=csrf')
        self.assertEqual(upstream.method,'POST')


class BridgeDenialTests(SimpleTestCase):
    def deny(self, payload, method='get'):
        from io import BytesIO
        from urllib.error import HTTPError
        request = getattr(RequestFactory(), method)('/', HTTP_COOKIE='sessionid=expired')
        error = HTTPError('http://erp/context/', 403, 'Forbidden', {}, BytesIO(json.dumps(payload).encode()))
        with patch('crm_domain.identity.build_opener') as opener:
            opener.return_value.open.side_effect = error
            return fetch_context(request)

    def test_expired_session_is_distinct_from_permission(self):
        from rest_framework.exceptions import AuthenticationFailed
        with self.assertRaisesMessage(AuthenticationFailed, 'Phiên đăng nhập đã hết hiệu lực'):
            self.deny({'code': 'not_authenticated'})

    def test_revoked_permission_is_not_reported_as_expired_session(self):
        from rest_framework.exceptions import PermissionDenied
        with self.assertRaisesMessage(PermissionDenied, 'ERP từ chối quyền truy cập CRM'):
            self.deny({'code': 'permission_denied', 'detail': 'private upstream data'})

    def test_post_csrf_and_malformed_denial_fail_closed(self):
        from rest_framework.exceptions import PermissionDenied
        with self.assertRaisesMessage(PermissionDenied, 'Chưa xác minh được thao tác'):
            self.deny({'code': 'permission_denied', 'detail': 'CSRF Failed: private'}, 'post')
        with self.assertRaisesMessage(PermissionDenied, 'ERP từ chối quyền truy cập CRM'):
            self.deny(['private upstream data'])
