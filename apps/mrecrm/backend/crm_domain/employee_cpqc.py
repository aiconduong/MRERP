from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Employee/day publication overlays on immutable account snapshots."""
from django.db import transaction
from django.db.models import Q
from datetime import timedelta
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from celery import shared_task
from .models import CampaignCollection, CampaignCollectionItem, CampaignConnection, CampaignDay, CampaignCoverage, EmployeeCampaignCoverage, WriteLock
from .campaigns import CampaignView, allowed_team, identifier, references, accounts_in_scope
from .facebook_tokens import account_source
from .campaign_collection import OPEN, info, dispatch
from .current_month import require_current
from .sheet_metrics import dates
from .facebook_client import MetaError


def overlays(accounts, start, end, covers):
    base = {(c.account_id, c.date): c for c in covers}
    result = []
    for c in EmployeeCampaignCoverage.objects.filter(account__in=accounts, date__range=(start, end), reset__status='complete').select_related('reset').defer('reset__payload', 'reset__resolved'):
        previous = base.get((c.account_id, c.date))
        if previous and previous.reset.fetched_at >= c.reset.fetched_at:
            continue
        result.append(c)
    return result


def scoped_rows(covers, extra, start, end, nonzero=False):
    """Rows with their true source reset, without copying or rewriting source money."""
    base = {(c.account_id, c.date): c for c in covers}
    overlay = {(c.account_id, c.date, str(c.employee_uuid)): c for c in extra}
    # Reuse each captured reset once, rather than constructing one per row.
    from types import SimpleNamespace
    resets = {c.reset_id: c.reset for c in [*covers, *extra]}
    raw = CampaignDay.objects.filter(reset_id__in=resets, date__range=(start, end))
    if nonzero:
        raw = raw.exclude(spend=0)
    fields = ('reset_id', 'campaign_id', 'name', 'date', 'spend', 'employee_uuid',
              'team_uuid', 'employee_name', 'employee_code', 'basis', 'website_leads')
    result = []
    for values in raw.values(*fields).iterator(chunk_size=2000):
        reset = resets[values['reset_id']]
        c = overlay.get((reset.account_id, values['date'], str(values['employee_uuid']))) or base.get((reset.account_id, values['date']))
        if c and c.reset_id == values['reset_id']:
            result.append(SimpleNamespace(**values, reset=reset))
    return result


def scope(ctx, params):
    if ctx['role'] not in {'ceo', 'leader'}:
        raise PermissionDenied()
    team = allowed_team(ctx, params.get('team'))
    employee = identifier(params.get('employee'))
    if not any(str(e['uuid']) == employee and str(e['team_uuid']) == team for e in references(ctx)):
        raise PermissionDenied('Nhân sự ngoài phạm vi.')
    if not params.get('date'):
        raise ValidationError('Cần chọn ngày.')
    day = dates(params.get('date'), params.get('date'))[0]
    return team, employee, day


def reusable_snapshot(batch, account, day):
    """Only reuse a complete common publication of the same source revision."""
    cover = CampaignCoverage.objects.filter(account=account, date=day, reset__status='complete',
        reset__revision=batch.revision, reset__source_revision=account_source(account)[1],  # ADR-0124: the account's token
        reset__fetched_at__gte=batch.created_at if batch.telemetry.get('known_only') else timezone.now()-timedelta(minutes=30)).select_related('reset').first()
    return cover.reset if cover else None


def known_account_ids(team, employee):
    """Published historical evidence is useful even when the selected day is missing."""
    return CampaignDay.objects.filter(team_uuid=team, employee_uuid=employee,
        reset__status='complete').values_list('reset__account_id', flat=True).distinct()


def retire_legacy(batch):
    """Caller holds global/connection/batch locks. Published rows are immutable."""
    from .models import CampaignReset, Audit
    batch.status = 'cancelled'
    batch.telemetry = {**batch.telemetry, 'stop_reason':'replaced_by_known_employee_scope'}
    batch.save(update_fields=['status', 'telemetry', 'updated_at'])
    CampaignReset.objects.filter(campaigncollectionitem__collection=batch,
        status__in=['queued','running','ready','held']).update(status='failed', error_code='revision', finished_at=timezone.now())
    Audit.objects.create(actor_uuid=batch.actor_uuid, action='campaign.employee_refresh.scope_replaced',
        kind='campaign', object_uuid=batch.pk, reason='Reload now uses known employee sources; published data retained.')


class EmployeeRefreshView(CampaignView):
    @extend_schema(responses={200: {'type':'object','nullable':True,'additionalProperties':True}})
    def get(self, request):
        team, employee, day = scope(request.auth, request.query_params)
        batch = CampaignCollection.objects.filter(connection__team_uuid=team, telemetry__employee=employee, telemetry__known_only=True, date_from=day, date_to=day).order_by('-created_at').first()
        return Response(info(batch, request.auth['employee_uuid']) if batch else None)

    @extend_schema(request=OpenApiTypes.OBJECT,
        description='Reload known sources for one Employee UUID and one current-month day. Both known and legacy missing modes are known-only. Returns no_known_sources (409) without scheduling discovery when no source is known.',
        responses={202: OpenApiTypes.OBJECT, 409: OpenApiTypes.OBJECT})
    def post(self, request):
        if set(request.data) - {'team', 'employee', 'date', 'mode'}:
            raise ValidationError('Trường không hợp lệ.')
        team, employee, day = scope(request.auth, request.data)
        require_current(day, day)
        mode = request.data.get('mode', 'known')
        if mode not in {'known', 'missing'}:
            raise ValidationError('Chế độ không hợp lệ.')
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            connection = CampaignConnection.objects.select_for_update().filter(team_uuid=team).first()
            if not connection:
                raise ValidationError('Team chưa có kết nối Facebook.')
            accounts = list(accounts_in_scope(request.auth, team).filter(pk__in=known_account_ids(team, employee)).order_by('account_id'))
            if not accounts:
                return Response({'detail':'Chưa xác định được nguồn của nhân sự. Lịch nền sẽ tìm nguồn mới.', 'code':'no_known_sources'}, status=409)
            for legacy in CampaignCollection.objects.select_for_update().filter(connection=connection,
                    telemetry__kind='employee_day', telemetry__employee=employee, date_from=day, date_to=day,
                    status__in=[*OPEN,'waiting']).filter(Q(telemetry__known_only__isnull=True) | Q(telemetry__known_only=False)):
                retire_legacy(legacy)
            # Paused batches retain checkpoints, not exclusive ownership of the
            # reader. A targeted run may queue behind their in-flight request.
            opened = CampaignCollection.objects.filter(connection=connection, status__in=[*OPEN, 'waiting'])
            same = opened.filter(telemetry__employee=employee, date_from=day, date_to=day).first()
            if same:
                return Response(info(same, request.auth['employee_uuid']), status=202)
            current = opened.exclude(status__in=['paused', 'waiting']).first()
            if current and current.status in {'collecting', 'ready', 'blocked'} and current.telemetry.get('kind') != 'employee_day':
                # Pause cooperatively at the account boundary. The existing worker
                # retains its lease/checkpoint; the target waits for that lease.
                current.telemetry = {**current.telemetry, 'resume_after_employee_reload':True,
                    'resume_status_after_employee_reload':current.status}
                current.status = 'paused'
                current.save(update_fields=['status','telemetry','updated_at'])
                current = None
            if not current:
                current = opened.filter(status='paused', telemetry__employee=employee, date_from=day, date_to=day).first()
            if current:
                if current.telemetry.get('employee') == employee and current.date_from == day and current.date_to == day:
                    return Response(info(current, request.auth['employee_uuid']), status=202)
                # Persist a request behind the active collection; its publications
                # will be reused at the account boundary instead of fetched twice.
                pass
            if CampaignCollection.objects.filter(connection=connection, telemetry__employee=employee, telemetry__known_only=True, date_from=day, created_at__gte=timezone.now()-timedelta(seconds=60)).exists():
                return Response({'detail':'Chờ 60 giây giữa hai lượt lấy lại.'},status=429)
            # Legacy 'missing' callers must not turn a manual Reload into discovery.
            from zoneinfo import ZoneInfo
            if not accounts:
                raise ValidationError('Team chưa có tài khoản nguồn được cấp.')
            if any(day > timezone.now().astimezone(ZoneInfo(a.timezone)).date() for a in accounts):
                raise ValidationError('Ngày chọn chưa bắt đầu theo múi giờ tài khoản.')
            batch = CampaignCollection.objects.create(connection=connection, actor_uuid=request.auth['employee_uuid'], revision=connection.revision, source_revision=connection.source_revision, date_from=day, date_to=day, selective=True, status='waiting' if current else 'collecting',
                telemetry={'kind': 'employee_day', 'employee': employee, 'mode': mode,
                    'known_only': True, 'shared_scope': False, 'scope_accounts': [str(a.pk) for a in accounts]})
            CampaignCollectionItem.objects.bulk_create([CampaignCollectionItem(collection=batch, account=a,
                date_from=day, date_to=day, priority=0) for a in accounts])
            from .models import Audit
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'],action='campaign.employee_refresh',kind='campaign',object_uuid=batch.pk,reason=f'{employee}/{day}/{mode}')
            transaction.on_commit(lambda: dispatch(batch.pk))
        return Response(info(batch, request.auth['employee_uuid']), status=202)


@shared_task(name='crm_domain.publish_employee_collection')
def publish_employee_collection(uuid):
    from .automation_context import automation_context
    from .selective_sync import reconcile_and_publish
    batch = CampaignCollection.objects.select_related('connection').filter(pk=uuid, telemetry__kind='employee_day', status__in=['collecting', 'ready']).first()
    if not batch:
        return
    try:
        ctx = automation_context(batch.actor_uuid, batch.connection.team_uuid)
        scope(ctx, {'team': str(batch.connection.team_uuid), 'employee': batch.telemetry['employee'], 'date': str(batch.date_from)})
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            if not WriteLock.objects.select_for_update(skip_locked=True).filter(pk=1).exists():
                return
            CampaignConnection.objects.select_for_update().get(pk=batch.connection_id)
            batch = CampaignCollection.objects.select_for_update().get(pk=uuid)
            if batch.status not in {'collecting', 'ready'}:
                return
            require_current(batch.date_from, batch.date_to)
            reconcile_and_publish(batch, ctx)
            if not batch.items.exclude(job__status='complete').exists():
                if batch.telemetry.get('shared_scope'):
                    from .selective_sync import money_check
                    check = money_check(str(batch.connection.team_uuid), batch.date_from, batch.date_to, ctx)
                    batch.telemetry['money_check'] = {k:v for k,v in check.items() if k not in {'from','to'}}
                batch.status = 'complete'
                batch.error_code = ''
                batch.telemetry={**batch.telemetry,'elapsed_seconds':round((timezone.now()-batch.created_at).total_seconds(),3),'completed_at':timezone.now().isoformat()}
                batch.save(update_fields=['status', 'error_code', 'updated_at','telemetry'])
    except MetaError as exc:
        from .campaigns import record_cooldown
        item=batch.items.filter(job__status='ready').select_related('job').first()
        retry=record_cooldown(item.job,exc) if item and exc.code=='rate_limit' else None
        CampaignCollection.objects.filter(pk=uuid,status__in=['collecting','ready']).update(error_code=exc.code,retry_at=retry,status='collecting' if retry else 'blocked')
    except Exception:
        CampaignCollection.objects.filter(pk=uuid, status__in=['collecting', 'ready']).update(status='blocked', error_code='internal')
