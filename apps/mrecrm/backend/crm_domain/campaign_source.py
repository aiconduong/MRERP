"""ADR-0080 (phase 1): the CPQC source of a Team for the connection screen.

Read-only view of the token identity (Meta user, Developer App, permissions),
the ad accounts the Team counts, their owning Business Manager and whether
each account currently contributes CPQC. Never returns the token or any token
fragment; the fingerprint is a prefix of the HMAC source revision.
"""
import re
import time
from datetime import timedelta
from django.core.cache import cache
from django.db.models import Max
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .campaigns import CampaignView, accounts_in_scope, allowed_team
from .models import CampaignAccount, CampaignConnection, CampaignReset
from .reader_client import MetaClient, MetaError, MESSAGES
from .facebook_tokens import account_source, slots

PREFIX = 'campaign-source-info:v1:'
TTL = 24 * 3600
REFRESH_LOCK = 60
ACCOUNT_STATUS = {1: 'active', 2: 'disabled', 3: 'unsettled', 7: 'pending_review', 9: 'grace_period', 101: 'closed'}


def _snapshot(revision):
    try:
        return cache.get(PREFIX + revision) if revision else None
    except Exception:
        return None


def _valid(result):
    def pair(v):
        return isinstance(v, dict) and isinstance(v.get('id'), str) and re.fullmatch(r'\d{1,40}', v['id']) and isinstance(v.get('name'), str)
    accounts = result.get('accounts')
    return (pair(result.get('identity')) and pair(result.get('app')) and isinstance(result.get('permissions'), list)
            and isinstance(accounts, list) and all(isinstance(a, dict) and isinstance(a.get('id'), str)
            and re.fullmatch(r'act_\d{1,40}', a['id']) and isinstance(a.get('name'), str)
            and (a.get('business') is None or pair(a['business'])) for a in accounts))


def natural(name):
    """EDU2 before EDU10; GD1..GD4 in order (numbers compared as numbers)."""
    return [int(part) if part.isdigit() else part for part in re.split(r'(\d+)', re.sub(r'\s+', '', (name or '').upper()))]


TOKEN_ERRORS = {'token', 'permission', 'not_configured', 'revision'}


def health(connection, accounts, snap):
    """ADR-0080: one readable status for the Team's source, from data CRM already has."""
    from .models import CampaignSchedule
    schedule = CampaignSchedule.objects.select_related('collection').filter(connection=connection).first()
    missing = sum(a['access'] == 'missing_permission' for a in accounts)
    # The last CPQC run may still belong to the token used before the latest "Đổi token":
    # its errors say nothing about the new token (19/11/2026).
    last = schedule.collection if schedule else None
    stale = bool(last and last.source_revision and last.source_revision != connection.source_revision)
    error = schedule.error_code if schedule and not stale else ''
    if not connection.source_revision:
        status = 'not_configured'
    elif error in TOKEN_ERRORS:
        status = 'token_error'
    elif missing:
        status = 'partial'
    elif snap is not None:
        status = 'ok'
    elif stale:
        status = 'new_token'
    elif schedule and schedule.last_success_at and schedule.last_success_at >= timezone.now() - timedelta(hours=26):
        status = 'ok'
    else:
        status = 'unknown'
    return {'status': status, 'schedule_enabled': bool(schedule and schedule.enabled),
            'last_success_at': schedule.last_success_at if schedule else None,
            'last_fetched_at': schedule.last_fetched_at if schedule else None,
            'next_run_at': schedule.next_run_at if schedule and schedule.enabled else None,
            'error_code': error, 'error': MESSAGES.get(error, '') if error else '',
            'missing_permission': missing, 'accounts': len(accounts)}


def _manager(ctx, team):
    return ctx['role'] == 'ceo' or (ctx['role'] == 'leader' and (
        not ctx.get('team_read_access') or team in {t['uuid'] for t in ctx.get('write_teams', ctx['teams'])}))


def _account_rows(ctx, team, connection, snap, snaps=None):
    """`snaps`: ADR-0124 snapshot of each token (slot id -> snapshot); an account is judged by its own token."""
    snaps = snaps if snaps is not None else {None: snap}
    labels = {s.id: f'Token {i + 1}' for i, s in enumerate(slots(connection))}
    rows = list(accounts_in_scope(ctx, team).select_related('token'))
    ids = [a.pk for a in rows]
    fetched = dict(CampaignReset.objects.filter(account_id__in=ids, status__in=['ready', 'complete'])
                   .values('account_id').annotate(at=Max('fetched_at')).values_list('account_id', 'at'))
    recent = timezone.now() - timedelta(days=3)
    failures = {}
    for f in CampaignReset.objects.filter(account_id__in=ids, status='failed', finished_at__gte=recent).select_related('account__connection', 'account__token').order_by('finished_at'):
        if f.source_revision and f.source_revision != account_source(f.account)[1]:
            continue  # read with the previous token: says nothing about the current one
        failures[f.account_id] = (f.error_code, f.finished_at)
    names = {t['uuid']: t.get('name') or t.get('code') for t in ctx['teams']}
    shared = {}
    for account_id, other in (CampaignAccount.objects.filter(account_id__in=[a.account_id for a in rows], available=True)
                              .exclude(connection=connection).values_list('account_id', 'connection__team_uuid')):
        shared.setdefault(account_id, []).append(names.get(str(other), 'Team khác'))
    listings = {k: {a['id']: a for a in (v or {}).get('accounts', [])} for k, v in snaps.items()}
    out = []
    for a in rows:
        own = snaps.get(a.token_id)
        meta = listings.get(a.token_id, {}).get(a.account_id)
        snap = own
        failure = failures.get(a.pk)
        if failure and fetched.get(a.pk) and fetched[a.pk] > failure[1]:
            failure = None  # a later success supersedes an older failure
        if snap is not None:
            access = 'readable' if meta and meta.get('account_status') == 1 else ('inactive' if meta else 'missing_permission')
        else:
            access = 'missing_permission' if failure and failure[0] in {'permission', 'account_permission'} else 'unknown'
        counting = access in {'readable', 'unknown'} and not failure
        out.append({'account_id': a.account_id, 'name': a.name, 'currency': a.currency, 'timezone': a.timezone,
                    'access': access, 'account_status': ACCOUNT_STATUS.get((meta or {}).get('account_status'), None),
                    'business': (meta or {}).get('business'), 'last_fetched_at': fetched.get(a.pk),
                    'error_code': failure[0] if failure else '', 'error': MESSAGES.get(failure[0], '') if failure else '',
                    'cpqc': 'counting' if counting else 'blocked', 'shared_with': sorted(shared.get(a.account_id, [])),
                    'token': labels.get(a.token_id, 'Token 1')})
    return sorted(out, key=lambda a: (natural(a['name']), a['account_id']))


def detail(ctx, team):
    connection = CampaignConnection.objects.filter(team_uuid=team).first()
    manager = _manager(ctx, team)
    if connection is None:
        return {'team': team, 'source': None, 'accounts': [], 'can_refresh': False}
    snap = _snapshot(connection.source_revision)
    team_slots = slots(connection)
    snaps = {s.id: (snap if s.id is None else _snapshot(s.revision)) for s in team_slots}
    accounts = _account_rows(ctx, team, connection, snap, snaps)
    shared = connection.source_id == 'legacy'
    source = {'fingerprint': connection.source_revision[:8] if connection.source_revision else '',
              'checked_at': (snap or {}).get('checked_at'), 'configured': bool(connection.source_revision),
              # ADR-0080 phase 2: shared `legacy` token or the Team's own token.
              'kind': 'shared' if shared else 'own',
              'shared_teams': CampaignConnection.objects.filter(source_id='legacy').count() if shared else 1}
    if snap is not None and ctx['role'] in {'ceo', 'leader'}:
        businesses = {a['business']['id']: a['business'] for a in accounts if a.get('business')}
        source.update(identity=snap['identity'], app=snap['app'], permissions=snap['permissions'],
                      businesses=sorted(businesses.values(), key=lambda b: b['name']))
    # ADR-0097: readable accounts this month's CPQC rule still leaves out (no single rate to reuse).
    from .cpqc_auto import current_policy, outside
    pending = [a.name for a in outside(connection, current_policy(team))] if connection.source_revision else []
    # ADR-0124: one box per token on the screen (Business Manager, identity, accounts, status of each).
    tokens = []
    for i, s in enumerate(team_slots):
        label, own = f'Token {i + 1}', snaps.get(s.id)
        mine = [a for a in accounts if a['token'] == label]
        failed = any(a['error_code'] in TOKEN_ERRORS for a in mine)
        entry = {'id': str(s.id) if s.id else None, 'label': label, 'fingerprint': s.revision[:8] if s.revision else '',
                 'accounts': len(mine), 'checked_at': (own or {}).get('checked_at'),
                 'status': 'token_error' if failed else ('partial' if any(a['access'] == 'missing_permission' for a in mine)
                                                          else 'ok' if own is not None else 'unknown')}
        if own is not None and ctx['role'] in {'ceo', 'leader'}:
            listed = {a['id'] for a in own.get('accounts', [])}
            businesses = {a['business']['id']: a['business'] for a in own.get('accounts', []) if a.get('business')}
            entry.update(identity=own['identity'], app=own['app'], businesses=sorted(businesses.values(), key=lambda b: b['name']),
                         listed=len(listed))
        tokens.append(entry)
    if len(team_slots) > 1 and ctx['role'] in {'ceo', 'leader'}:
        # The Team's Business Managers across every token.
        merged = {b['id']: b for t in tokens for b in t.get('businesses', [])}
        if merged:
            source['businesses'] = sorted(merged.values(), key=lambda b: b['name'])
    return {'team': team, 'source': source, 'accounts': accounts, 'health': health(connection, accounts, snap),
            'policy_pending': pending, 'can_refresh': manager and bool(connection.source_revision), 'tokens': tokens}


class CampaignSourceView(CampaignView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        ctx = request.auth
        if request.query_params.get('team'):
            return Response(detail(ctx, allowed_team(ctx, request.query_params['team'])))
        teams = []
        for t in ctx['teams']:
            data = detail(ctx, t['uuid'])
            src = data['source'] or {}
            teams.append({'team': t['uuid'], 'configured': bool(src.get('configured')),
                          'identity': src.get('identity'), 'accounts': len(data['accounts']),
                          'missing_permission': sum(a['access'] == 'missing_permission' for a in data['accounts']),
                          'checked_at': src.get('checked_at')})
        return Response({'teams': teams})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        ctx = request.auth
        if set(request.data) - {'team', 'action', 'token'} or request.data.get('action') != 'refresh':
            raise ValidationError('Chỉ hỗ trợ kiểm tra lại nguồn.')
        team = allowed_team(ctx, request.data.get('team'))
        if not _manager(ctx, team):
            raise PermissionDenied('Chỉ CEO hoặc Leader của Team được kiểm tra lại nguồn.')
        connection = CampaignConnection.objects.filter(team_uuid=team).first()
        if connection is None or not connection.source_revision:
            raise ValidationError('Team chưa có nguồn CPQC.')
        # ADR-0124: `token` checks one of Token 2…N; without it, Token 1.
        wanted = request.data.get('token')
        if 'token' in request.data and (not isinstance(wanted, str) or not re.fullmatch(r'[0-9a-f-]{36}', wanted)):
            raise ValidationError('Chỉ hỗ trợ kiểm tra lại nguồn.')
        slot = next((x for x in slots(connection) if (str(x.id) if x.id else None) == wanted), None)
        if slot is None:
            raise PermissionDenied('Không có quyền với token này.')
        try:
            if not cache.add(PREFIX + 'lock:' + slot.revision, 1, timeout=REFRESH_LOCK):
                raise ValidationError('Nguồn vừa được kiểm tra. Thử lại sau một phút.')
        except ValidationError:
            raise
        except Exception:
            pass  # cache unavailable: still allow one bounded read
        try:
            result = MetaClient(deadline=time.monotonic() + 300, source=slot.source, expected_revision=slot.revision).call('source-info', {})
        except MetaError as exc:
            return Response({'code': exc.code, 'detail': str(exc)}, status=502 if exc.code != 'revision' else 409)
        if not _valid(result):
            return Response({'code': 'invalid_data', 'detail': MESSAGES['invalid_data']}, status=502)
        snap = {k: result[k] for k in ('identity', 'app', 'permissions', 'accounts')}
        snap['checked_at'] = timezone.now().isoformat()
        if connection.source_id != 'legacy':
            # ADR-0080: a Team's own source follows the token's grants on Meta.
            from django.db import transaction
            from .source_accounts import _lock, mirror
            with transaction.atomic():
                locked = _lock(connection.pk)
                current = next((x for x in slots(locked) if x.id == slot.id), None)
                if current is not None and current.revision == slot.revision and current.source == slot.source:
                    mirror(locked, result['accounts'], ctx['employee_uuid'], slot=current)
        try:
            cache.set(PREFIX + slot.revision, snap, timeout=TTL)
        except Exception:
            pass
        data = detail(ctx, team)
        if slot.id is None and data['source'] is not None and 'identity' not in data['source'] and ctx['role'] in {'ceo', 'leader'}:
            # Cache unavailable: return the fresh read once without persisting it.
            data['source'].update(identity=snap['identity'], app=snap['app'], permissions=snap['permissions'],
                                  checked_at=snap['checked_at'])
        return Response(data)
