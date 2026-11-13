from datetime import timedelta
from django.utils import timezone
"""Purpose-bound service read API. Never accepts browser session privileges."""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
import jwt
from django.conf import settings
from django.core.cache import caches
from .report_snapshot import report_snapshot
from drf_spectacular.utils import extend_schema, OpenApiTypes
from rest_framework import serializers
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.response import Response
from rest_framework.views import APIView
from .models import ReportPublication
from .rewards_leaderboard import ranking

PATH = '/api/v1/crm/ranking-sync/'


class RankingServiceAuthentication(BaseAuthentication):
    def authenticate(self, request):
        try:
            if request.method != 'POST' or request.get_full_path() != PATH or len(request.body) > 1_000_000:
                raise ValueError()
            value = request.headers.get('Authorization', '')
            if not value.startswith('Bearer ') or len(value) > 4096:
                raise ValueError()
            token = value[7:]
            keys = json.loads(Path(settings.RANKING_SYNC_KEYS).read_text())['public_keys']
            key = keys[jwt.get_unverified_header(token)['kid']]
            c = jwt.decode(token, key, algorithms=['EdDSA'], issuer='mrerp-ranking-sync', audience='mrecrm-ranking-sync',
                options={'require': ['iss','aud','iat','exp','scope','method','target','body_sha256']})
            if (c['scope'] != 'ranking:read' or c['method'] != 'POST' or c['target'] != PATH
                or c['body_sha256'] != hashlib.sha256(request.body).hexdigest()
                or type(c['iat']) is not int or type(c['exp']) is not int or not 0 < c['exp'] - c['iat'] <= 30):
                raise ValueError()
            if settings.APP_ENV == 'production':
                nonce = c.get('jti')
                if not isinstance(nonce, str) or not 1 <= len(nonce) <= 128:
                    raise ValueError()
                try:
                    accepted = caches['security'].add('ranking-nonce:' + hashlib.sha256(nonce.encode()).hexdigest(), True, timeout=60)
                except Exception:
                    raise AuthenticationFailed('Chưa xác minh được kết nối nội bộ.') from None
                if not accepted:
                    raise ValueError()
        except (OSError, ValueError, KeyError, TypeError, jwt.PyJWTError):
            raise AuthenticationFailed('Kết nối bảng xếp hạng không hợp lệ.') from None
        return SimpleNamespace(is_authenticated=True, pk='ranking-sync'), {'purpose': 'ranking_sync'}

    def authenticate_header(self, request):
        return 'Bearer'


class TeamRef(serializers.Serializer):
    uuid = serializers.UUIDField()
    name = serializers.CharField(max_length=180)


class EmployeeRef(TeamRef):
    code = serializers.CharField(max_length=80)
    team_uuid = serializers.UUIDField(allow_null=True)
    job_title = serializers.CharField(max_length=120, allow_blank=True, default='')
    rank = serializers.CharField(max_length=16, allow_blank=True, default='')


class SyncQuery(serializers.Serializer):
    action = serializers.ChoiceField(choices=['changes','ranking'])
    after = serializers.IntegerField(min_value=0, default=0)
    month = serializers.RegexField(r'^20\d{2}-(0[1-9]|1[0-2])$', required=False)
    teams = TeamRef(many=True, required=False)
    employees = EmployeeRef(many=True, required=False)


class RankingSyncView(APIView):
    authentication_classes = [RankingServiceAuthentication]
    http_method_names = ['post']

    @extend_schema(request=SyncQuery, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        query = SyncQuery(data=request.data)
        query.is_valid(raise_exception=True)
        values = query.validated_data
        with report_snapshot():
            if values['action'] == 'changes':
                events = list(ReportPublication.objects.filter(pk__gt=values['after'], created_at__lte=timezone.now()-timedelta(seconds=30)).order_by('pk').values('id','month')[:100])
                result = {'cursor': events[-1]['id'] if events else values['after'], 'events': events}
            else:
                if not values.get('month') or 'teams' not in values or 'employees' not in values or len(values['teams']) > 500 or len(values['employees']) > 10000:
                    raise serializers.ValidationError('Thiếu tham chiếu hoặc kỳ hợp lệ.')
                teams = [dict(t, uuid=str(t['uuid'])) for t in values['teams']]
                employees = [dict(e, uuid=str(e['uuid']), team_uuid=str(e['team_uuid']) if e['team_uuid'] else None) for e in values['employees']]
                if len({t['uuid'] for t in teams}) != len(teams) or len({e['uuid'] for e in employees}) != len(employees):
                    raise serializers.ValidationError('Tham chiếu trùng.')
                ctx = {'role': 'rewards_reader', 'teams': teams, 'employees': employees}
                result = {mode: ranking({'month': values['month'], 'report_source': 'facebook_sheet', 'sort': mode}, ctx) for mode in ['revenue','profit','ratio']}
        response = Response(result)
        response['Cache-Control'] = 'no-store'
        return response
