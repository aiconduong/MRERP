"""Purpose-bound CRM session bridge; verification never substitutes user auth."""
import hashlib
import json
import time
from pathlib import Path

import jwt
from django.conf import settings
from django.core.cache import cache
from django.http import JsonResponse

PATHS = {'/api/v1/integrations/crm/context/', '/api/v1/integrations/crm/rewards-context/'}


def verify(request):
    value = request.headers.get('X-MRERP-Service', '')
    if not value or len(value) > 4096:
        raise ValueError('Missing service signature')
    keys = json.loads(Path(settings.CRM_BRIDGE_PUBLIC_KEYS).read_text())['public_keys']
    header = jwt.get_unverified_header(value)
    c = jwt.decode(value, keys[header['kid']], algorithms=['EdDSA'], issuer='mrecrm-session',
                   audience='mrerp-session-context', options={'require': ['iss', 'aud', 'iat', 'exp', 'jti', 'method', 'target', 'digest']})
    raw = '\n'.join((request.headers.get('Cookie', ''), request.headers.get('X-CSRFToken', ''),
                     request.headers.get('Origin', ''), request.headers.get('Referer', ''))).encode() + b'\n' + request.body
    if (type(c['iat']) is not int or type(c['exp']) is not int or not 0 < c['exp']-c['iat'] <= 30
            or c['iat'] > time.time() or c['method'] != request.method or c['target'] != request.get_full_path()
            or c['digest'] != hashlib.sha256(raw).hexdigest() or not isinstance(c['jti'], str) or not 1 <= len(c['jti']) <= 128):
        raise ValueError('Invalid signature claims')
    nonce = hashlib.sha256(c['jti'].encode()).hexdigest()
    if not cache.add('crm-session-nonce:' + nonce, True, timeout=60):
        raise ValueError('Replayed signature')


class ServiceSignatureMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if settings.APP_ENV == 'production' and request.path in PATHS:
            try:
                verify(request)
            except Exception:
                return JsonResponse({'detail': 'Kênh xác thực không hợp lệ.', 'code': 'service_auth_failed'}, status=403)
        return self.get_response(request)
