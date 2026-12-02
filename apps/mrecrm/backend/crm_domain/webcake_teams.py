"""Team-scoped Webcake receiver, independent of employee allocation."""
import secrets
from copy import deepcopy
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from drf_spectacular.utils import extend_schema, OpenApiTypes
from .models import WebcakeEmployeeConnection, WebcakeApiConfiguration, WebcakeConnectedPage, WebcakeWebhookInbox, WebcakeReportBinding, Audit
from .webcake_setup import WebcakeSetupView, runtime, ZONE, save_secret
from .webcake_blacklist import lock


def teams(ctx, write=False):
    # ERP explicitly excludes Backoffice by configured UUID, never its display name.
    allowed = {t['uuid'] for t in ctx.get('teams', [])}
    if write:
        if ctx.get('role') not in {'ceo', 'leader'}:
            return []
        allowed &= {t['uuid'] for t in ctx.get('write_teams', ctx.get('teams', []))}
    return [t for t in ctx.get('webcake_teams', []) if t['uuid'] in allowed]


def require_team(ctx, team, write=False):
    row = next((t for t in teams(ctx, write) if t['uuid'] == str(team)), None)
    if not row:
        raise PermissionDenied('Team không thuộc phạm vi kết nối Webcake.')
    return row


def unassigned_owner(anchor, day=None):
    """An internal Team inbox owner, not an Employee or a public credential."""
    team, org = str(anchor.team_uuid), anchor.organization_id
    lock('webcake-team-owner:' + org + ':' + team)
    row = WebcakeEmployeeConnection.objects.filter(organization_id=org, team_uuid=team, employee_uuid=None).first()
    if row:
        return row
    day = day or timezone.now().astimezone(ZONE).date().isoformat()
    policy = dict(enabled=True, publish_enabled=True, verified_form_submitted=True,
        organization_id=org, team_uuid=team, actor_uuid=anchor.policy['actor_uuid'],
        source_timezone='Asia/Ho_Chi_Minh', team_receiver=True, dynamic_page=True,
        report_binding=dict(employee_uuid=None, employee_code='', currency='VND', price_mode='source',
            date_from=day, new_orders_from=day+'T00:00:00+07:00', reporting_enabled=True))
    return WebcakeEmployeeConnection.objects.create(organization_id=org, team_uuid=team, employee_uuid=None,
        key_digest=secrets.token_hex(32), policy=policy)


def current_team_option(ctx, c, team):
    from .webcake_manage import configuration_options, connections
    return next((o for o in configuration_options(ctx, c, list(connections(ctx,c)))
                 if o['scope']=='team' and o['team_uuid']==str(team)), None)


class TeamConfigurationInput(serializers.Serializer):
    team_uuid = serializers.UUIDField()


class WebcakeTeamConfigurationView(WebcakeSetupView):
    http_method_names = ['post', 'options']
    @extend_schema(request=TeamConfigurationInput, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request):
        data=TeamConfigurationInput(data=request.data); data.is_valid(raise_exception=True)
        team=str(data.validated_data['team_uuid'])
        key, created = ensure_team_receiver(request.auth, team)
        return Response({'id':key,'team_uuid':team,'created':created}, status=201 if created else 200)


def ensure_team_receiver(ctx, team):
    """The Team's own receiving key (Webcake / LadiPage / POS orders). Returns (id, created). Also used when a Leader
    saves a POS key (01/12/2026: Thái Lan pasted its POS keys before having one, orders could not be written)."""
    from .webcake_dynamic import key_digest
    from .webcake_api_configurations import secret_record
    ref=require_team(ctx,team,True)
    c,_=runtime(); org=c['report_webhook']['organization_id']
    lock('webcake-team-api:'+org+':'+team)
    existing=current_team_option(ctx,c,team)
    if existing:
        return existing['id'], False
    # No fake employee, inherited EDU currency, or historical report cutover.
    seed=type('Seed',(),{'team_uuid':team,'organization_id':org,'policy':{'actor_uuid':ctx['employee_uuid']}})()
    anchor=unassigned_owner(seed)
    existing=WebcakeApiConfiguration.objects.filter(anchor__organization_id=org,anchor__team_uuid=team,scope='team',deleted_at=None).first()
    if existing:
        return 'api:'+str(existing.pk), False
    import uuid
    token=secrets.token_urlsafe(48)
    row=WebcakeApiConfiguration.objects.create(anchor=anchor,scope='team',name='CRM - '+ref['name'],
        key_digest=key_digest(token),request_id=uuid.uuid4(),created_by=ctx['employee_uuid'],
        date_from=timezone.now().astimezone(ZONE).date())
    try: save_secret(secret_record(row),token)
    except OSError: raise ValidationError('Không lưu được khóa; chưa tạo cấu hình.') from None
    Audit.objects.create(actor_uuid=ctx['employee_uuid'],action='webcake.team_api_created',kind='webcake',object_uuid=row.pk,
        before={},after={'team_uuid':team})
    return 'api:'+str(row.pk), True


class AllocationInput(serializers.Serializer):
    page_id=serializers.UUIDField()
    team_uuid=serializers.UUIDField()
    employee_uuid=serializers.UUIDField()


class WebcakePageAllocationView(WebcakeSetupView):
    http_method_names = ['post', 'options']
    @extend_schema(request=AllocationInput,responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self,request):
        from .webcake_dynamic import effective_config
        from .webcake_webhook import binding_hash
        data=AllocationInput(data=request.data);data.is_valid(raise_exception=True);b=data.validated_data
        team=str(b['team_uuid']);require_team(request.auth,team,True)
        employee=next((e for e in request.auth.get('employees',[]) if e['uuid']==str(b['employee_uuid']) and e['team_uuid']==team and e.get('webcake_eligible')),None)
        if not employee: raise PermissionDenied('Nhân sự không hợp lệ trong Team.')
        c,_=runtime();org=c['report_webhook']['organization_id']
        lock('webcake-owner:'+org+':'+employee['uuid'])
        lock('webcake-page:'+str(b['page_id']))
        page=WebcakeConnectedPage.objects.select_for_update().select_related('connection').filter(pk=b['page_id'],connection__team_uuid=team,connection__organization_id=org).first()
        if not page:raise PermissionDenied('Page ngoài phạm vi.')
        if page.connection.employee_uuid:
            if str(page.connection.employee_uuid)==employee['uuid']:return Response({'assigned':True})
            raise ValidationError('Page đã phân bổ; không thay đổi số liệu cũ.')
        if WebcakeReportBinding.objects.filter(organization_id=org,page_id=page.pk).exists():
            raise ValidationError('Page đã có báo cáo; cần đối chiếu trước khi đổi.')
        from .campaign_identity import report_display_references
        code=report_display_references([employee])[employee['uuid']]['code']
        owner=WebcakeEmployeeConnection.objects.filter(organization_id=org,team_uuid=team,employee_uuid=employee['uuid'],enabled=True).first()
        if not owner:
            policy=deepcopy(page.connection.policy);policy.pop('team_receiver',None)
            policy['report_binding'].update(employee_uuid=employee['uuid'],employee_code=code)
            owner=WebcakeEmployeeConnection.objects.create(organization_id=org,team_uuid=team,employee_uuid=employee['uuid'],key_digest=secrets.token_hex(32),policy=policy)
        page.connection=owner
        page.config['report_binding'].update(employee_uuid=employee['uuid'],employee_code=code)
        page.config.update(require_owner_eligible=True, allocation_confirmed=True)
        page.config.pop('team_receiver',None)
        page.save(update_fields=['connection','config'])
        policy=effective_config(page)
        WebcakeWebhookInbox.objects.filter(organization_id=org,page_id=page.pk,state='pending',employee_uuid=None).update(
            employee_uuid=employee['uuid'],config_hash=binding_hash(policy),next_attempt_at=timezone.now())
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'],action='webcake.page_allocated',kind='webcake',object_uuid=page.pk,
            before={'employee_uuid':None},after={'team_uuid':team,'employee_uuid':employee['uuid']})
        return Response({'assigned':True})
