"""Purpose-bound, read-only authorization for CRM scheduled collection."""
import hashlib
import json
from django.core.cache import cache
from pathlib import Path
from types import SimpleNamespace
import jwt
from django.conf import settings
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework import serializers
from drf_spectacular.utils import extend_schema, OpenApiTypes
from drf_spectacular.extensions import OpenApiAuthenticationExtension
from .crm_bridge import crm_context, local_gate
from .models import Employee

PATH = '/api/v1/integrations/crm/automation-context/'


class AutomationAuthentication(BaseAuthentication):
    def authenticate(self, request):
        try:
            local_gate()
            value = request.headers.get('Authorization', '')
            if request.method != 'POST' or request.get_full_path() != PATH or len(request.body) > 1024 or not value.startswith('Bearer ') or len(value) > 4096:
                raise ValueError()
            token = value[7:]
            keys = json.loads(Path(getattr(settings, 'CRM_AUTOMATION_KEYS', '/run/crm-automation/public.json')).read_text())['public_keys']
            claims = jwt.decode(token, keys[jwt.get_unverified_header(token)['kid']], algorithms=['EdDSA'],
                                issuer='mrecrm-automation', audience='mrerp-automation-context',
                                options={'require': ['iss', 'aud', 'iat', 'exp', 'scope', 'method', 'target', 'body_sha256']})
            if (claims['scope'] != 'crm:automation-context' or claims['method'] != 'POST' or claims['target'] != PATH
                    or claims['body_sha256'] != hashlib.sha256(request.body).hexdigest()
                    or type(claims['iat']) is not int or type(claims['exp']) is not int or not 0 < claims['exp'] - claims['iat'] <= 30):
                raise ValueError()
            if settings.APP_ENV == 'production':
                nonce = claims.get('jti')
                if not isinstance(nonce, str) or not 1 <= len(nonce) <= 128:
                    raise ValueError()
                try:
                    accepted = cache.add('crm-auto-nonce:' + hashlib.sha256(nonce.encode()).hexdigest(), True, timeout=60)
                except Exception:
                    raise AuthenticationFailed('Chưa xác minh được kênh chạy nền.') from None
                if not accepted:
                    raise ValueError()
        except (OSError, ValueError, KeyError, TypeError, jwt.PyJWTError):
            raise AuthenticationFailed('Kênh chạy nền không hợp lệ.') from None
        return SimpleNamespace(is_authenticated=True), {'purpose': 'crm_automation'}

    def authenticate_header(self, request):
        return 'Bearer'


class AutomationSignatureSchema(OpenApiAuthenticationExtension):
    target_class = 'people_domain.crm_automation.AutomationAuthentication'
    name = 'CRMAutomationSignature'

    def get_security_definition(self, auto_schema):
        return {'type': 'http', 'scheme': 'bearer', 'bearerFormat': 'JWT',
                'description': 'Dedicated Ed25519 service signature, TTL <=30s, request-bound and one-use jti in production.'}


class AutomationContextQuery(serializers.Serializer):
    employee_uuid = serializers.UUIDField()
    team_uuid = serializers.UUIDField()


class AutomationContextView(APIView):
    authentication_classes = [AutomationAuthentication]
    permission_classes = [IsAuthenticated]
    http_method_names = ['post']

    @extend_schema(request=AutomationContextQuery, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        if set(request.data) != {'employee_uuid', 'team_uuid'}:
            raise PermissionDenied()
        query = AutomationContextQuery(data=request.data); query.is_valid(raise_exception=True)
        employee = Employee.objects.select_related('identity_user').filter(pk=query.validated_data['employee_uuid']).first()
        if not employee or not employee.identity_user_id:
            raise PermissionDenied()
        ctx = crm_context(employee.identity_user)
        if ctx.get('team_read_access'):
            ctx['teams'] = ctx.get('write_teams', [])
            ctx['team_read_access'] = False
            ctx['company_scope'] = ctx.get('company_scope', False) and ctx['role'] == 'ceo'
        team = str(query.validated_data['team_uuid'])
        if ctx['role'] not in {'ceo', 'leader'} or team not in {t['uuid'] for t in ctx['teams']}:
            raise PermissionDenied()
        ctx['teams'] = [t for t in ctx['teams'] if t['uuid'] == team]
        ctx['employees'] = [e for e in ctx['employees'] if e['team_uuid'] == team]
        ctx['performance_employees'] = [e for e in ctx['performance_employees'] if e['team_uuid'] == team]
        response = Response(ctx); response['Cache-Control'] = 'no-store'
        return response
