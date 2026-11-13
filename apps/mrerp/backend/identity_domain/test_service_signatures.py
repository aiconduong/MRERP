import hashlib
import json
import tempfile
import time
from pathlib import Path
from unittest.mock import patch
import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization
from django.core.cache import cache
from django.test import SimpleTestCase, RequestFactory, override_settings
from .service_signatures import verify


class ServiceSignatureTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.private = Ed25519PrivateKey.generate()
        self.keyfile = Path(self.temp.name)/'public.json'
        public = self.private.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
        self.keyfile.write_text(json.dumps({'public_keys': {'test': public, 'rotation': public}}))

    def request(self, **changes):
        now = int(time.time())
        claims = {'iss': 'mrecrm-session', 'aud': 'mrerp-session-context', 'iat': now, 'exp': now+30,
                  'jti': 'qa-nonce', 'method': 'GET', 'target': '/api/v1/integrations/crm/context/',
                  'digest': hashlib.sha256(b'\n\n\n\n').hexdigest(), **changes}
        token = jwt.encode(claims, self.private, algorithm='EdDSA', headers={'kid': 'test'})
        return RequestFactory().get('/api/v1/integrations/crm/context/', HTTP_X_MRERP_SERVICE=token)

    def test_valid_and_replay(self):
        with override_settings(CRM_BRIDGE_PUBLIC_KEYS=str(self.keyfile)):
            request = self.request()
            verify(request)
            with self.assertRaises(ValueError): verify(request)

    def test_purpose_method_expiry_and_cookie_tampering(self):
        for changes in [{'aud': 'wrong'}, {'method': 'POST'}, {'exp': int(time.time())-1}, {'target': '/wrong/'}, {'exp': int(time.time())+120}]:
            with self.subTest(changes=changes), override_settings(CRM_BRIDGE_PUBLIC_KEYS=str(self.keyfile)):
                with self.assertRaises((ValueError, jwt.PyJWTError)): verify(self.request(**changes))
        request = self.request()
        request.META['HTTP_COOKIE'] = 'sessionid=changed'
        with override_settings(CRM_BRIDGE_PUBLIC_KEYS=str(self.keyfile)):
            with self.assertRaises(ValueError): verify(request)

    def test_cache_outage_does_not_accept(self):
        with override_settings(CRM_BRIDGE_PUBLIC_KEYS=str(self.keyfile)), patch('identity_domain.service_signatures.cache.add', side_effect=ConnectionError):
            with self.assertRaises(ConnectionError): verify(self.request())

    def test_signed_request_cannot_be_reused_with_changed_headers_or_query(self):
        for field, value in [('HTTP_X_CSRFTOKEN', 'changed'), ('HTTP_ORIGIN', 'https://wrong.invalid'),
                             ('HTTP_REFERER', 'https://wrong.invalid/page'), ('QUERY_STRING', 'team=other')]:
            with self.subTest(field=field), override_settings(CRM_BRIDGE_PUBLIC_KEYS=str(self.keyfile)):
                request = self.request()
                request.META[field] = value
                with self.assertRaises(ValueError):
                    verify(request)

    def test_issuer_lifetime_and_nonce_validation(self):
        now = int(time.time())
        for change in [{'iss': 'untrusted'}, {'iat': now + 60, 'exp': now + 90},
                       {'exp': now, 'iat': now}, {'jti': ''}, {'jti': 'x' * 129}]:
            with self.subTest(change=change), override_settings(CRM_BRIDGE_PUBLIC_KEYS=str(self.keyfile)):
                with self.assertRaises((ValueError, jwt.PyJWTError)):
                    verify(self.request(**change))
