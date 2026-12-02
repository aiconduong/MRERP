from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Isolated, durable Webcake pilot inbox. Never writes business orders/reports."""
import hashlib
import hmac
import json
import logging
import re
import uuid
from datetime import timedelta, timezone as datetime_timezone
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from celery import shared_task
from django.conf import settings
from django.db import transaction
from django.db.models import Sum, Count
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView
from .automation_context import automation_context
from .models import Audit, WebcakeTestReceipt, WriteLock
from .company_orders import phone, digest

ZONE = ZoneInfo('Asia/Ho_Chi_Minh')
RULE_VERSION = 2
logger = logging.getLogger(__name__)


def config():
    try:
        c = json.loads(Path(settings.WEBCAKE_TEST_CONFIG).read_text(encoding='utf-8'))
        amount = Decimal(c['amount'])
        if not c.get('enabled') or len(c.get('token', '')) < 40 or c['currency'] != 'VND' or not amount.is_finite() or amount <= 0:
            raise ValueError()
        return c
    except (OSError, ValueError, KeyError, TypeError):
        raise AuthenticationFailed('Kết nối thử chưa bật.') from None


def audit(row, actor, action, before=None, **after):
    Audit.objects.create(actor_uuid=actor, action='webcake_test.' + action, kind='webcake_test',
                         object_uuid=row.uuid, before=before or {}, after=after)


def normalize(data, c, *, check_window=True):
    if not isinstance(data, dict):
        raise ValidationError({'code': 'invalid_body'})
    # Unused default/custom fields do not define order identity. Never trust prices/owners from clients.
    fields = {'display_id', 'inserted_at', 'location', 'status', 'full_name', 'phone_number'}
    d = {k: v for k, v in data.items() if k in fields}
    if type(d.get('display_id')) is int and d['display_id'] >= 0:
        d['display_id'] = str(d['display_id'])
    if any(not isinstance(v, str) or len(v) > 1500 for v in d.values()):
        raise ValidationError({'code': 'invalid_field_type'})
    sid = d.get('display_id', '').strip()
    number = phone(d.get('phone_number'))
    if not sid or len(sid) > 120 or not number.isdigit() or not 6 <= len(number) <= 20 or not d.get('full_name', '').strip():
        raise ValidationError({'code': 'required_fields'})
    status = d.get('status', '').strip()
    if len(status) > 120:
        raise ValidationError({'code': 'invalid_status'})
    loc = urlsplit(d.get('location', ''))
    expected = urlsplit(c['location'])
    if loc.scheme != 'https' or loc.netloc != expected.netloc or loc.path.rstrip('/') != expected.path.rstrip('/'):
        raise ValidationError({'code': 'wrong_page'})
    try:
        placed = parse_datetime(d.get('inserted_at', ''))
    except ValueError:
        placed = None
    if placed is None:
        raise ValidationError({'code': 'invalid_date'})
    if timezone.is_naive(placed):
        placed = placed.replace(tzinfo=ZONE)
    if check_window and (placed > timezone.now() + timedelta(minutes=5) or placed < timezone.now() - timedelta(days=7)):
        raise ValidationError({'code': 'date_outside_pilot'})
    # Webhook credential rotation must not change order identity / duplicate detection.
    identity_key = hashlib.sha256(('webcake-test-identity:' + settings.SECRET_KEY).encode()).digest()
    number_hash = hmac.new(identity_key, number.encode(), hashlib.sha256).hexdigest()
    business_hash = digest({'id': sid, 'placed': placed.astimezone(datetime_timezone.utc).isoformat(), 'phone': number_hash,
                            'name': d['full_name'].strip(), 'page': c['page_id']})
    # Retain the previous algorithm only to recover pre-migration receipts from an exact retry.
    legacy = {k: v for k, v in data.items() if k != 'email'}
    legacy['display_id'] = d['display_id']
    return sid, status, placed.astimezone(ZONE).date(), number_hash, business_hash, digest(legacy)


def form_evidence(c, status):
    # This server-side declaration must come from inspected Webcake configuration/payload evidence.
    contract = c.get('verified_form_contract', {})
    return {'completed': contract.get('event') == 'form_completed' and status.casefold() in contract.get('accepted_statuses', []),
            'contract_version': contract.get('version', ''), 'actor_uuid': c['actor_uuid']}


def result(row, duplicate=False):
    return {'test': True, 'receipt_id': str(row.pk), 'received': True, 'duplicate': duplicate,
            'state': row.state, 'reason': row.reason, 'trace_id': row.last_trace_id}


def process_receipt(receipt_id, *, force=False):
    c = config()
    with transaction.atomic():
        # One lock also serializes same-phone review checks; no remote money increments.
        WriteLock.objects.select_for_update().get(pk=2)
        row = WebcakeTestReceipt.objects.select_for_update().get(pk=receipt_id)
        if row.state == 'accepted' or row.reason == 'content_conflict':
            return row
        if not force and (not row.next_attempt_at or row.next_attempt_at > timezone.now()):
            return row
        before = {'state': row.state, 'reason': row.reason}
        row.next_attempt_at = None
        row.rule_version = RULE_VERSION
        actor = row.evidence.get('actor_uuid', c['actor_uuid'])
        if (row.page_id != c['page_id'] or str(row.employee_uuid) != c['employee_uuid'] or
                str(row.team_uuid) != c['team_uuid'] or actor != c['actor_uuid']):
            row.reason = 'configuration_changed'
        elif not row.business_hash:
            row.reason = 'legacy_evidence_missing'
        elif 'draft' in row.source_status.casefold():
            row.state, row.reason = 'excluded', 'draft_form'
        elif not form_evidence(c, row.source_status)['completed']:
            row.reason = 'unknown_source_status'
        else:
            row.evidence = form_evidence(c, row.source_status)
            row.attempts += 1
            try:
                ctx = automation_context(actor, c['team_uuid'])
            except HTTPError as exc:
                ctx = None
                row.reason = 'permission_denied' if exc.code in (401, 403) else 'erp_unavailable'
            except ValueError:
                ctx = None
                row.reason = 'permission_denied'
            except Exception:
                ctx = None
                row.reason = 'erp_unavailable'
            if ctx is not None:
                valid = ctx.get('role') in {'ceo', 'leader'} and any(
                    e['uuid'] == str(row.employee_uuid) and e['team_uuid'] == str(row.team_uuid)
                    for e in ctx.get('employees', []))
                if not valid:
                    row.reason = 'permission_denied'
                elif WebcakeTestReceipt.objects.filter(page_id=row.page_id, phone_hash=row.phone_hash,
                        date=row.date, state='accepted').exclude(pk=row.pk).exists():
                    row.reason = 'suspected_duplicate'
                else:
                    row.state, row.reason = 'accepted', 'form_completed'
            if row.reason == 'erp_unavailable':
                if row.attempts < 5:
                    row.next_attempt_at = timezone.now() + timedelta(seconds=[30, 120, 300, 900][row.attempts - 1])
                else:
                    row.reason = 'retry_exhausted'
        row.save()
        audit(row, actor, 'processed', before, state=row.state, reason=row.reason, rule_version=RULE_VERSION)
        return row


@shared_task(name='crm_domain.process_webcake_receipts', ignore_result=True)
def process_webcake_receipts():
    # DB outbox scan recovers after broker/worker restarts. No need for webhook enqueue to succeed.
    ids = list(WebcakeTestReceipt.objects.filter(state='pending', next_attempt_at__lte=timezone.now())
               .order_by('next_attempt_at').values_list('pk', flat=True)[:20])
    for pk in ids:
        try:
            process_receipt(pk)
        except AuthenticationFailed:
            break  # Pilot disabled; leave receipts intact.
    return {'checked': len(ids)}


class TestWebhookAuth(BaseAuthentication):
    def authenticate_header(self, request):
        return 'Bearer'

    def authenticate(self, request):
        from .webcake_connections import authenticated_config
        c = authenticated_config(config(), request.headers.get('Authorization', ''))
        return SimpleNamespace(is_authenticated=True), c


class WebcakeTestReceiveView(APIView):
    authentication_classes = [TestWebhookAuth]
    # ADR-0109: LadiPage may post form-urlencoded; Webcake posts JSON.
    parser_classes = [JSONParser, FormParser]
    http_method_names = ['post']

    def finalize_response(self, request, response, *args, **kwargs):
        # ADR-0105: Webcake does not resend after a 4xx, so keep a summary of every refused delivery.
        if request.method == 'POST' and 400 <= getattr(response, 'status_code', 0) < 500:
            from .webcake_rejections import record_backend
            data = getattr(response, 'data', None)
            code = ''
            if isinstance(data, dict):
                raw = data.get('code', data.get('detail', ''))
                code = getattr(raw, 'code', '') or (raw[0] if isinstance(raw, list) and raw else raw)
            record_backend(request, response.status_code, str(code))
        return super().finalize_response(request, response, *args, **kwargs)

    @extend_schema(request=OpenApiTypes.OBJECT, responses={200: OpenApiTypes.OBJECT, 201: OpenApiTypes.OBJECT})
    def post(self, request):
        if len(request.body) > 16384:
            raise ValidationError({'code': 'body_too_large'})
        c = request.auth
        from . import ladipage
        if ladipage.is_ladipage(request.data):
            # ADR-0109: a LadiPage form delivery on the same URL and Team key becomes a Webcake-shaped order.
            if not (c.get('report_webhook', {}).get('enabled') and c.get('dynamic_webhook_connections') is True):
                raise ValidationError({'code': 'ladipage_requires_team_key'})
            converted, error = ladipage.to_webcake(request.data)
            if error:
                raise ValidationError({'code': error})
            from .webcake_webhook import receive
            return receive(request, c, converted)
        if c.get('report_webhook', {}).get('enabled'):
            from .webcake_webhook import receive
            return receive(request, c)
        sid, status, day, phone_hash, business_hash, fingerprint = normalize(request.data, c)
        trace = request.headers.get('X-Request-ID', '')
        if not re.fullmatch(r'[a-zA-Z0-9-]{1,64}', trace):
            trace = uuid.uuid4().hex
        with transaction.atomic():
            WriteLock.objects.select_for_update().get(pk=2)
            row = WebcakeTestReceipt.objects.filter(page_id=c['page_id'], source_id=sid).first()
            duplicate = row is not None
            if row is None:
                row = WebcakeTestReceipt(page_id=c['page_id'], source_id=sid, payload_hash=fingerprint,
                    business_hash=business_hash, phone_hash=phone_hash, employee_uuid=c['employee_uuid'],
                    team_uuid=c['team_uuid'], date=day, state='pending', amount=Decimal(c['amount']))
            else:
                row.receive_count += 1
            row.last_received_at = timezone.now()
            row.last_trace_id = trace
            conflict = duplicate and ((row.business_hash and row.business_hash != business_hash) or
                        (not row.business_hash and row.payload_hash != fingerprint))
            # A previously accepted order cannot be silently revoked by a later conflicting status.
            conflict = conflict or (duplicate and row.state == 'accepted' and
                                    status != row.source_status and not form_evidence(c, status)['completed'])
            if conflict:
                row.reason, row.next_attempt_at = 'content_conflict', None
                row.save()
                audit(row, c['actor_uuid'], 'conflict', source_status=status, trace_id=trace)
            else:
                if not row.business_hash:
                    row.phone_hash = phone_hash  # Exact legacy retry upgrades the old token-derived hash.
                row.business_hash, row.payload_hash, row.source_status = business_hash, fingerprint, status
                if row.evidence.get('pull_source'):
                    row.evidence['last_webhook_contract'] = form_evidence(c, status)
                else:
                    row.evidence = form_evidence(c, status)
                if row.state != 'accepted' and row.reason != 'content_conflict':
                    # Only newly received/changed evidence is queued. An identical retry cannot reset the retry budget.
                    if not duplicate or row.reason == 'legacy_evidence_missing' or row.reason in {'unknown_source_status', 'draft_form'}:
                        row.state, row.reason = 'pending', 'received'
                        row.next_attempt_at = timezone.now()
                row.save()
                audit(row, c['actor_uuid'], 'received', source_status=status, state=row.state, trace_id=trace, duplicate=duplicate)
        logger.info('webcake_test_received trace=%s receipt=%s duplicate=%s state=%s reason=%s',
                    trace, row.pk, duplicate, row.state, row.reason)
        return Response(result(row, duplicate), status=200 if duplicate else 201,
                        headers={'X-Request-ID': trace})


def scoped_config(ctx, *, manage=False):
    c = config()
    roles = {'ceo', 'leader'} if manage else {'ceo', 'leader', 'accountant'}
    if ctx.get('role') not in roles or c['team_uuid'] not in {t['uuid'] for t in ctx.get('teams', [])}:
        raise PermissionDenied()
    return c


class WebcakeTestResultView(APIView):
    http_method_names = ['get']

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        c = scoped_config(request.auth)
        rows = WebcakeTestReceipt.objects.filter(page_id=c['page_id'], team_uuid=c['team_uuid'],
            employee_uuid=c['employee_uuid'], received_at__gte=timezone.now()-timedelta(days=7))
        accepted = rows.filter(state='accepted')
        try:
            page = max(1, int(request.query_params.get('page', 1)))
        except ValueError:
            raise ValidationError({'code': 'invalid_page'})
        totals = accepted.aggregate(sales=Sum('amount'), order_count=Count('pk'))
        return Response({'test': True, 'employee_code': c['employee_code'], 'currency': c['currency'],
            'order_count': totals['order_count'],
            'accepted': accepted.count(), 'pending': rows.filter(state='pending').count(), 'excluded': rows.filter(state='excluded').count(),
            'sales': str(totals['sales'] or Decimal('0')),
            'days': list(accepted.values('date').annotate(sales=Sum('amount'), order_count=Count('pk')).order_by('date')),
            'count': rows.count(), 'page': page, 'receipts': [dict(result(r), source_id=r.source_id,
                source_status=r.source_status, receive_count=r.receive_count, last_received_at=r.last_received_at,
                pull_count=r.evidence.get('pull_count', 0), last_pulled_at=r.evidence.get('pulled_at'),
                source_uuid=r.evidence.get('pull_source', {}).get('source_uuid'), price_source=r.evidence.get('price_source'),
                contribution=str(r.amount if r.state == 'accepted' else Decimal('0')), next_attempt_at=r.next_attempt_at)
                for r in rows.order_by('-received_at')[(page-1)*50:page*50]]}, headers={'Cache-Control': 'no-store'})


class WebcakeTestReprocessView(APIView):
    http_method_names = ['post']

    @extend_schema(request=None, responses=OpenApiTypes.OBJECT)
    def post(self, request, uuid):
        c = scoped_config(request.auth, manage=True)
        row = get_object_or_404(WebcakeTestReceipt, pk=uuid, page_id=c['page_id'], team_uuid=c['team_uuid'], employee_uuid=c['employee_uuid'])
        with transaction.atomic():
            row = WebcakeTestReceipt.objects.select_for_update().get(pk=row.pk)
            audit(row, request.auth['employee_uuid'], 'reprocess_requested', reason=row.reason)
            # A bounded fresh retry budget, only via an authorized explicit action.
            row.attempts = 0
            row.save(update_fields=['attempts'])
        return Response(result(process_receipt(row.pk, force=True)))
