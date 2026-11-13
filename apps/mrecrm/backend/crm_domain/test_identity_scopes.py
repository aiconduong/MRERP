import json
from unittest.mock import patch, MagicMock
from urllib.error import URLError
from django.test import SimpleTestCase, RequestFactory, override_settings
from rest_framework.exceptions import PermissionDenied
from .identity import fetch_context, IdentityUnavailable


@override_settings(APP_ENV='test')
class IdentityScopeBoundaryTests(SimpleTestCase):
    def context(self, role='leader'):
        return {'employee_uuid':'person', 'role':role, 'scope_version':2,
                'team_read_access':True, 'company_scope':True, 'can_read_contacts':True,
                'teams':[{'uuid':'a'},{'uuid':'b'}], 'write_teams':[{'uuid':'a'}],
                'employees':[{'uuid':'one','team_uuid':'a'},{'uuid':'two','team_uuid':'b'}]}

    def read(self, method='get', role='leader'):
        request = getattr(RequestFactory(), method)('/api/v1/crm/orders/', HTTP_COOKIE='sessionid=qa-only')
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps(self.context(role)).encode()
        with patch('crm_domain.identity.build_opener') as opener:
            opener.return_value.open.return_value = response
            return fetch_context(request)

    def test_backoffice_leader_reads_all_but_write_context_is_managed_only(self):
        self.assertEqual(len(self.read()['teams']), 2)
        ctx = self.read('post')
        self.assertEqual(ctx['teams'], [{'uuid':'a'}])
        self.assertEqual(ctx['employees'], [{'uuid':'one','team_uuid':'a'}])
        self.assertFalse(ctx['team_read_access'])
        self.assertFalse(ctx['company_scope'])
        self.assertEqual(ctx['scope_version'], 2)

    def test_viewer_cannot_convert_read_access_to_mutation(self):
        with self.assertRaises(PermissionDenied):
            self.read('post', 'viewer')

    def test_erp_outage_has_no_stale_authorization_fallback(self):
        request = RequestFactory().get('/api/v1/crm/orders/', HTTP_COOKIE='sessionid=qa-only')
        with patch('crm_domain.identity.build_opener') as opener:
            opener.return_value.open.side_effect = URLError('unavailable')
            with self.assertRaises(IdentityUnavailable):
                fetch_context(request)
