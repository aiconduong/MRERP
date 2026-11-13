"""Designated operator forwards only a browser-encrypted envelope to the reader."""
import json
import re
import ssl
from pathlib import Path
from urllib.request import Request, build_opener, HTTPSHandler, ProxyHandler
from urllib.error import HTTPError, URLError
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.views.decorators.debug import sensitive_variables
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from drf_spectacular.utils import extend_schema, OpenApiParameter
from .campaigns import CampaignView, allowed_team
from .reader_client import MetaError, NoRedirect, MetaClient
from .models import CampaignConnection, CampaignAccount, CampaignReset, CampaignCollection, FacebookFetch, WriteLock, Audit


def designated(ctx, team):
    try:
        data = json.loads(Path(settings.FACEBOOK_CONFIG_DESIGNATION).read_text())
        return (data.get('enabled') is True and ctx['role'] == 'leader'
                and (not ctx.get('team_read_access') or team in {t['uuid'] for t in ctx.get('write_teams', [])})
                and ctx['employee_uuid'] == data['employee_uuid'] and team == data['team_uuid'])
    except (OSError, ValueError, KeyError, TypeError):
        return False


@sensitive_variables()
def configuration_call(operation, body):
    if operation not in {'status', 'challenge', 'rotate'}:
        raise MetaError('invalid_data')
    try:
        folder = Path('/run/reader-config-client')
        tls = ssl.create_default_context(cafile=folder/'ca.crt')
        tls.load_cert_chain(folder/'client.crt', folder/'client.key')
        req = Request('https://facebook-reader:8444/configuration/'+operation,
                      data=json.dumps(body).encode(), method='POST', headers={'Content-Type':'application/json'})
        with build_opener(ProxyHandler({}), HTTPSHandler(context=tls), NoRedirect()).open(req, timeout=30) as response:
            raw = response.read(16385)
            if len(raw) > 16384: raise MetaError('invalid_data')
            result = json.loads(raw)
        if not isinstance(result, dict) or not re.fullmatch('[a-f0-9]{64}', str(result.get('revision', ''))):
            raise MetaError('invalid_data')
        return result
    except HTTPError as error:
        try: body = json.loads(error.read(2048))
        except Exception: body = {}
        raise MetaError(body.get('code', 'network') if isinstance(body, dict) else 'network') from None
    except (OSError, URLError, ValueError, TypeError):
        raise MetaError('network') from None


def adopt_revision(revision, actor):
    # Caller holds the same write lock as publication/connection changes.
    for connection in CampaignConnection.objects.select_for_update().filter(source_id='legacy').exclude(source_revision=revision):
        before = connection.source_revision
        connection.source_revision = revision
        connection.revision += 1
        connection.save(update_fields=['source_revision','revision','updated_at'])
        CampaignReset.objects.filter(account__connection=connection, status__in=['queued','running','ready']).update(
            status='failed', error_code='revision', finished_at=timezone.now(), payload={}, resolved=[])
        CampaignCollection.objects.filter(connection=connection, status__in=['collecting','ready','blocked','paused']).update(
            status='cancelled', error_code='revision', lease_id=None, lease_until=None, updated_at=timezone.now())
        Audit.objects.create(actor_uuid=actor, action='facebook_source_revision', kind='facebook', object_uuid=connection.pk,
                             before={'revision':before}, after={'revision':revision})
    FacebookFetch.objects.filter(status__in=['queued','running']).exclude(source_revision=revision).update(
        status='failed', error_code='revision', finished_at=timezone.now())


class FacebookConfigurationView(CampaignView):
    @extend_schema(parameters=[OpenApiParameter('team', str, required=True)], responses={200: dict})
    def get(self, request):
        team = allowed_team(request.auth, request.query_params.get('team'))
        return Response({'can_configure': designated(request.auth, team)})

    @extend_schema(request=dict, responses={200: dict, 400: dict, 403: dict, 409: dict})
    @sensitive_variables()
    def post(self, request):
        team = allowed_team(request.auth, request.data.get('team'))
        if not designated(request.auth, team): raise PermissionDenied('Không có quyền cấu hình nguồn.')
        action = request.data.get('action')
        expected = {'team','action','envelope'} if action == 'rotate' else {'team','action'}
        if action not in {'challenge','rotate','reconcile'} or set(request.data) != expected:
            raise ValidationError('Chỉ nhận yêu cầu cấu hình đã mã hóa.')
        if action == 'rotate':
            envelope = request.data['envelope']
            limits = {'nonce':64,'key':1024,'iv':24,'ciphertext':24000}
            if not isinstance(envelope,dict) or set(envelope) != set(limits) or any(
                not isinstance(envelope[k],str) or not 1 <= len(envelope[k]) <= n
                or not re.fullmatch(r'[A-Za-z0-9_+/=-]+',envelope[k]) for k,n in limits.items()):
                raise ValidationError('Yêu cầu mã hóa không hợp lệ.')
        actor = request.auth['employee_uuid']
        try:
            with transaction.atomic():
                WriteLock.objects.get_or_create(pk=1)
                WriteLock.objects.select_for_update().get(pk=1)
                accounts = sorted(set(CampaignAccount.objects.filter(connection__source_id='legacy', available=True).values_list('account_id',flat=True)))
                if not accounts: raise ValidationError('Chưa có tài khoản nguồn được cấp.')
                if action == 'challenge':
                    result = configuration_call('challenge', {'actor':actor,'accounts':accounts})
                    return Response({**result,'actor':actor,'source':'legacy'})
                if action == 'rotate':
                    result = configuration_call('rotate', {'actor':actor,'envelope':envelope,'accounts':accounts})
                else:
                    result = configuration_call('status', {'actor':actor})
                    client = MetaClient(expected_revision=result['revision'])
                    client.verify_read_only()
                    available = {a['id'] for a in client.pages('me/adaccounts', {'fields':'id,name,currency,timezone_name'})}
                    if not set(accounts).issubset(available): raise MetaError('permission')
                adopt_revision(result['revision'], actor)
            return Response({'configured':True,'revision':result['revision']})
        except MetaError as error:
            return Response({'detail':str(error),'code':error.code}, status=409)
