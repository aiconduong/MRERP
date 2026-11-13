import base64
import hashlib
import secrets
import time
from urllib.parse import urlencode, urlsplit
from django.conf import settings
from django.contrib.auth import login, logout
from django.http import HttpResponseRedirect
from django.db import IntegrityError, transaction
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.authentication import SessionAuthentication
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework import serializers
from drf_spectacular.utils import extend_schema, OpenApiParameter
from .models import IdentityLink, IdentitySession, LogoutReceipt
from .provider import InvalidIdentity, IdentityUnavailable, token_request, decode, encrypt, decrypt, endpoint


def safe_next(value):
    value = str(value or '/')
    try:
        parsed = urlsplit(value)
    except ValueError:
        return '/'
    return value if value.startswith('/') and not value.startswith('//') and not parsed.netloc and not parsed.scheme and '\\' not in value and not any(ord(c)<32 for c in value) else '/'


def require_oidc():
    from rest_framework.exceptions import NotFound
    if settings.IDENTITY_MODE != 'oidc':
        raise NotFound()


class StartView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    @extend_schema(parameters=[OpenApiParameter('next',str)], responses={302:None,404:None}, description='Local OIDC only: create state/nonce/PKCE and redirect to Keycloak.')
    def get(self, request):
        require_oidc()
        state, nonce, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(32), secrets.token_urlsafe(64)
        pending = request.session.get('oidc_pending', {})
        pending = {k:v for k,v in pending.items() if time.time()-v['at']<300}
        if len(pending)>=5:
            pending.pop(next(iter(pending)))
        pending[state] = {'nonce':nonce, 'verifier':verifier, 'at':time.time(), 'next':safe_next(request.GET.get('next'))}
        request.session['oidc_pending'] = pending
        query = {'client_id':settings.OIDC_CLIENT_ID, 'response_type':'code', 'scope':'openid profile', 'redirect_uri':settings.OIDC_REDIRECT_URI, 'state':state, 'nonce':nonce, 'code_challenge':base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode(), 'code_challenge_method':'S256'}
        if request.GET.get('action') == 'password':
            query['kc_action'] = 'UPDATE_PASSWORD'
        return HttpResponseRedirect(settings.OIDC_ISSUER+'/protocol/openid-connect/auth?'+urlencode(query))


class CallbackView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    @extend_schema(parameters=[OpenApiParameter('state',str),OpenApiParameter('code',str)], responses={302:None,404:None}, description='Consume a one-time OIDC code; tokens remain encrypted server-side.')
    def get(self, request):
        require_oidc()
        pending = request.session.get('oidc_pending', {})
        attempt = pending.pop(request.GET.get('state', ''), None)
        request.session['oidc_pending'] = pending
        if not attempt or time.time()-attempt['at']>300 or request.GET.get('error') or not request.GET.get('code'):
            return HttpResponseRedirect(settings.OIDC_APP_URL+'/?login_error=invalid')
        try:
            tokens = token_request(grant_type='authorization_code', code=request.GET['code'], redirect_uri=settings.OIDC_REDIRECT_URI, code_verifier=attempt['verifier'])
            claims = decode(tokens['id_token'])
            if not secrets.compare_digest(claims.get('nonce', ''), attempt['nonce']):
                raise InvalidIdentity()
            link = IdentityLink.objects.select_related('user').filter(issuer=settings.OIDC_ISSUER, subject=claims['sub'], sync_state='ready', desired_active=True).first()
            if not link or not link.user.is_active:
                raise InvalidIdentity()
            from people_domain.access import get_actor_employee
            from people_domain.models import EmployeeAccountState
            get_actor_employee(link.user)
            login(request, link.user, backend='django.contrib.auth.backends.ModelBackend')
            tokens['expires_at'] = time.time()+tokens['expires_in']
            record = IdentitySession.objects.create(user=link.user, sid=claims.get('sid', ''), tokens=encrypt(tokens))
            request.session['identity_session'] = str(record.pk)
            request.session.set_expiry(8*3600)
            EmployeeAccountState.objects.filter(employee__identity_user=link.user).update(must_change_password=False)
            return HttpResponseRedirect(settings.OIDC_APP_URL+attempt['next'])
        except IdentityUnavailable:
            return HttpResponseRedirect(settings.OIDC_APP_URL+'/?login_error=unavailable')
        except Exception as exc:
            from rest_framework.exceptions import APIException
            if not isinstance(exc, (APIException, KeyError, ValueError)):
                raise
            return HttpResponseRedirect(settings.OIDC_APP_URL+'/?login_error=invalid')


class PasswordView(StartView):
    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]

    @extend_schema(responses={302:None,401:None,404:None})
    def get(self, request):
        require_oidc()
        if not request.user.is_authenticated:
            raise InvalidIdentity()
        from .sessions import validate_session
        validate_session(request._request)
        mutable = request.GET.copy()
        mutable['action'] = 'password'
        mutable['next'] = '/'
        request._request.GET = mutable
        return super().get(request)


class LogoutTokenSerializer(serializers.Serializer):
    logout_token = serializers.CharField(write_only=True)


class BackchannelView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    @extend_schema(request=LogoutTokenSerializer, responses={204:None,401:None,503:None})
    def post(self, request):
        require_oidc()
        claims = decode(str(request.data.get('logout_token', '')), logout=True)
        event = 'http://schemas.openid.net/event/backchannel-logout'
        if not isinstance(claims.get('events'), dict) or event not in claims['events'] or 'nonce' in claims or not isinstance(claims.get('jti'),str) or not 1<=len(claims['jti'])<=255 or not (claims.get('sub') or claims.get('sid')) or abs(time.time()-claims['iat'])>300:
            raise InvalidIdentity()
        with transaction.atomic():
            _, created = LogoutReceipt.objects.get_or_create(jti=claims['jti'])
            if created:
                sessions = IdentitySession.objects.filter(user__identitylink__issuer=settings.OIDC_ISSUER)
                if claims.get('sub'):
                    sessions = sessions.filter(user__identitylink__subject=claims['sub'])
                if claims.get('sid'):
                    sessions = sessions.filter(sid=claims['sid'])
                sessions.update(revoked=True, tokens='')
        return Response(status=204)


def logout_response(request):
    subject = request.user.identitylink.subject if request.user.is_authenticated and hasattr(request.user, 'identitylink') else ''
    record = IdentitySession.objects.filter(pk=request.session.get('identity_session'), user=request.user).first() if request.user.is_authenticated else None
    token = ''
    if record:
        try:
            token = decrypt(record.tokens).get('id_token', '')
        except InvalidIdentity:
            pass
        record.revoked=True
        record.tokens=''
        record.save(update_fields=['revoked','tokens'])
    logout(request)
    # Browser receives a same-origin ticket, never ID/access/refresh tokens in URLs.
    if token:
        request.session['oidc_logout_token'] = encrypt({'subject':subject})
        return Response({'logout_url':'/api/v1/auth/oidc/logout/'})
    return Response({'detail':'Đã đăng xuất ERP. Phiên dịch vụ đăng nhập có thể chưa kết thúc.'})


class ProviderLogoutView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    @extend_schema(responses={302:None,404:None}, description='Consume the server-side logout ticket and revoke Keycloak sessions.')
    def get(self, request):
        require_oidc()
        # Revoke the IdP session server-side using its admin API, avoiding token-bearing URLs.
        from .provider import admin, user_path
        value = request.session.pop('oidc_logout_token', '')
        try:
            if value:
                admin(user_path(decrypt(value)['subject'])+'/logout', method='POST')
        except (IdentityUnavailable, InvalidIdentity):
            return HttpResponseRedirect(settings.OIDC_APP_URL+'/?login_error=logout_incomplete')
        return HttpResponseRedirect(settings.OIDC_APP_URL+'/')
