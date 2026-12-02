"""Read-only Webcake pull into isolated CRM staging, never business orders."""
import hashlib
import json
import re
import uuid
from contextlib import contextmanager
from datetime import timedelta, timezone as dt_timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request
from .source_guard import build_opener  # ADR-0115: GET only to source hosts

from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema
from drf_spectacular.types import OpenApiTypes
from .automation_context import automation_context
from .identity import NoRedirect
from .models import Audit, WebcakeSourceOrder, WebcakeSyncState, WriteLock

ENDPOINT = 'https://api.webcake.io/api/v1/form_data/all'
FIELDS = {'page_id', 'display_id', 'first_name', 'last_name', 'full_name', 'phone_number', 'address',
          'inserted_at', 'updated_at', 'status', 'payment_status', 'is_draft', 'total_price', 'currency',
          'shipping_fee', 'variations', 'fields', 'p_utm_source', 'p_utm_medium', 'p_utm_campaign',
          'p_utm_content', 'p_utm_term', 'pke_mkter', 'location'}


class SyncError(Exception):
    pass


def load_config():
    c = json.loads(Path(settings.WEBCAKE_SYNC_CONFIG).read_text(encoding='utf-8'))
    if not c.get('enabled'):
        raise SyncError('disabled')
    if not isinstance(c.get('token'), str) or len(c['token']) < 40:
        raise SyncError('invalid_configuration')
    if not re.fullmatch(r'[A-Za-z0-9-]{1,100}', c.get('organization_id', '')):
        raise SyncError('invalid_configuration')
    for key in ('actor_uuid', 'team_uuid'):
        uuid.UUID(c[key])
    return c


def authorize(c):
    # ADR-0108: the Team's Webcake setup keeps working when the person who created it loses CEO/Leader rights.
    from .automation_context import team_automation
    ctx = team_automation(c['actor_uuid'], c['team_uuid'], fetch=automation_context)
    if ctx.get('role') not in {'ceo', 'leader'} or c['team_uuid'] not in {t['uuid'] for t in ctx.get('teams', [])}:
        raise SyncError('permission_denied')
    return ctx


def fetch_page(c, page, until):
    query = urlencode({'page': page, 'limit': 100, 'time': 'date_range', 'status': 'all',
                       'start_time': '1970-01-01T00:00:00.000Z', 'end_time': until.isoformat()})
    request = Request(ENDPOINT + '?' + query, headers={
        'Authorization': 'Bearer ' + c['token'], 'x-org-id': c['organization_id'], 'Accept': 'application/json'})
    try:
        with build_opener(NoRedirect).open(request, timeout=20) as r:
            raw = r.read(8_000_001)
            if len(raw) > 8_000_000:
                raise SyncError('response_too_large')
            data = json.loads(raw)
    except HTTPError as e:
        raise SyncError('auth_required' if e.code in (401, 403) else 'upstream_unavailable') from None
    if not isinstance(data, dict) or data.get('success') is False:
        raise SyncError('invalid_response')
    block = data.get('form_data', {})
    rows, total = block.get('data'), block.get('total_entries')
    if not isinstance(rows, list) or type(total) is not int or total < 0:
        raise SyncError('invalid_response')
    return rows, total


def source_date(value):
    try:
        parsed = parse_datetime(value)
    except (ValueError, TypeError):
        parsed = None
    if parsed is None:
        raise SyncError('invalid_source_date')
    # API date 04:33:24 matched UI 11:33:24 Vietnam. Webhook has a separate contract.
    return parsed.replace(tzinfo=dt_timezone.utc) if timezone.is_naive(parsed) else parsed


def normalize(row, c):
    # ADR-0107: a page-by-page read carries the real workspace; rows stay in the CRM namespace.
    allowed = {c['organization_id'], c.get('webcake_org_id') or c['organization_id']}
    if not isinstance(row, dict) or str(row.get('organization_id')) not in allowed:
        raise SyncError('source_scope_mismatch')
    try:
        sid = uuid.UUID(row['id'])
        amount = None if row.get('total_price') is None else Decimal(str(row['total_price']))
        if amount is not None and (not amount.is_finite() or abs(amount) >= Decimal('1e18') or amount.as_tuple().exponent < -6):
            raise ValueError()
        currency = row.get('currency') or ''
        if not isinstance(currency, str) or len(currency) > 8:
            raise ValueError()
    except (KeyError, ValueError, TypeError, InvalidOperation):
        raise SyncError('invalid_source_order') from None
    details = {k: v for k, v in row.items() if k in FIELDS}
    return sid, dict(display_id=str(row.get('display_id', ''))[:120],
        page_name=str((row.get('page') or {}).get('name', ''))[:500],
        source_created_at=source_date(row.get('inserted_at')),
        source_updated_at=source_date(row.get('updated_at') or row.get('inserted_at')),
        amount=amount, currency=currency, details=details,
        known_test=str(sid) in c.get('test_source_ids', []))


@contextmanager
def exclusive_run():
    # Session advisory lock is released even if process crashes; no long transaction during HTTP.
    locked = True
    if connection.vendor == 'postgresql':
        with connection.cursor() as cur:
            cur.execute('SELECT pg_try_advisory_lock(8465001)')
            locked = cur.fetchone()[0]
    try:
        yield locked
    finally:
        if locked and connection.vendor == 'postgresql':
            with connection.cursor() as cur:
                cur.execute('SELECT pg_advisory_unlock(8465001)')


def sync_once(*, force=False):
    try:
        c = load_config()
    except (OSError, ValueError, KeyError, SyncError):
        return {'state': 'disabled_or_invalid_configuration'}
    revision = hashlib.sha256(json.dumps(c, sort_keys=True).encode()).hexdigest()
    with exclusive_run() as locked:
        if not locked:
            return {'state': 'busy'}
        state, _ = WebcakeSyncState.objects.get_or_create(organization_id=c['organization_id'])
        same = revision == state.credential_revision
        if same and state.state == 'auth_required':
            return {'state': 'auth_required'}
        if same and not force and state.next_run_at and state.next_run_at > timezone.now():
            return {'state': 'waiting'}
        state.credential_revision = revision
        try:
            authorize(c)
            until = timezone.now()
            received, expected = {}, None
            for page in range(1, 101):
                if load_config() != c:
                    raise SyncError('configuration_changed')
                rows, total = fetch_page(c, page, until)
                if expected is None:
                    expected = total
                if total != expected:
                    raise SyncError('source_changed_during_scan')
                for row in rows:
                    sid, values = normalize(row, c)
                    if sid in received:
                        raise SyncError('duplicate_page')
                    received[sid] = values
                if len(received) == expected:
                    break
                if not rows or len(received) > expected:
                    raise SyncError('incomplete_scan')
            else:
                raise SyncError('page_limit')
            ctx = authorize(c)
            if load_config() != c:
                raise SyncError('configuration_changed')
            with transaction.atomic():
                WriteLock.objects.get_or_create(pk=2)
                WriteLock.objects.select_for_update().get(pk=2)
                for sid, values in received.items():
                    old = WebcakeSourceOrder.objects.filter(organization_id=c['organization_id'], source_id=sid).first()
                    if old is None and values['details'].get('page_id') and values['display_id']:
                        identities = list(WebcakeSourceOrder.objects.filter(organization_id=c['organization_id'],
                            display_id=values['display_id'],details__page_id=values['details']['page_id']))
                        if len(identities)>1:
                            raise SyncError('ambiguous_order_identity')
                        if identities:
                            old=identities[0]
                            sid=old.source_id  # Preserve the canonical ledger identity across transports.
                    if old and old.source_updated_at > values['source_updated_at']:
                        continue
                    if old and old.details.get('verified_form_submission') and old.source_created_at==values['source_created_at']:
                        same_person=all(str(old.details.get(k) or '').strip()==str(values['details'].get(k) or '').strip() for k in ('full_name','phone_number'))
                        if same_person:
                            values['details']['inserted_at']=old.details.get('inserted_at')
                            values['details']['verified_form_submission']=True
                    values['known_test'] = values['known_test'] or bool(old and old.known_test)
                    WebcakeSourceOrder.objects.update_or_create(organization_id=c['organization_id'], source_id=sid,
                        defaults={**values, 'last_seen_at': until})
                from .webcake_pilot import apply_pilot
                apply_pilot(c, received, ctx)
                from .webcake_reporting import publish_orders
                publish_orders(c, ctx)
                state.state, state.error_code, state.failures = 'ready', '', 0
                state.last_success_at, state.source_count = timezone.now(), expected
                state.next_run_at = timezone.now() + timedelta(minutes=5)
                state.save()
                Audit.objects.create(actor_uuid=c['actor_uuid'], action='webcake_sync.completed', kind='webcake_sync',
                    object_uuid=uuid.uuid5(uuid.NAMESPACE_URL, 'webcake:' + c['organization_id']), before={}, after={'count': expected, 'test': True})
        except Exception as exc:
            # Never log raw HTTP exception, credentials, response body or customer information.
            code = str(exc) if isinstance(exc, SyncError) else 'sync_unavailable'
            state.failures += 1
            state.state = 'auth_required' if code == 'auth_required' else 'retry_wait'
            state.error_code = code
            state.next_run_at = None if code == 'auth_required' else timezone.now() + timedelta(seconds=min(3600, 60 * 2 ** min(state.failures, 6)))
            state.save()
        return {'state': state.state, 'count': state.source_count, 'error_code': state.error_code}


class WebcakeSyncResultView(APIView):
    http_method_names = ['get']

    @extend_schema(responses=OpenApiTypes.OBJECT, description="CEO only; isolated Webcake staging metadata; no PII or secrets.")
    def get(self, request):
        if request.auth.get('role') != 'ceo':
            raise PermissionDenied()
        try:
            page = int(request.query_params.get('page', 1))
            if page < 1:
                raise ValueError()
        except ValueError:
            raise ValidationError({'code': 'invalid_page'}) from None
        rows = WebcakeSourceOrder.objects.order_by('-source_created_at', '-id')
        columns = ['source_id', 'display_id', 'page_name', 'source_created_at', 'source_updated_at', 'amount', 'currency', 'known_test']
        return Response({'test': True, 'count': rows.count(), 'page': page,
            'connections': list(WebcakeSyncState.objects.values('state', 'last_success_at', 'next_run_at', 'error_code', 'source_count')),
            'orders': list(rows.values(*columns)[(page-1)*50:page*50])}, headers={'Cache-Control': 'no-store'})
