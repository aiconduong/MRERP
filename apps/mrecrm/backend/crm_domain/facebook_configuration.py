"""Forwards only a browser-encrypted envelope to the reader (ADR-0038, ADR-0080).

ADR-0080 phase 2: each Team may own a source (`team-…`). The Team's Leader and
the CEO add or replace it. The shared `legacy` source stays limited to the CEO
and the designated Leader, because replacing it affects every Team on it.
"""
import json
import re
import secrets
import ssl
from datetime import datetime, timezone as dt_timezone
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
from .campaign_source import _manager
from .reader_client import MetaError, NoRedirect, MetaClient
from .source_accounts import mirror
from .models import CampaignConnection, CampaignAccount, CampaignReset, CampaignCollection, FacebookFetch, WriteLock, Audit

TEAM_SOURCE = re.compile(r'team-[a-f0-9]{12}')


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
    if operation not in {'status', 'challenge', 'rotate', 'remove', 'restore'}:
        raise MetaError('invalid_data')
    try:
        folder = Path('/run/reader-config-client')
        tls = ssl.create_default_context(cafile=folder/'ca.crt')
        tls.load_cert_chain(folder/'client.crt', folder/'client.key')
        req = Request('https://facebook-reader:8444/configuration/'+operation,
                      data=json.dumps(body).encode(), method='POST', headers={'Content-Type':'application/json'})
        with build_opener(ProxyHandler({}), HTTPSHandler(context=tls), NoRedirect()).open(req, timeout=30) as response:
            # A rotation returns the account listing (metadata only, at most 1000 rows).
            raw = response.read(524289)
            if len(raw) > 524288: raise MetaError('invalid_data')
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


def adopt_revision(revision, actor, source='legacy'):
    # Caller holds the same write lock as publication/connection changes.
    for connection in CampaignConnection.objects.select_for_update().filter(source_id=source).exclude(source_revision=revision):
        before = connection.source_revision
        connection.source_revision = revision
        connection.revision += 1
        connection.save(update_fields=['source_revision','revision','updated_at'])
        CampaignReset.objects.filter(account__connection=connection, status__in=['queued','running','ready']).update(
            status='failed', error_code='revision', finished_at=timezone.now(), payload={}, resolved=[])
        CampaignCollection.objects.filter(connection=connection, status__in=['collecting','ready','blocked','paused','waiting']).update(
            status='cancelled', error_code='revision', lease_id=None, lease_until=None, updated_at=timezone.now())
        Audit.objects.create(actor_uuid=actor, action='facebook_source_revision', kind='facebook', object_uuid=connection.pk,
                             before={'revision':before}, after={'revision':revision})
    if source == 'legacy':
        FacebookFetch.objects.filter(status__in=['queued','running']).exclude(source_revision=revision).update(
            status='failed', error_code='revision', finished_at=timezone.now())


def permissions(ctx, team, connection):
    """Server-side rules; the screen only mirrors them. Returns (can_rotate, can_create)."""
    configured = bool(connection and connection.source_revision)
    if connection is not None and connection.source_id != 'legacy':
        can_rotate = _manager(ctx, team)
    else:
        can_rotate = configured and (ctx['role'] == 'ceo' or designated(ctx, team))
    can_create = _manager(ctx, team) and (connection is None or connection.source_id == 'legacy')
    return can_rotate, can_create


def legacy_accounts():
    return sorted(set(CampaignAccount.objects.filter(connection__source_id='legacy', available=True).values_list('account_id',flat=True)))


def reader_body(source, **body):
    # An older reader only knows `legacy` and rejects unknown keys.
    return body if source == 'legacy' else {**body, 'source': source}


SWITCHES = ('facebook_source_created', 'facebook_source_restored', 'facebook_source_removed', 'facebook_source_rotated')


def switch_target(connection):
    """What "Quay lại token trước" switches to: the token the Team used right before the current one.

    ('shared', None): the shared token; ('own', source): a kept Team token; ('swap', source): the token
    the reader kept when this source was last replaced. Read from the Team's own audit trail."""
    last = Audit.objects.filter(object_uuid=connection.pk, action__in=SWITCHES).order_by('-created_at').first()
    current = connection.source_id
    if last is not None:
        before, after = last.before or {}, last.after or {}
        if last.action == 'facebook_source_created' and current != 'legacy':
            return ('shared', None)
        if last.action == 'facebook_source_restored' and after.get('source') == current and 'source' in before:
            left = before.get('source')
            if current != 'legacy' and left == 'legacy':
                return ('shared', None)
            if current == 'legacy' and left and TEAM_SOURCE.fullmatch(str(left)):
                return ('own', left)
    return ('swap', current)


def previous_token(ctx, connection, can_rotate, can_create):
    """ADR-0088: fingerprint and time of the real previous token, for people who may switch back. Never the token."""
    none = {'previous': None, 'can_restore': False}
    if connection is None or not connection.source_revision:
        return none
    kind, source = switch_target(connection)
    # Same rights as the switch itself: back to a kept Team token is a Team change, the rest needs the source's right.
    if not (can_create if kind == 'own' else can_rotate):
        return none
    actor = ctx['employee_uuid']
    left = Audit.objects.filter(object_uuid=connection.pk, action__in=SWITCHES).order_by('-created_at').values_list('created_at', flat=True).first()
    try:
        if kind == 'shared':
            state = configuration_call('status', {'actor': actor})
            fingerprint, saved_at, configured = str(state.get('revision') or ''), (left.isoformat() if left else None), state.get('configured') is True
        elif kind == 'own':
            state = configuration_call('status', reader_body(source, actor=actor))
            fingerprint, saved_at, configured = str(state.get('revision') or ''), (left.isoformat() if left else None), state.get('configured') is True
        else:
            state = configuration_call('status', reader_body(source, actor=actor))
            previous = state.get('previous') if isinstance(state.get('previous'), dict) else {}
            saved = previous.get('saved_at')
            fingerprint = str(previous.get('revision') or '')
            saved_at = datetime.fromtimestamp(saved, dt_timezone.utc).isoformat() if isinstance(saved, int) and not isinstance(saved, bool) else None
            configured = bool(previous.get('configured'))
            kind = 'shared' if source == 'legacy' else 'own'
    except MetaError:
        return none
    if not configured or not re.fullmatch('[a-f0-9]{64}', fingerprint):
        return none
    return {'previous': {'fingerprint': fingerprint[:8], 'saved_at': saved_at, 'kind': kind}, 'can_restore': True}


def back_to_shared(connection, source, actor, keep=False):
    """The Team reads again with the shared token. With keep, its own token stays on the server so the
    Team can switch back to it; without, the own token is removed. Caller holds the write lock."""
    shared = configuration_call('status', {'actor': actor})
    if shared.get('configured') is not True:
        raise ValidationError('Token chung chưa được cấu hình; chưa thể bỏ token riêng.')
    if not keep:
        configuration_call('remove', {'actor': actor, 'source': source})
    connection.source_id = 'legacy'
    connection.save(update_fields=['source_id', 'updated_at'])
    if not keep:
        Audit.objects.create(actor_uuid=actor, action='facebook_source_removed', kind='facebook', object_uuid=connection.pk,
                             before={'source': source}, after={'source': 'legacy'})
    adopt_revision(shared['revision'], actor, 'legacy')
    # Accounts the shared token reads count again (the Team token may have retired some); none are created.
    # Accounts only the Team token could read stop counting: the shared token cannot read them.
    try:
        listed = {a.get('id') for a in MetaClient(source='legacy', expected_revision=shared['revision']).pages(
            'me/adaccounts', {'fields': 'id'}) if isinstance(a, dict)}
        accounts = CampaignAccount.objects.filter(connection=connection)
        accounts.filter(account_id__in=listed).update(available=True)
        accounts.exclude(account_id__in=listed).update(available=False)
    except MetaError:
        pass  # The next connection check or reconcile restores them.
    return shared['revision']


def back_to_own(connection, source, actor):
    """Switch a Team from the shared token back to its kept own token. Caller holds the write lock."""
    state = configuration_call('status', reader_body(source, actor=actor))
    if state.get('configured') is not True:
        raise ValidationError('Token trước đó không còn trên máy chủ; hãy dán lại token.')
    client = MetaClient(source=source, expected_revision=state['revision'])
    client.verify_read_only()
    listing = list(client.pages('me/adaccounts', {'fields': 'id,name,currency,timezone_name'}))
    connection.source_id = source
    connection.save(update_fields=['source_id', 'updated_at'])
    adopt_revision(state['revision'], actor, source)
    connection.refresh_from_db()
    return state['revision'], mirror(connection, listing, actor)


def drop_kept_own(connection, actor, keep=None):
    """Only the two newest tokens are kept: a Team token left behind by an earlier switch is removed."""
    kind, kept = switch_target(connection)
    if kind == 'own' and kept and kept != keep and not CampaignConnection.objects.filter(source_id=kept).exists():
        try:
            configuration_call('remove', {'actor': actor, 'source': kept})
        except MetaError:
            pass  # Removing an orphan secret must not block saving the new token.


class FacebookConfigurationView(CampaignView):
    @extend_schema(parameters=[OpenApiParameter('team', str, required=True)], responses={200: dict})
    def get(self, request):
        team = allowed_team(request.auth, request.query_params.get('team'))
        connection = CampaignConnection.objects.filter(team_uuid=team).first()
        can_rotate, can_create = permissions(request.auth, team, connection)
        source = None if connection is None else ('shared' if connection.source_id == 'legacy' else 'own')
        shared = CampaignConnection.objects.filter(source_id='legacy').count() if source == 'shared' else 1 if source else 0
        return Response({'can_configure': can_rotate, 'can_create': can_create, 'source': source, 'shared_teams': shared,
                         **previous_token(request.auth, connection, can_rotate, can_create)})

    @extend_schema(request=dict, responses={200: dict, 400: dict, 403: dict, 409: dict})
    @sensitive_variables()
    def post(self, request):
        team = allowed_team(request.auth, request.data.get('team'))
        action = request.data.get('action')
        shapes = {'challenge': [{'team','action'}, {'team','action','mode'}],
                  'rotate': [{'team','action','envelope'}, {'team','action','envelope','source'}],
                  'reconcile': [{'team','action'}], 'remove': [{'team','action'}], 'restore': [{'team','action'}]}
        if action not in shapes or set(request.data) not in shapes[action]:
            raise ValidationError('Chỉ nhận yêu cầu cấu hình đã mã hóa.')
        mode = request.data.get('mode', 'rotate')
        if mode not in {'rotate', 'create'}:
            raise ValidationError('Chế độ cấu hình không hợp lệ.')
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
                connection = CampaignConnection.objects.select_for_update().filter(team_uuid=team).first()
                can_rotate, can_create = permissions(request.auth, team, connection)
                current = connection.source_id if connection else None
                if action == 'challenge':
                    source = ('team-' + secrets.token_hex(6)) if mode == 'create' else current
                elif action == 'rotate':
                    source = request.data.get('source', current)
                    if source != current:
                        # A new Team source: a fresh id that no Team uses yet.
                        if (not isinstance(source, str) or not TEAM_SOURCE.fullmatch(source)
                                or CampaignConnection.objects.filter(source_id=source).exists()):
                            raise ValidationError('Nguồn không hợp lệ.')
                        mode = 'create'
                else:
                    source = current
                if action == 'remove':
                    # ADR-0080: drop the Team's own token; the Team returns to the shared source.
                    if source is None or source == 'legacy' or not can_rotate:
                        raise PermissionDenied('Chỉ xóa được token riêng của Team mình.')
                    revision = back_to_shared(connection, source, actor)
                    return Response({'configured': True, 'revision': revision, 'source': 'shared', 'accounts': None})
                if action == 'restore':
                    # ADR-0088: switch to the token used right before the current one; the current one becomes the previous.
                    if source is None:
                        raise PermissionDenied('Không có quyền cấu hình nguồn của Team này.')
                    kind, target = switch_target(connection)
                    if kind == 'shared':
                        if not can_rotate:
                            raise PermissionDenied('Không có quyền cấu hình nguồn của Team này.')
                        revision = back_to_shared(connection, source, actor, keep=True)
                        Audit.objects.create(actor_uuid=actor, action='facebook_source_restored', kind='facebook', object_uuid=connection.pk,
                                             before={'source': source}, after={'revision': revision, 'source': 'legacy'})
                        return Response({'configured': True, 'restored': True, 'revision': revision, 'source': 'shared', 'accounts': None})
                    if kind == 'own':
                        if not can_create:
                            raise PermissionDenied('Không có quyền cấu hình nguồn của Team này.')
                        revision, synced = back_to_own(connection, target, actor)
                        Audit.objects.create(actor_uuid=actor, action='facebook_source_restored', kind='facebook', object_uuid=connection.pk,
                                             before={'source': 'legacy'}, after={'revision': revision, 'source': target})
                        return Response({'configured': True, 'restored': True, 'revision': revision, 'source': 'own', 'accounts': synced})
                    if not can_rotate:
                        raise PermissionDenied('Không có quyền cấu hình nguồn của Team này.')
                    accounts = legacy_accounts() if source == 'legacy' else []
                    if source == 'legacy' and not accounts:
                        raise ValidationError('Chưa có tài khoản nguồn được cấp.')
                    before = connection.source_revision
                    result = configuration_call('restore', reader_body(source, actor=actor, accounts=accounts))
                    if result.get('source', 'legacy') != source:
                        raise MetaError('invalid_data')
                    adopt_revision(result['revision'], actor, source)
                    synced = None
                    if source != 'legacy':
                        connection.refresh_from_db()
                        synced = mirror(connection, result.get('accounts'), actor)
                    Audit.objects.create(actor_uuid=actor, action='facebook_source_restored', kind='facebook', object_uuid=connection.pk,
                                         before={'revision': before}, after={'revision': result['revision'], 'source': source})
                    return Response({'configured': True, 'restored': True, 'revision': result['revision'],
                                     'source': 'shared' if source == 'legacy' else 'own', 'accounts': synced})
                if not (can_create if mode == 'create' else can_rotate) or source is None:
                    raise PermissionDenied('Không có quyền cấu hình nguồn của Team này.')
                accounts = legacy_accounts() if source == 'legacy' else []
                if source == 'legacy' and not accounts:
                    raise ValidationError('Chưa có tài khoản nguồn được cấp.')
                if action == 'challenge':
                    result = configuration_call('challenge', reader_body(source, actor=actor, accounts=accounts))
                    return Response({**result,'actor':actor,'source':source})
                if action == 'rotate':
                    result = configuration_call('rotate', reader_body(source, actor=actor, envelope=envelope, accounts=accounts))
                    if result.get('source', 'legacy') != source:
                        raise MetaError('invalid_data')
                    listing = result.get('accounts')
                else:
                    result = configuration_call('status', reader_body(source, actor=actor))
                    client = MetaClient(source=source, expected_revision=result['revision'])
                    client.verify_read_only()
                    listing = list(client.pages('me/adaccounts', {'fields':'id,name,currency,timezone_name'}))
                    if source == 'legacy' and not set(accounts).issubset({a.get('id') for a in listing if isinstance(a, dict)}):
                        raise MetaError('permission')
                if mode == 'create':
                    connection = connection or CampaignConnection(team_uuid=team, source_revision='')
                    before = connection.source_id if connection.pk else None
                    if connection.pk:
                        drop_kept_own(connection, actor, keep=source)
                    connection.source_id = source
                    connection.save()
                    Audit.objects.create(actor_uuid=actor, action='facebook_source_created', kind='facebook', object_uuid=connection.pk,
                                         before={'source': before}, after={'source': source})
                elif action == 'rotate' and connection is not None:
                    # Marks that the Team's previous token is now the one the reader kept on this rotation.
                    Audit.objects.create(actor_uuid=actor, action='facebook_source_rotated', kind='facebook', object_uuid=connection.pk,
                                         before={'revision': connection.source_revision}, after={'source': source, 'revision': result['revision']})
                adopt_revision(result['revision'], actor, source)
                synced = None
                if source != 'legacy':
                    connection.refresh_from_db()
                    synced = mirror(connection, listing, actor)
            return Response({'configured':True,'revision':result['revision'],
                             'source':'shared' if source == 'legacy' else 'own','accounts':synced})
        except MetaError as error:
            return Response({'detail':str(error),'code':error.code}, status=409)
