from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Local employee provisioning; secrets never appear in list/status responses."""
import json
import os
import secrets
import tempfile
from datetime import date, datetime, time
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Audit, SheetDay, WebcakeEmployeeConnection, WebcakeReportBinding
from .webcake_blacklist import lock
from .webcake_dynamic import key_digest
from .webcake_team_mapping import team_policy
from .webcake_test import config

ZONE = ZoneInfo('Asia/Ho_Chi_Minh')
# Source -> outgoing field. No page-specific fields or owner values.
FIELDS = ['display_id', 'inserted_at', 'location', 'status', 'full_name',
          'phone_number', 'total_price', 'shipping_fee', 'page_id', 'page_name',
          'is_draft', 'fields', 'variations', 'currency', 'product']
# Webcake "Trường tùy chỉnh JSON" (user 27/11): the body is a template; a quoted {{x}} is sent as text, an unquoted one
# keeps the value's own type. Objects stay unquoted; the receiver also accepts them as text
# (webcake_webhook.from_json_template).
OBJECT_FIELDS = {'fields', 'variations'}


def json_template(fields=FIELDS):
    rows = [f'  "{f}": {{{{{f}}}}}' if f in OBJECT_FIELDS else f'  "{f}": "{{{{{f}}}}}"' for f in fields]
    return '{\n' + ',\n'.join(rows) + '\n}'


def runtime():
    c = config()
    if not c.get('dynamic_webhook_connections') or not c.get('report_webhook', {}).get('enabled'):
        raise ValidationError('Kết nối Webcake chưa bật trên máy chủ.')
    url = c.get('webhook_public_url', '')
    p = urlsplit(url)
    if p.scheme != 'https' or not p.hostname or p.username or p.password or p.query or p.fragment or p.path != '/api/v1/crm/webcake-test/receive/':
        raise ValidationError('Chưa cấu hình URL webhook HTTPS hiện hành. Liên hệ quản trị.')
    return c, url


def people(ctx):
    if ctx.get('role') not in {'ceo', 'leader', 'ads'}:
        raise PermissionDenied('Chỉ CEO, Leader và nhân sự Ads được dùng cấu hình kết nối.')
    teams = {t['uuid'] for t in ctx.get('write_teams' if ctx.get('team_read_access') else 'teams', [])}
    result = []
    for e in ctx.get('employees', []):
        if e['team_uuid'] not in teams or not e.get('webcake_eligible', False):
            continue
        if ctx['role'] == 'ads' and e['uuid'] != ctx['employee_uuid']:
            continue
        # ADR-0108: a Team without a price file reads orders with the generic rule, so its people are listed too.
        policy = team_policy(e['team_uuid'])
        if policy is None or policy.get('profile') == 'books_php_v1':
            result.append(e)
    return result


def secret_path(row):
    root = os.environ.get('WEBCAKE_CONNECTION_KEYS_DIR', '')
    if not root:
        raise ValidationError('Chưa cấu hình nơi lưu khóa kết nối.')
    return Path(root) / (str(row.pk) + '.json')


def save_secret(row, value):
    path = secret_path(row)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix='.key-')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump({'token': value}, f)
            f.flush(); os.fsync(f.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary): os.unlink(temporary)


def read_secret(row, c, *, include_deleted=False):
    from .webcake_configuration_state import state
    if not include_deleted and state(row, 'personal').get('deleted_at'):
        raise ValidationError('Cấu hình API đã bị xóa. Không tự cấp lại khóa cũ.')
    try:
        value = json.loads(secret_path(row).read_text(encoding='utf-8'))['token']
    except (OSError, ValueError, KeyError):
        # Preserve the pilot credential; never rotate an existing connection on read.
        candidates = [c.get('token', '')] + [a.get('token', '') for a in c.get('webhook_connections', [])]
        value = next((s for s in candidates if key_digest(s) == row.key_digest), '')
    if not isinstance(value, str) or len(value) < 40 or key_digest(value) != row.key_digest:
        raise ValidationError('Không đọc được khóa hiện tại. Chưa thay khóa; liên hệ quản trị.')
    return value


class SetupInput(serializers.Serializer):
    action = serializers.ChoiceField(choices=['create', 'configuration'])
    employee_uuid = serializers.UUIDField()
    date_from = serializers.DateField(required=False)


class WebcakeSetupView(APIView):
    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response['Cache-Control'] = 'no-store, private'
        response['Pragma'] = 'no-cache'
        return response

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        eligible = people(request.auth)
        c, url = runtime()
        org = c['report_webhook']['organization_id']
        from .campaign_identity import report_display_references
        labels = report_display_references(eligible)
        rows = []
        for e in eligible:
            links = list(WebcakeEmployeeConnection.objects.filter(organization_id=org, employee_uuid=e['uuid']))
            row = links[0] if len(links) == 1 else None
            rows.append({**e, 'source_code': labels[e['uuid']]['code'],
                'connection_id': str(row.pk) if row else None,
                'state': 'conflict' if len(links)>1 or (row and str(row.team_uuid)!=e['team_uuid']) else 'disabled' if row and not row.enabled else 'ready' if row else 'unconfigured',
                'date_from': row.policy.get('report_binding', {}).get('date_from') if row else None,
                'pages': row.webcakeconnectedpage_set.count() if row else 0})
        return Response({'results': rows, 'can_create': request.auth['role'] in {'ceo','leader'},
                         'today': timezone.now().astimezone(ZONE).date(), 'endpoint': url})

    @extend_schema(request=SetupInput, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request):
        data = SetupInput(data=request.data); data.is_valid(raise_exception=True)
        b = data.validated_data
        e = next((e for e in people(request.auth) if e['uuid'] == str(b['employee_uuid'])), None)
        if not e: raise PermissionDenied('Nhân sự không hợp lệ hoặc ngoài phạm vi Team được cấp.')
        if b['action'] == 'create' and request.auth['role'] not in {'ceo','leader'}:
            raise PermissionDenied('Chỉ CEO/Leader được cấp kết nối trong phạm vi Team.')
        c, url = runtime()
        org = c['report_webhook']['organization_id']
        lock('webcake-owner:' + org + ':' + e['uuid'])
        links = list(WebcakeEmployeeConnection.objects.select_for_update().filter(organization_id=org, employee_uuid=e['uuid']))
        if len(links)>1: raise ValidationError('Có nhiều kết nối cho nhân sự; cần quản trị đối chiếu.')
        row = links[0] if links else None
        if row and (str(row.team_uuid) != e['team_uuid'] or not row.enabled):
            raise PermissionDenied('Kết nối đã tắt hoặc nhân sự đã đổi Team. Không tự chuyển dữ liệu cũ.')
        if not row:
            if b['action'] != 'create': raise ValidationError('Chưa được cấp kết nối. Liên hệ CEO/Leader.')
            day = b.get('date_from')
            today = timezone.now().astimezone(ZONE).date()
            if not day or day < today:
                raise ValidationError('Chọn ngày bắt đầu từ hôm nay; không thay lịch sử.')
            if WebcakeReportBinding.objects.filter(employee_uuid=e['uuid']).exists():
                raise ValidationError('Nhân sự có liên kết báo cáo cũ; cần đối chiếu trước khi cấp.')
            for old in SheetDay.objects.filter(team_uuid=e['team_uuid'], date__gte=day):
                if any(p.get('employee_uuid') == e['uuid'] and (p.get('value') is not None or p.get('count') is not None) for p in old.people):
                    raise ValidationError('Đã có doanh số/số đơn Sheet trong kỳ này. Chọn ngày bắt đầu sau kỳ đã có dữ liệu.')
            from .campaign_identity import report_display_references
            code = report_display_references([e])[e['uuid']]['code']
            policy = dict(enabled=True, publish_enabled=True, verified_form_submitted=True,
                source_timezone='Asia/Ho_Chi_Minh', organization_id=org, actor_uuid=request.auth['employee_uuid'], team_uuid=e['team_uuid'],
                require_owner_eligible=True,
                report_binding=dict(employee_uuid=e['uuid'], employee_code=code, currency='VND', price_mode='source',
                    date_from=day.isoformat(), new_orders_from=datetime.combine(day, time.min, ZONE).isoformat(), reporting_enabled=True))
            value = secrets.token_urlsafe(48)
            row = WebcakeEmployeeConnection.objects.create(organization_id=org, employee_uuid=e['uuid'], team_uuid=e['team_uuid'], policy=policy, key_digest=key_digest(value))
            try: save_secret(row, value)
            except OSError: raise ValidationError('Không lưu được khóa; chưa cấp kết nối. Thử lại sau.') from None
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='webcake.connection_created', kind='webcake', object_uuid=row.pk,
                before={}, after={'employee_uuid':e['uuid'],'team_uuid':e['team_uuid'],'date_from':str(day)})
        value = read_secret(row, c)
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='webcake.configuration_read', kind='webcake', object_uuid=row.pk,
            before={}, after={'employee_uuid':e['uuid']})
        return Response({'connection_id':str(row.pk), 'name':'CRM - '+row.policy.get('report_binding',{}).get('employee_code',e['code']),
            'endpoint':url, 'method':'POST', 'content_type':'application/json', 'header':{'Authorization':'Bearer '+value},
            'fields':[{'source':f,'target':f} for f in FIELDS], 'json_template':json_template(), 'date_from':row.policy['report_binding']['date_from']})
