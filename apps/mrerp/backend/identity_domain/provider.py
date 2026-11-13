"""Fixed-endpoint Keycloak transport. Never logs upstream bodies or credentials."""
import base64
import hashlib
import json
from functools import lru_cache
from urllib.parse import urlencode, quote
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError, URLError

import jwt
from cryptography.fernet import Fernet
from django.conf import settings
from rest_framework.exceptions import APIException


class IdentityUnavailable(APIException):
    status_code = 503
    default_detail = 'Chưa kết nối được dịch vụ đăng nhập. Thử lại sau.'
    default_code = 'identity_unavailable'


class InvalidIdentity(APIException):
    status_code = 401
    default_detail = 'Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def call(path, *, data=None, token=None, method=None, admin=False):
    url = settings.OIDC_INTERNAL_BASE + path
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if data is not None:
        if admin:
            headers['Content-Type'] = 'application/json'
            body = json.dumps(data).encode()
        else:
            headers['Content-Type'] = 'application/x-www-form-urlencoded'
            body = urlencode(data).encode()
    else:
        body = None
    try:
        with build_opener(NoRedirect).open(Request(url, data=body, headers=headers, method=method), timeout=3) as response:
            raw = response.read(2 * 1024 * 1024)
            return json.loads(raw) if raw else {}
    except HTTPError as exc:
        if exc.code in (400, 401) and path.endswith('/token'):
            raise InvalidIdentity() from None
        if exc.code == 409:
            from rest_framework.exceptions import ValidationError
            raise ValidationError('Tài khoản đã tồn tại hoặc xung đột. Kiểm tra lại liên kết.') from None
        raise IdentityUnavailable() from None
    except (URLError, OSError, ValueError):
        raise IdentityUnavailable() from None


def endpoint(name):
    return f'/realms/{settings.OIDC_REALM}/protocol/openid-connect/{name}'


def token_request(**fields):
    return call(endpoint('token'), data={'client_id': settings.OIDC_CLIENT_ID, 'client_secret': settings.OIDC_CLIENT_SECRET, **fields})


def introspect(access):
    value = call(endpoint('token/introspect'), data={'client_id': settings.OIDC_CLIENT_ID, 'client_secret': settings.OIDC_CLIENT_SECRET, 'token': access})
    if not value.get('active'):
        raise InvalidIdentity()
    return value


def decode(encoded, *, logout=False):
    try:
        header = jwt.get_unverified_header(encoded)
        keys = call(endpoint('certs'))['keys']
        key = next(k for k in keys if k['kid'] == header.get('kid') and k.get('kty') == 'RSA')
        result = jwt.decode(encoded, jwt.PyJWK.from_dict(key).key, algorithms=['RS256'], audience=settings.OIDC_CLIENT_ID, issuer=settings.OIDC_ISSUER, options={'require': ['iss', 'aud', 'iat'] if logout else ['iss', 'aud', 'exp', 'iat', 'sub']}, leeway=5)
        if result.get('azp', settings.OIDC_CLIENT_ID) != settings.OIDC_CLIENT_ID:
            raise InvalidIdentity()
        return result
    except (jwt.PyJWTError, StopIteration, KeyError, TypeError, ValueError):
        raise InvalidIdentity() from None


def cipher():
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256((settings.SECRET_KEY + ':oidc-tokens').encode()).digest()))


def encrypt(value):
    return cipher().encrypt(json.dumps(value).encode()).decode()


def decrypt(value):
    try:
        return json.loads(cipher().decrypt(value.encode()))
    except Exception:
        raise InvalidIdentity() from None


def admin(path='', data=None, method=None):
    token = call(endpoint('token'), data={'grant_type': 'client_credentials', 'client_id': settings.OIDC_ADMIN_CLIENT_ID, 'client_secret': settings.OIDC_ADMIN_CLIENT_SECRET})['access_token']
    return call('/admin/realms/' + settings.OIDC_REALM + path, data=data, method=method, token=token, admin=True)


def user_path(subject):
    return '/users/' + quote(subject, safe='')
