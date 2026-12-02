from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
"""Local daily schedules; fresh ERP authorization, existing collection pipeline."""
from datetime import datetime, timedelta
from types import SimpleNamespace
from zoneinfo import ZoneInfo
from celery import shared_task
from django.db import transaction
from django.db.models import Min
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from .automation_context import automation_context
from .campaigns import CampaignView, allowed_team, accounts_in_scope
from .campaign_collection import CollectionsView, CollectionActionView, OPEN, info
from .models import CampaignSchedule, CampaignConnection, CampaignCollection, CampaignCoverage, CampaignReset, Audit, WriteLock

LOCAL = ZoneInfo('Asia/Ho_Chi_Minh')


def next_due(run_at, now):
    local = now.astimezone(LOCAL)
    due = datetime.combine(local.date(), run_at, LOCAL)
    return due if due > local else due + timedelta(days=1)


def detail(row):
    return {'enabled': row.enabled, 'time': row.run_at.strftime('%H:%M'), 'timezone': 'Asia/Ho_Chi_Minh',
            'mode': row.mode, 'interval_minutes': 30 if row.mode == 'interval' else None,
            'priority_from': row.priority_from, 'priority_to': row.priority_to,
            'last_success_at': row.last_success_at, 'last_fetched_at': row.last_fetched_at,
            'collection': info(row.collection, str(row.actor_uuid)) if row.collection_id else None,
            'error_code': row.error_code, 'collection_uuid': str(row.collection_id) if row.collection_id else None,
            'next_run_at': row.next_run_at, 'last_run_at': row.last_run_at, 'state': row.state, 'version': row.version}


class ScheduleView(CampaignView):
    def scope(self, request, team):
        if request.auth['role'] not in {'ceo', 'leader'}:
            raise PermissionDenied()
        team = allowed_team(request.auth, team)
        connection = CampaignConnection.objects.filter(team_uuid=team).first()
        if not connection:
            raise ValidationError('Team chưa có kết nối Facebook.')
        return connection

    @extend_schema(parameters=[OpenApiParameter('compact', str, description='1: current schedule/collection state without selective inventory and history; authorization is unchanged.')], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        connection = self.scope(request, request.query_params.get('team'))
        row = CampaignSchedule.objects.filter(connection=connection).first()
        if request.query_params.get('check') == '1':
            from .sheet_metrics import dates
            from .selective_sync import money_check
            period = dates(request.query_params.get('from'), request.query_params.get('to'))
            return Response(money_check(str(connection.team_uuid), period[0], period[-1], request.auth))
        # Closed drawers need only the current state/actions, not a source inventory
        # and twenty runs of history on every background poll. Scope checks above
        # remain identical for both representations.
        detailed = request.query_params.get('compact') != '1'
        return Response({**detail(row), **({'selective': __import__('crm_domain.selective_sync', fromlist=['status_data']).status_data(row, request.auth)} if row.mode == 'selective' and detailed else {})} if row else {'enabled': False, 'time': '02:00', 'timezone': 'Asia/Ho_Chi_Minh',
                                               'next_run_at': None, 'last_run_at': None, 'state': 'disabled', 'version': 0, 'mode': 'interval', 'interval_minutes': 30, 'last_success_at': None, 'last_fetched_at': None, 'error_code': '', 'collection_uuid': None})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        class Input(serializers.Serializer):
            team = serializers.UUIDField()
            enabled = serializers.BooleanField()
            time = serializers.TimeField(input_formats=['%H:%M'], required=False)
            mode = serializers.ChoiceField(choices=['daily', 'interval', 'selective'], required=False)
            version = serializers.IntegerField(min_value=0)
        if set(request.data) - {'team', 'enabled', 'time', 'version', 'mode'}:
            raise ValidationError('Trường cấu hình không hợp lệ.')
        form = Input(data=request.data); form.is_valid(raise_exception=True)
        data = form.validated_data
        connection = self.scope(request, str(data['team']))
        if data['enabled']:
            if not accounts_in_scope(request.auth, str(data['team'])).exists():
                raise ValidationError('Team chưa có tài khoản quảng cáo được cấp.')
            try:
                automation_context(request.auth['employee_uuid'], data['team'])
            except Exception:
                return Response({'detail': 'Chưa xác minh được quyền chạy nền với ERP. Chưa bật lịch.'}, status=503)
        with transaction.atomic():
            # Serialize creation and edits for this Team.
            CampaignConnection.objects.select_for_update().get(pk=connection.pk)
            row = CampaignSchedule.objects.select_for_update().filter(connection=connection).first()
            if data['version'] != (row.version if row else 0):
                return Response({'detail': 'Lịch đã thay đổi. Tải lại trước khi lưu.'}, status=409)
            before = detail(row) if row else {}
            batch = row.collection if row else None
            running = batch and batch.status in OPEN
            if running and str(row.actor_uuid) != request.auth['employee_uuid'] and data['enabled']:
                return Response({'detail': 'Đợt theo lịch còn mở. Cần kết thúc đợt trước khi đổi người cấu hình.'}, status=409)
            if not row:
                row = CampaignSchedule(connection=connection, actor_uuid=request.auth['employee_uuid'])
            elif not running:
                row.actor_uuid = request.auth['employee_uuid']
            row.mode = data.get('mode', row.mode)
            if row.mode == 'daily' and 'time' not in data:
                raise ValidationError('Cần chọn giờ chạy hằng ngày.')
            row.enabled = data['enabled']; row.run_at = data.get('time', row.run_at)
            row.next_run_at = (timezone.now() if row.mode in ('interval', 'selective') else next_due(row.run_at, timezone.now())) if row.enabled else None
            row.error_code = ''
            row.state = 'scheduled' if row.enabled else 'disabled'
            row.version = data['version'] + 1
            row.save()
            # Disabling a scheduled run preserves its checkpoints and stops new work.
            if not row.enabled and running and batch.status == 'collecting':
                CampaignCollection.objects.filter(pk=batch.pk, status='collecting').update(status='paused')
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='campaign.schedule', kind='campaign',
                                 object_uuid=connection.pk, before={k: str(v) for k, v in before.items()},
                                 after={k: str(v) for k, v in detail(row).items()})
        return Response(detail(row))


@shared_task(name='crm_domain.run_schedules', ignore_result=True, soft_time_limit=540, time_limit=570)
def run_schedules():
    for key in CampaignSchedule.objects.filter(enabled=True).values_list('pk', flat=True):
        run_one_schedule.delay(str(key))


def run_schedule(key):
    from .current_month import stop_closed
    # Same lock order as configuration; skip a Team already handled by another tick.
    with transaction.atomic():
        WriteLock.objects.get_or_create(pk=1)
        if not WriteLock.objects.select_for_update(skip_locked=True).filter(pk=1).exists():
            return False  # Retry this Team without blocking a worker on the lock.
        # Month cleanup takes the same global lock. Run it only after the
        # non-blocking acquisition above, otherwise cleanup defeats skip_locked.
        stop_closed()
        connection = CampaignConnection.objects.select_for_update(skip_locked=True).filter(pk=key).first()
        if not connection:
            return False
        row = CampaignSchedule.objects.select_for_update().filter(pk=key).first()
        if not row or not row.enabled:
            return
        now = timezone.now()
        batch = row.collection
        # A manual publication of this same scheduled batch also counts as success.
        if batch and batch.status == 'complete':
            published = batch.items.aggregate(value=Min('job__finished_at'))['value']
            if published and (not row.last_success_at or published > row.last_success_at):
                row.last_success_at = published
                row.last_fetched_at = batch.items.aggregate(value=Min('job__fetched_at'))['value']
                row.state = 'complete'; row.error_code = ''
                row.save(update_fields=['last_success_at', 'last_fetched_at', 'state', 'error_code'])
        running = batch and batch.status in OPEN
        if row.mode == 'daily' and not running and (not row.next_run_at or row.next_run_at > now):
            if batch and row.state != batch.status:
                row.state = batch.status; row.save(update_fields=['state'])
            return
        try:
            from .automation_context import team_automation
            ctx = team_automation(row.actor_uuid, connection.team_uuid, fetch=automation_context)
            if str(ctx['employee_uuid']) != str(row.actor_uuid):
                # ADR-0108: the person who set the schedule lost CEO/Leader rights; another one still holds them.
                Audit.objects.create(actor_uuid=ctx['employee_uuid'], action='campaign.schedule_actor_replaced', kind='campaign',
                                     object_uuid=connection.pk, before={'actor_uuid': str(row.actor_uuid)},
                                     after={'actor_uuid': str(ctx['employee_uuid'])})
                row.actor_uuid = ctx['employee_uuid']
                row.save(update_fields=['actor_uuid'])
            if row.mode == 'selective':
                from .selective_sync import tick
                if tick(row, ctx, now):
                    return
            if running:
                row.state = batch.status
                if batch.status == 'ready':
                    result = CollectionActionView().post(SimpleNamespace(auth=ctx, data={'action': 'publish'}), batch.pk)
                    if result.status_code != 200:
                        raise ValueError('Publication delayed')
                    row.state = 'complete'
                    row.last_success_at = now
                    row.last_fetched_at = batch.items.aggregate(value=Min('job__fetched_at'))['value']
                    row.error_code = ''
                    if row.mode == 'interval' and row.collection_kind == 'recent':
                        if not row.next_run_at or row.next_run_at <= now:
                            row.next_run_at = now + timedelta(minutes=30)
                # Paused/blocked runs require an explicit resume, never undo a user's pause.
            else:
                if CampaignCollection.objects.filter(connection=connection, status__in=OPEN).exists():
                    row.state = 'waiting'
                else:
                    # Interval mode prioritizes recent data, then fills coverage holes.
                    today = now.astimezone(LOCAL).date()
                    priority = None
                    if row.priority_from and row.priority_to:
                        priority = missing_window(ctx, connection, today, first=row.priority_from, last=row.priority_to)
                        if not priority:
                            row.priority_from = row.priority_to = None
                            row.save(update_fields=['priority_from', 'priority_to'])
                    if not priority and row.deferred_collection_id:
                        deferred = CampaignCollection.objects.select_for_update().get(pk=row.deferred_collection_id)
                        if (deferred.status != 'deferred' or deferred.revision != connection.revision
                                or deferred.source_revision != connection.source_revision
                                or deferred.actor_uuid != row.actor_uuid
                                or set(deferred.items.values_list('account_id', flat=True)) -
                                   set(accounts_in_scope(ctx, str(connection.team_uuid)).values_list('pk', flat=True))):
                            raise ValueError('Deferred source changed; operator review required')
                        CampaignReset.objects.filter(campaigncollectionitem__collection=deferred, status='held').update(status='ready')
                        deferred.status = 'collecting'; deferred.save(update_fields=['status'])
                        row.collection = deferred; row.deferred_collection = None
                        row.collection_kind = 'recent'; row.state = 'collecting'
                        row.save(update_fields=['collection', 'deferred_collection', 'collection_kind', 'state'])
                        Audit.objects.create(actor_uuid=row.actor_uuid, action='campaign.priority_resume', kind='campaign',
                                             object_uuid=deferred.pk, reason='Resume preserved collection after priority backfill.')
                        return
                    if row.mode == 'interval':
                        if priority:
                            start, end = priority
                            kind = 'priority'
                        elif not row.next_run_at or row.next_run_at <= now:
                            start, end, kind = max(today.replace(day=1),today-timedelta(days=1)), today, 'recent'
                        else:
                            missing = missing_window(ctx, connection, today)
                            if not missing:
                                return
                            start, end = missing
                            kind = 'backfill'
                    else:
                        end = today - timedelta(days=1)
                        start, kind = today.replace(day=1), 'daily'
                        if end < start:
                            row.next_run_at=next_due(row.run_at,now);row.save(update_fields=['next_run_at']);return
                    result = CollectionsView().post(SimpleNamespace(auth=ctx, data={'team': str(connection.team_uuid),
                        'from': str(start), 'to': str(end), 'refresh': True}))
                    if result.status_code != 202:
                        row.state = 'waiting' if result.status_code in (409, 429) else 'error'
                        row.error_code = 'collection_busy' if result.status_code in (409, 429) else 'collection_failed'
                        row.save(update_fields=['state', 'error_code'])
                        return
                    row.collection_id = result.data['uuid']
                    row.collection_kind = kind
                    row.last_run_at = now
                    if row.mode == 'daily':
                        row.next_run_at = next_due(row.run_at, now)
                    elif kind == 'recent':
                        row.next_run_at = now + timedelta(minutes=30)
                    row.error_code = ''
                    row.state = 'collecting'
        except Exception:
            row.state = 'error'
            row.error_code = 'authorization_or_connection'
        row.save(update_fields=['state', 'collection', 'collection_kind', 'last_run_at', 'next_run_at', 'last_success_at', 'last_fetched_at', 'error_code'])


def missing_window(ctx, connection, today, *, first=None, last=None):
    """Oldest contiguous missing days, bounded to current month and 7 days."""
    first = max(first or today.replace(day=1),today.replace(day=1))
    last = min(last or today - timedelta(days=2),today)
    accounts = set(accounts_in_scope(ctx, str(connection.team_uuid)).values_list('pk', flat=True))
    if not accounts:
        return None
    covered = {}
    for account, day in CampaignCoverage.objects.filter(account_id__in=accounts, date__range=(first, last)).values_list('account_id', 'date'):
        covered.setdefault(day, set()).add(account)
    start = None
    day = first
    while day <= last:
        missing = covered.get(day, set()) != accounts
        if start is None and missing:
            start = day
        if start is not None and (not missing or (day-start).days == 7):
            return start, day-timedelta(days=1)
        day += timedelta(days=1)
    return (start, last) if start else None


@transaction.atomic
def defer_for_priority(key, ctx):
    """Operator-only: park an explicitly paused, quiescent run without discarding payloads."""
    WriteLock.objects.select_for_update().get(pk=1)
    connection = CampaignConnection.objects.select_for_update().get(pk=key)
    allowed_team(ctx, str(connection.team_uuid))
    row = CampaignSchedule.objects.select_for_update().get(pk=key)
    if (str(row.actor_uuid) != ctx['employee_uuid'] or row.deferred_collection_id
            or not row.enabled or not row.priority_from or not row.priority_to or not row.collection_id):
        raise ValidationError('Schedule cannot defer this run.')
    from .current_month import require_current
    require_current(row.priority_from,row.priority_to)
    batch = CampaignCollection.objects.select_for_update().get(pk=row.collection_id)
    require_current(batch.date_from,batch.date_to)
    if (batch.status != 'paused' or (batch.lease_until and batch.lease_until > timezone.now())
            or batch.items.filter(job__status__in=['queued', 'running']).exists()):
        raise ValidationError('Wait for the paused worker to finish its current request.')
    CampaignReset.objects.filter(campaigncollectionitem__collection=batch, status='ready').update(status='held')
    batch.status = 'deferred'; batch.save(update_fields=['status'])
    row.deferred_collection = batch; row.collection = None; row.state = 'scheduled'
    row.save(update_fields=['deferred_collection', 'collection', 'state'])
    Audit.objects.create(actor_uuid=row.actor_uuid, action='campaign.priority_defer', kind='campaign',
                         object_uuid=batch.pk, reason='Operator prioritized a current-month window; preserve the paused payloads.')


class ScheduleRunView(ScheduleView):
    @extend_schema(request=OpenApiTypes.OBJECT, responses={202: OpenApiTypes.OBJECT})
    def post(self, request):
        from .current_month import stop_closed
        stop_closed()
        if set(request.data) != {'team'}:
            raise ValidationError('Chỉ nhận Team.')
        connection = self.scope(request, request.data['team'])
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            CampaignConnection.objects.select_for_update().get(pk=connection.pk)
            row = CampaignSchedule.objects.select_for_update().filter(connection=connection, mode='selective').first()
            if not row:
                raise ValidationError('Chưa cấu hình lịch chọn lọc.')
            if not row.enabled:
                raise ValidationError('Lịch chọn lọc đang tắt. Bật lịch hoặc lấy đầy đủ kỳ đã chọn.')
            if CampaignCollection.objects.filter(connection=connection, status__in=OPEN).exists():
                return Response({'detail':'Đợt hiện tại còn mở. Tiếp tục hoặc kết thúc trước khi lấy lượt mới.'},status=409)
            try:
                ctx = automation_context(row.actor_uuid, connection.team_uuid)
            except Exception:
                return Response({'detail':'Chưa xác minh được quyền chạy nền. Chưa tạo lượt mới.'},status=503)
            from .selective_sync import build_batch
            row.next_run_at = timezone.now()
            batch = build_batch(row, ctx, timezone.now())
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='campaign.selective_request',kind='campaign',object_uuid=connection.pk)
            return Response(info(batch) if batch else detail(row),status=202)



@shared_task(bind=True, name='crm_domain.run_one_schedule', ignore_result=True, max_retries=12)
def run_one_schedule(self, connection_id):
    if run_schedule(connection_id) is False:
        raise self.retry(countdown=min(2 + self.request.retries, 10))


@shared_task(bind=True, name='crm_domain.publish_scheduled_collection', ignore_result=True, max_retries=12)
def publish_scheduled_collection(self, connection_id, collection_id):
    if CampaignSchedule.objects.filter(connection_id=connection_id, collection_id=collection_id,
            enabled=True, mode='selective').exists():
        if run_schedule(connection_id) is False:
            raise self.retry(countdown=min(2 + self.request.retries, 10))
