"""Native production sessions. No credentials or session IDs in logs/cache keys."""
import hashlib
import time

from django.conf import settings
from django.contrib.auth import logout
from django.core.cache import cache
from django.http import JsonResponse
from rest_framework.response import Response

MAX_AGE = 8 * 60 * 60
IDLE_AGE = 30 * 60
PASSWORD_PATH = '/api/v1/people/employees/me/change-password/'


def check_login_rate(request, username):
    # Production edge overwrites X-Real-IP; backend ports must remain private.
    address = request.META.get('REMOTE_ADDR', '')
    if getattr(settings, 'TRUST_PROXY_HEADERS', False):
        import ipaddress
        try:
            address = str(ipaddress.ip_address(request.headers.get('X-Real-IP', address)))
        except ValueError:
            return Response({'detail': 'Yêu cầu đăng nhập không hợp lệ.'}, status=400)
    dimensions = [('account', username.casefold(), 10),
                  ('address', address, 300)]
    try:
        exceeded = False
        for kind, value, limit in dimensions:
            digest = hashlib.sha256(value.encode()).hexdigest()
            key = f'native-login:{kind}:{digest}'
            if cache.add(key, 1, timeout=300):
                count = 1
            else:
                try:
                    count = cache.incr(key)
                except ValueError:
                    # Expired between add/incr: retry atomically, never disable limits.
                    count = 1 if cache.add(key, 1, timeout=300) else cache.incr(key)
            exceeded = exceeded or count > limit
        if exceeded:
            return Response({'detail': 'Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau.'}, status=429, headers={'Retry-After': '300'})
    except Exception:
        return Response({'detail': 'Chưa kiểm tra được đăng nhập. Vui lòng thử lại.'}, status=503)
    return None


def start_session(request):
    now = time.time()
    request.session['native_started'] = now
    request.session['native_seen'] = now
    request.session.set_expiry(MAX_AGE)


class NativeSessionMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if settings.IDENTITY_MODE != 'native' or not request.user.is_authenticated:
            return self.get_response(request)
        now = time.time()
        started = request.session.get('native_started', 0)
        seen = request.session.get('native_seen', 0)
        from people_domain.access import get_actor_employee
        from rest_framework.exceptions import PermissionDenied
        try:
            actor = get_actor_employee(request.user)
            valid = (isinstance(started, (int, float)) and isinstance(seen, (int, float))
                     and 0 <= now-started < MAX_AGE and 0 <= now-seen < IDLE_AGE)
        except PermissionDenied:
            valid = False
        if not valid:
            logout(request)
            if request.path == '/api/v1/auth/session/':
                return self.get_response(request)
            return JsonResponse({'detail': 'Phiên đăng nhập đã hết hiệu lực.', 'code': 'not_authenticated'}, status=401)
        state = getattr(actor, 'account_state', None)
        allowed = {'/api/v1/auth/session/', '/api/v1/auth/logout/', PASSWORD_PATH}
        if state and state.must_change_password and request.path.startswith('/api/') and request.path not in allowed:
            return JsonResponse({'detail': 'Cần đổi mật khẩu trước khi tiếp tục.', 'code': 'password_change_required'}, status=403)
        # Polling the session endpoint does not keep idle sessions alive.
        if request.path != '/api/v1/auth/session/' and now-seen >= 60:
            request.session['native_seen'] = now
            request.session.set_expiry(max(1, int(MAX_AGE-(now-started))))
        response = self.get_response(request)
        if request.path.startswith('/api/v1/auth/'):
            response['Cache-Control'] = 'no-store'
        return response
