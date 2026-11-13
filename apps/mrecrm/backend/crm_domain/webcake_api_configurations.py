"""Additional credentials and observed transport; never rewrite booked money."""
import secrets
from datetime import date, datetime, time
from types import SimpleNamespace

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied, ValidationError
from rest_framework.response import Response
from drf_spectacular.utils import extend_schema, OpenApiTypes

from .models import (Audit, CampaignRecognition, SheetDay, WebcakeApiConfiguration,
                     WebcakeEmployeeConnection, WebcakeReportBinding, WebcakePageApiEvidence)
from .webcake_setup import WebcakeSetupView, runtime, save_secret, read_secret, ZONE
from .webcake_blacklist import lock


def secret_record(row):
    return SimpleNamespace(pk='api-' + str(row.pk), policy={}, key_digest=row.key_digest)


def header(row):
    if row.deleted_at:
        raise PermissionDenied('Cấu hình API đã bị xóa.')
    return {'Authorization': 'Bearer ' + read_secret(secret_record(row), {})}


def verified_members(permitted, org, team):
    from .campaign_identity import report_display_references
    labels = report_display_references(list(permitted.values()))
    aliases = {}
    for history in CampaignRecognition.objects.values_list('history', flat=True).iterator():
        for entry in history:
            aliases.setdefault(str(entry.get('employee_code', '')).strip().upper(), set()).add(
                (str(entry.get('employee_uuid')), str(entry.get('team_uuid'))))
    for link in WebcakeEmployeeConnection.objects.filter(organization_id=org):
        aliases.setdefault(link.policy.get('report_binding', {}).get('employee_code', '').strip().upper(), set()).add(
            (str(link.employee_uuid), str(link.team_uuid)))
    return [e['uuid'] for e in permitted.values() if e['team_uuid'] == team
            and aliases.get(labels[e['uuid']]['code'].strip().upper()) == {(e['uuid'], team)}]


def options(ctx, c, links, include_deleted=False):
    from .webcake_manage import write_people
    permitted = write_people(ctx)
    result = []
    for row in WebcakeApiConfiguration.objects.filter(anchor__in=links).select_related('anchor'):
        if (row.deleted_at and not include_deleted) or not row.anchor.enabled:
            continue
        if row.scope == 'team':
            from .webcake_teams import teams
            if str(row.anchor.team_uuid) in {t['uuid'] for t in teams(ctx, True)}:
                result.append({'id':'api:'+str(row.pk),'name':row.name,'scope':'team','employees':[],
                    'team_uuid':str(row.anchor.team_uuid),'date_from':row.date_from,'version':row.version,
                    'deleted':bool(row.deleted_at),'can_manage':True})
                continue
        owner = str(row.anchor.employee_uuid)
        if owner not in permitted:
            continue
        if row.scope == 'team':
            if ctx.get('role') not in {'ceo', 'leader'}:
                continue
            members = verified_members(permitted, row.anchor.organization_id, str(row.anchor.team_uuid))
        else:
            members = [owner]
        if not members:
            continue
        result.append({'id': 'api:' + str(row.pk), 'name': row.name, 'scope': row.scope,
                       'employees': members, 'team_uuid': str(row.anchor.team_uuid), 'date_from': row.date_from,
                       'version': row.version, 'deleted': bool(row.deleted_at), 'can_manage': ctx.get('role') in {'ceo', 'leader'}})
    return result


def authenticated(config, digest):
    row = WebcakeApiConfiguration.objects.select_related('anchor').filter(key_digest=digest).first()
    if not row:
        return None
    require_active(row, config)
    extra = {'_api_configuration_id': str(row.pk)}
    if row.scope == 'team':
        pilot = {'enabled': True, 'scope': 'team', 'anchor_connection': str(row.anchor_id),
                 'organization_id': row.anchor.organization_id, 'team_uuid': str(row.anchor.team_uuid),
                 'new_employee_report_from': row.date_from.isoformat()}
        from .webcake_page_access import shared_allowed
        import os
        if not row.anchor.policy.get('team_receiver') and os.environ.get('CRM_ENV') not in {'development', 'test'} and not shared_allowed(pilot):
            raise AuthenticationFailed('Phạm vi nhận dữ liệu chưa bật.')
        pilot['team_receiver'] = bool(row.anchor.policy.get('team_receiver'))
        extra['_shared_ads_pilot'] = pilot
    else:
        extra['_connection_id'] = str(row.anchor_id)
    return {**config, **extra}


def require_active(row, config):
    if row.deleted_at or not row.anchor.enabled or row.anchor.organization_id != config['report_webhook']['organization_id']:
        raise AuthenticationFailed('Cấu hình API không còn hoạt động.', code='webcake_configuration_deleted')


def credential_id(config):
    if config.get('_api_configuration_id'):
        return 'api:' + config['_api_configuration_id']
    if config.get('_shared_ads_pilot'):
        return 'team:' + config['_shared_ads_pilot']['anchor_connection']
    if config.get('_connection_id'):
        return 'personal:' + config['_connection_id']
    return None


def record_delivery(config, page_id, received_at):
    key = credential_id(config)
    if not key:
        return
    row, created = WebcakePageApiEvidence.objects.get_or_create(page_id=page_id, configuration_id=key,
        defaults={'first_received_at': received_at, 'last_received_at': received_at})
    if not created:
        row.receipt_count += 1
        row.last_received_at = max(row.last_received_at, received_at)
        row.save(update_fields=['receipt_count', 'last_received_at'])


class CreateConfigurationInput(serializers.Serializer):
    name = serializers.CharField(min_length=1, max_length=120)
    scope = serializers.ChoiceField(choices=['personal', 'team'])
    team_uuid = serializers.UUIDField()
    employee_uuid = serializers.UUIDField(required=False)
    request_id = serializers.UUIDField()


class WebcakeCreateConfigurationView(WebcakeSetupView):
    http_method_names = ['post', 'options']

    @extend_schema(request=CreateConfigurationInput, responses={201: OpenApiTypes.OBJECT, 200: OpenApiTypes.OBJECT})
    @transaction.atomic
    def post(self, request):
        from .webcake_manage import write_people
        from .webcake_dynamic import key_digest
        from .campaign_identity import report_display_references
        if request.auth.get('role') not in {'ceo', 'leader'}:
            raise PermissionDenied('Chỉ CEO/Leader được thêm cấu hình trong Team quản lý.')
        data = CreateConfigurationInput(data=request.data); data.is_valid(raise_exception=True)
        b = data.validated_data
        if 'webcake_teams' in request.auth:
            if b['scope'] != 'team':
                raise ValidationError('Dùng cấu hình API chung của Team.')
            from .webcake_teams import WebcakeTeamConfigurationView
            return WebcakeTeamConfigurationView().post(request)
        c, url = runtime()
        org = c['report_webhook']['organization_id']
        permitted = write_people(request.auth)
        team = str(b['team_uuid'])
        members = [e for e in permitted.values() if e['team_uuid'] == team]
        if not members:
            raise PermissionDenied('Team không thuộc phạm vi cấu hình.')
        employee = str(b.get('employee_uuid', ''))
        if b['scope'] == 'personal' and employee not in {e['uuid'] for e in members}:
            raise PermissionDenied('Nhân sự không thuộc Team được cấu hình.')
        lock('webcake-api-create:' + str(b['request_id']))
        old = WebcakeApiConfiguration.objects.select_related('anchor').filter(request_id=b['request_id']).first()
        if old:
            if (str(old.created_by) != request.auth['employee_uuid'] or str(old.anchor.team_uuid) != team or
                    old.scope != b['scope'] or old.name != b['name'] or
                    (old.scope == 'personal' and str(old.anchor.employee_uuid) != employee) or old.deleted_at):
                raise ValidationError('Yêu cầu tạo đã thay đổi. Đóng rồi mở lại biểu mẫu.')
            targets = [str(old.anchor.employee_uuid)] if old.scope == 'personal' else verified_members(permitted, org, team)
            if not old.anchor.enabled or not targets:
                raise ValidationError('Phạm vi cấu hình đã thay đổi; cần kiểm tra lại.')
            return Response({'id': 'api:'+str(old.pk), 'name': old.name, 'scope': old.scope,
                             'employee_uuid': targets[0]})
        day = timezone.now().astimezone(ZONE).date()
        if b['scope'] == 'team':
            # An additional key may reuse an approved Team receiver, never invent a Team policy.
            pilot = next((p for p in c.get('shared_ads_pilots', []) if p.get('scope') == 'team'
                          and p.get('enabled') is True and p.get('team_uuid') == team and p.get('organization_id') == org), None)
            anchor = WebcakeEmployeeConnection.objects.filter(pk=pilot.get('anchor_connection'), enabled=True,
                organization_id=org, team_uuid=team, employee_uuid__in=[e['uuid'] for e in members]).first() if pilot else None
            if not anchor:
                raise ValidationError('Team chưa có cấu hình nguồn được duyệt. Liên hệ quản trị.')
            if not verified_members(permitted, org, team):
                raise ValidationError('Team chưa có mã Ads được nhận diện.')
        else:
            lock('webcake-owner:' + org + ':' + employee)
            rows = list(WebcakeEmployeeConnection.objects.select_for_update().filter(organization_id=org, employee_uuid=employee))
            if len(rows) > 1 or (rows and (not rows[0].enabled or str(rows[0].team_uuid) != team)):
                raise ValidationError('Liên kết nhân sự cần được quản trị kiểm tra.')
            anchor = rows[0] if rows else None
            if not anchor:
                if WebcakeReportBinding.objects.filter(employee_uuid=employee).exists():
                    raise ValidationError('Nhân sự có liên kết báo cáo cũ; cần đối chiếu trước khi cấp.')
                for old_day in SheetDay.objects.filter(team_uuid=team, date__gte=day):
                    if any(p.get('employee_uuid') == employee and (p.get('value') is not None or p.get('count') is not None) for p in old_day.people):
                        raise ValidationError('Đã có doanh số Sheet trong kỳ; cần đối chiếu trước khi cấp.')
                code = report_display_references([permitted[employee]])[employee]['code']
                policy = dict(enabled=True, publish_enabled=True, verified_form_submitted=True,
                    source_timezone='Asia/Ho_Chi_Minh', organization_id=org, actor_uuid=request.auth['employee_uuid'],
                    team_uuid=team, require_owner_eligible=True,
                    report_binding=dict(employee_uuid=employee, employee_code=code, currency='VND', price_mode='source',
                        date_from=day.isoformat(), new_orders_from=datetime.combine(day, time.min, ZONE).isoformat(), reporting_enabled=True))
                anchor = WebcakeEmployeeConnection.objects.create(organization_id=org, employee_uuid=employee,
                    team_uuid=team, policy=policy, key_digest=secrets.token_hex(32))
            day = date.fromisoformat(anchor.policy['report_binding']['date_from'])
        value = secrets.token_urlsafe(48)
        row = WebcakeApiConfiguration.objects.create(anchor=anchor, scope=b['scope'], name=b['name'],
            key_digest=key_digest(value), request_id=b['request_id'], created_by=request.auth['employee_uuid'], date_from=day)
        try:
            save_secret(secret_record(row), value)
        except OSError:
            raise ValidationError('Không lưu được khóa; chưa tạo cấu hình.') from None
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='webcake.api_created', kind='webcake',
            object_uuid=row.pk, before={}, after={'name': row.name, 'scope': row.scope, 'team_uuid': team})
        return Response({'id': 'api:'+str(row.pk), 'name': row.name, 'scope': row.scope,
                         'employee_uuid': employee if row.scope == 'personal' else verified_members(permitted, org, team)[0]}, status=201)
