"""ADR-0107 (26/11): CRM reads the orders of every page of a Team's Webcake workspace.

The Leader types the real workspace and a read key once ("Cấu hình kết nối → Cấu hình chung"); no page has to
be connected by hand. Every 10 minutes the history worker starts a page-by-page history run (same checks,
locks and webhook rules as "Lấy đơn lịch sử"). Only pages whose Webcake submission count changed are read.
Orders keep the Team's existing CRM namespace (the organization of its webhook key), so an order that
already arrived by webhook is never counted twice.
"""
import hashlib
import json
import os
import re
import tempfile
import uuid
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Audit, WebcakeEmployeeConnection, WebcakeHistoryRun, WebcakeWorkspaceSweep

EVERY = timedelta(minutes=10)
OVERLAP = timedelta(minutes=30)
SETTLE = timedelta(minutes=30)  # 26/11: let the webhook arrive first; both use the same identity lock
STARTED = 'webcake_sweep.started'
FINISHED = 'webcake_sweep.finished'
ORG = re.compile(r'[A-Za-z0-9-]{1,100}')


def key_dir():
    return Path(getattr(settings, 'WEBCAKE_SWEEP_KEYS_DIR', '/run/webcake-sweep-keys'))


def key_path(team):
    return key_dir() / f'{uuid.UUID(str(team))}.json'


def save_key(team, token):
    path = key_path(team)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix='.key-')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump({'token': token}, f)
            f.flush(); os.fsync(f.fileno())
        os.chmod(temporary, 0o600)
        # The backend may run as root while the history worker reads as the folder owner (1001 on the VPS).
        folder = os.stat(path.parent)
        if hasattr(os, 'geteuid') and os.geteuid() == 0 and (folder.st_uid, folder.st_gid) != (0, 0):
            os.chown(temporary, folder.st_uid, folder.st_gid)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def read_key(team):
    try:
        token = json.loads(key_path(team).read_text(encoding='utf-8'))['token']
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return token if isinstance(token, str) and 40 <= len(token) <= 4096 else None


def namespace(team):
    """The CRM organization the Team's webhook orders are recorded under (dedup key)."""
    orgs = set(WebcakeEmployeeConnection.objects.filter(team_uuid=team, enabled=True)
               .values_list('organization_id', flat=True))
    if len(orgs) == 1:
        return next(iter(orgs))
    receivers = set(WebcakeEmployeeConnection.objects.filter(team_uuid=team, enabled=True, employee_uuid__isnull=True)
                    .values_list('organization_id', flat=True))
    return next(iter(receivers)) if len(receivers) == 1 else None


def sweep_config(team):
    """History credential of a Team configured on screen; None falls back to the old operator file."""
    row = WebcakeWorkspaceSweep.objects.filter(pk=team).first()
    if not row:
        return None
    token, ns = read_key(team), namespace(team)
    if not token or not ns:
        return None
    return {'team_uuid': str(team), 'organization_id': ns, 'webcake_org_id': row.webcake_org_id, 'token': token,
            'enabled': True, 'test_source_ids': [], 'test_page_ids': [], 'mode': 'pages'}


def actor_for(row):
    from .webcake_reconcile import team_actor
    return team_actor(str(row.team_uuid)) or (str(row.updated_by) if row.updated_by else None)


def _record(row, run, now):
    """Fold a finished automatic run back into the Team status (once)."""
    if Audit.objects.filter(action=FINISHED, object_uuid=run.pk).exists():
        return
    if run.state == 'done':
        counts = dict(row.page_counts or {})
        counts.update(run.page_seen or {})
        from .models import WebcakeWebhookInbox
        from .webcake_history import ZONE
        added = WebcakeWebhookInbox.objects.filter(last_trace_id='history-' + str(run.pk)).count()
        today = now.astimezone(ZONE).date()
        row.orders_added = (row.orders_added if row.orders_added_on == today else 0) + added
        row.orders_added_on = today
        row.page_counts, row.last_until, row.last_ok_at = counts, run.until, now
        row.pages_seen, row.last_error = len(run.page_seen or {}), ''
    else:
        row.last_error = run.error_code or 'history_unavailable'
    row.save()
    Audit.objects.create(actor_uuid=run.actor_uuid, action=FINISHED, kind='webcake_history', object_uuid=run.pk,
                         after={'team_uuid': str(row.team_uuid), 'state': run.state, 'error_code': run.error_code})


def auto_sweep(now=None):
    """One scheduler step for every Team with "Tự đọc đơn" on. Returns True when it did something."""
    from .webcake_history import OPEN, ZONE, history_config, revision
    from .webcake_sync import SyncError
    if os.getenv('WEBCAKE_SWEEP_DISABLED', '0') == '1':
        return False  # emergency switch: back to manual "Lấy về CRM" without a new image
    now = now or timezone.now()
    worked = False
    for row in WebcakeWorkspaceSweep.objects.filter(enabled=True):
        team = str(row.team_uuid)
        mine = Audit.objects.filter(action=STARTED, after__team_uuid=team).values_list('object_uuid', flat=True)
        for run in WebcakeHistoryRun.objects.filter(team_uuid=team, state='ready', pk__in=mine):
            run.state = 'importing'
            run.save(update_fields=['state', 'updated_at'])
            worked = True
        for run in WebcakeHistoryRun.objects.filter(team_uuid=team, state__in=['done', 'failed'], pk__in=mine):
            _record(row, run, now)
        if WebcakeHistoryRun.objects.filter(team_uuid=team, state__in=OPEN).exists():
            continue
        last = Audit.objects.filter(action=STARTED, after__team_uuid=team).order_by('-created_at').first()
        if last and now - last.created_at < EVERY:
            continue
        actor = actor_for(row)
        try:
            c = history_config(team)
        except SyncError:
            continue
        if not actor or c.get('mode') != 'pages':
            continue
        # First read: today only (VN), so days already reported do not change by themselves.
        day_start = now.astimezone(ZONE).replace(hour=0, minute=0, second=0, microsecond=0)
        start = (row.last_until - OVERLAP) if row.last_until else min(day_start, now - timedelta(hours=2))
        run = WebcakeHistoryRun.objects.create(
            team_uuid=team, actor_uuid=actor, organization_id=c['organization_id'],
            date_from=start.astimezone(ZONE).date(), until=now - SETTLE, credential_revision=revision(c),
            page_counts=dict(row.page_counts or {}))
        Audit.objects.create(actor_uuid=actor, action=STARTED, kind='webcake_history', object_uuid=run.pk,
                             after={'team_uuid': team, 'date_from': str(run.date_from)})
        worked = True
    return worked


def status(team):
    row = WebcakeWorkspaceSweep.objects.filter(pk=team).first()
    if not row:
        return {'configured': False, 'enabled': False, 'webcake_org_id': '', 'key_hint': '', 'state': 'off'}
    from .webcake_history import OPEN
    mine = Audit.objects.filter(action=STARTED, after__team_uuid=team).values_list('object_uuid', flat=True)
    run = WebcakeHistoryRun.objects.filter(team_uuid=team, pk__in=mine).order_by('-created_at').first()
    key = bool(read_key(team))
    if not row.enabled:
        state = 'off'
    elif not key or row.last_error == 'auth_required':
        state = 'key_expired' if row.key_hint else 'no_key'
    elif run and run.state in OPEN:
        state = 'running'
    elif row.last_error:
        state = 'error'
    else:
        state = 'ok'
    from .webcake_history import ZONE
    today = timezone.now().astimezone(ZONE).date()
    return {'configured': True, 'enabled': row.enabled, 'webcake_org_id': row.webcake_org_id,
            'key_hint': row.key_hint, 'key_saved_at': row.key_saved_at, 'state': state,
            'pages_seen': row.pages_seen, 'last_ok_at': row.last_ok_at, 'last_error': row.last_error,
            'orders_added_today': row.orders_added if row.orders_added_on == today else 0,
            'progress': {'pages_done': run.page_cursor, 'pages_total': len(run.page_ids)} if run and run.state in OPEN else None}


class SweepInput(serializers.Serializer):
    team_uuid = serializers.UUIDField()
    webcake_org_id = serializers.CharField(max_length=100)
    token = serializers.CharField(required=False, allow_blank=True, max_length=4096, trim_whitespace=True)
    enabled = serializers.BooleanField()

    def validate_webcake_org_id(self, value):
        value = value.strip()
        if not ORG.fullmatch(value):
            raise serializers.ValidationError('Mã workspace Webcake không hợp lệ.')
        return value

    def validate_token(self, value):
        if value and (len(value) < 40 or re.search(r'\s', value)):
            raise serializers.ValidationError('Khóa đọc không hợp lệ.')
        return value


class WebcakeSweepView(APIView):
    @extend_schema(parameters=[OpenApiParameter('team', OpenApiTypes.UUID, required=True)], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        from .webcake_manage import require_connections
        from .webcake_teams import require_team
        require_connections(request.auth)
        team = request.query_params.get('team')
        require_team(request.auth, team)
        return Response(status(team), headers={'Cache-Control': 'no-store'})

    @extend_schema(request=SweepInput, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def put(self, request):
        from .webcake_manage import require_connections
        from .webcake_teams import require_team
        require_connections(request.auth)
        s = SweepInput(data=request.data)
        s.is_valid(raise_exception=True)
        team = str(s.validated_data['team_uuid'])
        require_team(request.auth, team, True)
        if not namespace(team):
            raise ValidationError('Team chưa có kết nối Webcake (khóa Team). Tạo Cấu hình API trước.')
        row = WebcakeWorkspaceSweep.objects.select_for_update().filter(pk=team).first() or WebcakeWorkspaceSweep(team_uuid=team)
        before = {'webcake_org_id': row.webcake_org_id, 'enabled': row.enabled, 'key_hint': row.key_hint}
        token = s.validated_data.get('token') or ''
        if row.webcake_org_id and row.webcake_org_id != s.validated_data['webcake_org_id']:
            row.page_counts, row.last_until, row.pages_seen = {}, None, 0  # another workspace: read from scratch
        row.webcake_org_id = s.validated_data['webcake_org_id']
        row.enabled = s.validated_data['enabled']
        if token:
            save_key(team, token)
            row.key_hint, row.key_saved_at = token[-4:], timezone.now()
            row.key_revision = hashlib.sha256(token.encode()).hexdigest()
            if row.last_error == 'auth_required':
                row.last_error = ''
        if row.enabled and not read_key(team):
            raise ValidationError('Dán khóa đọc trước khi bật Tự đọc đơn.')
        row.updated_by = request.auth.get('employee_uuid')
        row.save()
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='webcake_sweep.updated', kind='webcake',
                             object_uuid=team, before=before,
                             after={'webcake_org_id': row.webcake_org_id, 'enabled': row.enabled,
                                    'key_hint': row.key_hint, 'key_changed': bool(token)})
        return Response(status(team), headers={'Cache-Control': 'no-store'})
