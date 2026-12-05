"""Durable, bounded Insights collection. Never stores user sessions or Meta secrets."""
import time
import os
from datetime import timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from celery import shared_task
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from .current_month import require_current, stop_closed
from drf_spectacular.utils import extend_schema, inline_serializer, OpenApiParameter
from rest_framework import serializers
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response

from .campaigns import (CampaignView, allowed_team, accounts_in_scope, period, identifier,
                        expire, cooldown, collect_campaigns, publish_ready, record_cooldown)
from .facebook_client import MetaClient, MetaError, MESSAGES
from .models import CampaignCollection, CampaignCollectionItem, CampaignConnection, CampaignReset, WriteLock
from .facebook_tokens import account_source, team_cooldown, verify_sources

OPEN = ['collecting', 'ready', 'blocked', 'paused']
FATAL = {'token', 'permission', 'revision', 'not_configured', 'invalid_data'}
SCHEDULED_KINDS = {'slot', 'full', 'daily_audit', 'history_audit'}


def isolated_failure(batch, item):
    if not batch.selective or batch.telemetry.get('kind') not in SCHEDULED_KINDS:
        return False
    job = item.job
    # ADR-0080: a 403 on one account (grant removed on Meta) is isolated like
    # malformed data, so the other accounts of the slot still publish.
    # User 27/11/2026: an unexplained reader error (internal) on one account, after 3 tries, is that account's
    # problem too (one EDU account's time zone stopped all 48); its day stays missing, never 0.
    return bool(job and job.status == 'failed' and (
        job.error_code in {'invalid_data', 'account_permission'} or
        (job.error_code in {'network', 'timeout', 'internal'} and item.attempts >= 3)
    ))


def info(batch, actor=None):
    items = list(batch.items.select_related('job').defer('job__payload','job__resolved'))
    result = {'uuid': str(batch.pk), 'status': batch.status, 'from': str(batch.date_from), 'to': str(batch.date_to),
            'selective': batch.selective, 'telemetry': batch.telemetry, 'expected': len(items), 'fetched': sum(i.job is not None and i.job.status in {'ready','complete'} for i in items),
            'published': sum(i.job is not None and i.job.status == 'complete' for i in items),
            'retry_at': batch.retry_at, 'updated_at': batch.updated_at, 'error_code': batch.error_code,
            'error': MESSAGES.get(batch.error_code, ''),
            'can_publish': actor is None or str(batch.actor_uuid)==actor,
            'can_cancel': actor is None or str(batch.actor_uuid)==actor}
    if batch.status == 'partial':
        result['failed'] = sum(i.job is not None and i.job.status == 'failed' for i in items)
        result['error'] = f"{result['failed']} tài khoản chưa cập nhật. Lịch sẽ thử lại."
    if batch.telemetry.get('kind') == 'employee_day':
        conn = CampaignConnection.objects.get(pk=batch.connection_id)
        configured = set(str(v) for v in conn.campaignaccount_set.filter(available=True).values_list('pk', flat=True))
        known_only = batch.telemetry.get('known_only', False)
        if known_only:
            from .employee_cpqc import known_account_ids
            configured &= {str(v) for v in known_account_ids(conn.team_uuid, batch.telemetry['employee'])}
        scope_changed = (conn.revision != batch.revision or conn.source_revision != batch.source_revision
            or configured != set(batch.telemetry.get('scope_accounts', [])))
        checked = sum(i.job is not None and i.job.status == 'complete' and
            (i.evidence.get('difference') == '0' or i.evidence.get('reused')) for i in items)
        result.update(known_only=known_only, scope_changed=scope_changed, checked=checked,
            remaining=max(0, len(items)-checked), failed=sum(bool(i.job and i.job.status=='failed') for i in items),
            reconciled=bool(items) and checked == len(items) and not scope_changed and batch.status=='complete'
                and (known_only or batch.telemetry.get('money_check', {}).get('status') == 'matched'))
    return result



def scoped(request, uuid, cancel=False, owner_only=False):
    batch = CampaignCollection.objects.select_related('connection').filter(pk=uuid).first()
    if not batch:
        raise NotFound()
    team = allowed_team(request.auth, str(batch.connection.team_uuid))
    # Managers may inspect/pause/resume within their current ERP Team scope.
    # Publication and cancellation remain owner-only.
    if str(batch.actor_uuid) != request.auth['employee_uuid'] and (owner_only or request.auth['role'] not in {'ceo','leader'}):
        raise PermissionDenied()
    allowed = set(accounts_in_scope(request.auth, team).values_list('pk', flat=True))
    if not (cancel and request.auth['role'] in {'ceo','leader'}) and set(batch.items.values_list('account_id', flat=True)) - allowed:
        raise PermissionDenied()
    return batch


def dispatch(uuid):
    try:
        advance_collection.apply_async(args=[str(uuid)], retry=False)
    except Exception:
        # Database is the durable outbox; Beat will retry dispatch, without secrets in errors.
        CampaignCollection.objects.filter(pk=uuid, status='collecting').update(error_code='queue')


class CollectionsView(CampaignView):
    @extend_schema(parameters=[OpenApiParameter(k, str, required=True) for k in ['team','from','to']], responses={200:dict})
    def get(self, request):
        team = allowed_team(request.auth, request.query_params.get('team'))
        start, end = period(request.query_params)
        manager = request.auth['role'] in {'ceo','leader'}
        own = CampaignCollection.objects.filter(connection__team_uuid=team)
        if not manager:
            own = own.filter(actor_uuid=request.auth['employee_uuid'])
        # A Team has one open collection. Keep it visible when the report is
        # showing a broader period, without exposing another actor's progress.
        batch = (own.filter(status__in=OPEN).exclude(status='paused').first()
                 or own.filter(status='paused').order_by('-created_at').first()
                 or own.filter(date_from=start, date_to=end).order_by('-created_at').first())
        busy_elsewhere = not manager and CampaignCollection.objects.filter(connection__team_uuid=team, status__in=OPEN).exclude(actor_uuid=request.auth['employee_uuid']).exists()
        shown = None
        if batch:
            try:
                shown = info(scoped(request, batch.pk), request.auth['employee_uuid'])
            except PermissionDenied:
                # Prod 28/11/2026: a batch listing accounts no longer read (or outside the viewer's scope) made the
                # whole Quảng cáo page show "Bạn không được cấp quyền". Show nothing from it instead; an open one
                # still blocks a new run, so say the source is busy. Actions on it stay refused by scoped().
                busy_elsewhere = busy_elsewhere or batch.status in OPEN
        return Response({'collection': shown, 'busy_elsewhere': busy_elsewhere})

    @extend_schema(request=inline_serializer(name='InsightsCollectionInput', fields={
        'team':serializers.UUIDField(), 'from':serializers.DateField(), 'to':serializers.DateField(),
        'refresh':serializers.BooleanField(required=False)}), responses={202:dict,403:dict,409:dict})
    def post(self, request):
        if set(request.data) - {'team','from','to','refresh'} or not isinstance(request.data.get('refresh',False), bool):
            raise ValidationError('Trường yêu cầu không hợp lệ.')
        team = allowed_team(request.auth, request.data.get('team'))
        start, end = period(request.data)
        require_current(start,end)
        with transaction.atomic():
            connection = CampaignConnection.objects.select_for_update().filter(team_uuid=team).first()
            if not connection:
                raise ValidationError('Team chưa có nguồn được cấp.')
            existing = CampaignCollection.objects.filter(connection=connection, status__in=OPEN).first()
            if existing:
                if str(existing.actor_uuid)==request.auth['employee_uuid'] and (existing.date_from,existing.date_to)==(start,end):
                    return Response(info(scoped(request, existing.pk), request.auth['employee_uuid']), status=202)
                return Response({'detail':'Nguồn đang có đợt khác. Người tạo đợt có thể tạm dừng trong Thống kê.', 'code':'collection_busy'}, status=409)
            accounts = list(accounts_in_scope(request.auth, team))
            if not accounts:
                raise ValidationError('Chưa có tài khoản được cấp trong phạm vi này.')
            if CampaignCollection.objects.filter(connection=connection, created_at__gt=timezone.now()-timedelta(seconds=60)).exists():
                return Response({'detail':'Chờ 60 giây giữa hai đợt.'}, status=429)
            ends = {a.pk:min(end,timezone.now().astimezone(ZoneInfo(a.timezone)).date()) for a in accounts}
            if any(day < start for day in ends.values()):
                raise ValidationError('Kỳ nằm trong tương lai theo múi giờ tài khoản.')
            require_current(start,end)
            batch = CampaignCollection.objects.create(connection=connection, actor_uuid=request.auth['employee_uuid'], revision=connection.revision,
                source_revision=connection.source_revision, date_from=start, date_to=end)
            for account in accounts:
                old = None
                if not request.data.get('refresh', False):
                    old = CampaignReset.objects.filter(account=account, actor_uuid=batch.actor_uuid, revision=batch.revision,
                        source_revision=account_source(account)[1], date_from=start, date_to=ends[account.pk], status='complete').order_by('-finished_at').first()
                CampaignCollectionItem.objects.create(collection=batch, account=account, date_to=ends[account.pk], job=old)
        dispatch(batch.pk)
        return Response(info(batch, request.auth['employee_uuid']), status=202)


class CollectionActionView(CampaignView):
    @extend_schema(request=inline_serializer(name='InsightsCollectionAction', fields={'action':serializers.ChoiceField(choices=['pause','resume','cancel','publish'])}), responses={200:dict,409:dict})
    def post(self, request, uuid):
        action = request.data.get('action')
        if set(request.data) != {'action'} or action not in {'pause','resume','cancel','publish'}:
            raise ValidationError('Thao tác không hợp lệ.')
        checked = scoped(request, uuid, cancel=action=='cancel', owner_only=action not in {'pause','resume'})
        if action in {'resume','publish'} and checked.status != 'complete':
            require_current(checked.date_from,checked.date_to)
        if action == 'publish' and checked.selective:
            return Response({'detail':'Lượt chọn lọc được tự đối chiếu và công bố bởi lịch chạy nền.'}, status=409)
        if action == 'publish':
            if checked.status == 'complete':
                return Response(info(checked, request.auth['employee_uuid']))
            if checked.status != 'ready':
                return Response({'detail':'Chưa lấy đủ nguồn. Không công bố tổng thiếu.'}, status=409)
            retry = team_cooldown(checked.connection)
            if retry:
                return Response({'detail':MESSAGES['rate_limit'],'code':'rate_limit','retry_at':retry},status=429)
            try:
                verify_sources(batch_sources(checked), MetaClient, 150)
            except MetaError as exc:
                if exc.code == 'rate_limit':
                    job = checked.items.filter(job__status='ready').select_related('job').first()
                    if job: record_cooldown(job.job,exc)
                CampaignCollection.objects.filter(pk=checked.pk).update(error_code=exc.code,
                    status='blocked' if exc.code in FATAL else 'ready', retry_at=timezone.now()+timedelta(seconds=max(60,exc.retry_after)))
                return Response({'detail':str(exc),'code':exc.code},status=409)
        with transaction.atomic():
            # Consistent order with publication and connection replacement.
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            connection = CampaignConnection.objects.select_for_update().get(pk=checked.connection_id)
            batch = CampaignCollection.objects.select_for_update().get(pk=uuid)
            if action in {'resume','publish'} and batch.status != 'complete': require_current(batch.date_from,batch.date_to)
            if action=='cancel':
                batch.status='cancelled'
                CampaignReset.objects.filter(campaigncollectionitem__collection=batch,status__in=['queued','running','ready']).update(status='failed',error_code='internal',payload={},finished_at=timezone.now())
            elif action=='pause' and batch.status in {'collecting','waiting'}:
                batch.status='paused'
            if action == 'pause':
                batch.telemetry.pop('resume_after_employee_reload', None)
                batch.telemetry.pop('resume_status_after_employee_reload', None)
            if action=='resume' and batch.status in {'blocked','paused'}:
                if CampaignCollection.objects.filter(connection=connection, status__in=['collecting','ready','blocked']).exclude(pk=batch.pk).exists():
                    return Response({'detail':'Đang lấy dữ liệu lượt khác. Chờ lượt đó xong rồi tiếp tục.', 'code':'collection_busy'}, status=409)
                if connection.revision!=batch.revision or connection.source_revision!=batch.source_revision:
                    return Response({'detail':MESSAGES['revision']},status=409)
                held = CampaignReset.objects.filter(campaigncollectionitem__collection=batch,status='held')
                if CampaignReset.objects.filter(account_id__in=held.values('account_id'),status__in=['queued','running','ready']).exists():
                    return Response({'detail':'Nguồn đang hoàn tất request hiện tại. Thử tiếp tục sau ít giây.', 'code':'collection_busy'},status=409)
                held.update(status='ready')
                batch.status='collecting'; batch.error_code=''; batch.retry_at=None
                batch.items.update(attempts=0)
                batch.items.filter(job__status='failed').update(job=None)
            elif action=='publish':
                if batch.status=='complete':return Response(info(batch, request.auth['employee_uuid']))
                if batch.status!='ready' or connection.revision!=batch.revision or connection.source_revision!=batch.source_revision:
                    return Response({'detail':MESSAGES['revision']},status=409)
                from .campaign_identity import source_references
                from .campaigns import references
                source_refs = source_references(references(request.auth))
                for item in batch.items.select_related('job__account'):
                    if not item.job or item.job.status not in {'ready','complete'}:
                        raise ValidationError('Nguồn đã thay đổi; chưa công bố.')
                    response = publish_ready(item.job, request.auth, batch_source_revision=batch.source_revision, source_refs=source_refs)
                    if response.status_code!=200:
                        raise ValidationError('Nguồn đã thay đổi; chưa công bố.')
                # Every token of the batch (ADR-0124) is checked before and after the atomic batch.
                # Failure here raises so every provisional row/coverage update rolls back.
                try:
                    verify_sources(batch_sources(batch), MetaClient, 150)
                except MetaError as error:
                    raise ValidationError({'detail': str(error), 'code': error.code}) from None
                require_current(batch.date_from,batch.date_to)
                batch.status='complete';batch.error_code=''
            batch.save()
        if action=='resume':dispatch(batch.pk)
        return Response(info(batch, request.auth['employee_uuid']))


def batch_sources(batch):
    """ADR-0124: (source, revision) of every job in the batch: one token check per token, not per account."""
    pairs = set()
    for item in batch.items.select_related('job', 'account__connection', 'account__token'):
        if item.job:
            pairs.add((account_source(item.account)[0], item.job.source_revision))
    return pairs or {(batch.connection.source_id, batch.source_revision)}


@shared_task(name='crm_domain.dispatch_collections', ignore_result=True)
def dispatch_collections():
    stop_closed()
    now = timezone.now()
    # Waiting employee requests do not hold the collection slot. Promote one
    # under the connection lock only after the active request has drained.
    for waiting in CampaignCollection.objects.filter(status='waiting', telemetry__kind='employee_day').order_by('created_at')[:100]:
        with transaction.atomic():
            conn = CampaignConnection.objects.select_for_update().get(pk=waiting.connection_id)
            if not CampaignCollection.objects.filter(connection=conn, status__in=['collecting','ready','blocked']).exists():
                CampaignCollection.objects.filter(pk=waiting.pk, status='waiting').update(status='collecting')
    for paused in CampaignCollection.objects.filter(status='paused', telemetry__resume_after_employee_reload=True).order_by('created_at')[:100]:
        with transaction.atomic():
            conn = CampaignConnection.objects.select_for_update().get(pk=paused.connection_id)
            if CampaignCollection.objects.filter(connection=conn, status__in=['collecting','ready','blocked','waiting']).exists():
                continue
            paused = CampaignCollection.objects.select_for_update().get(pk=paused.pk)
            if paused.status != 'paused' or not paused.telemetry.get('resume_after_employee_reload'):
                continue
            if paused.revision != conn.revision or paused.source_revision != conn.source_revision:
                continue
            CampaignReset.objects.filter(campaigncollectionitem__collection=paused, status='held').update(status='ready')
            resume_status = paused.telemetry.pop('resume_status_after_employee_reload', 'collecting')
            paused.status = resume_status if resume_status in {'collecting', 'ready', 'blocked'} else 'collecting'
            paused.telemetry.pop('resume_after_employee_reload', None)
            paused.save(update_fields=['status','telemetry','updated_at'])
    CampaignCollection.objects.filter(status__in=OPEN, created_at__lt=now-timedelta(days=7)).update(status='expired',error_code='timeout')
    due = CampaignCollection.objects.filter(status='collecting').filter(Q(retry_at__isnull=True)|Q(retry_at__lte=now)).filter(Q(lease_until__isnull=True)|Q(lease_until__lte=now))
    for uuid in due.values_list('pk',flat=True)[:100]:dispatch(uuid)
    # A last account may set the batch ready without scheduling another step.
    # Recover its publication independently of source collection or minute slots.
    from .campaign_schedule import publish_scheduled_collection
    from .models import CampaignSchedule
    for connection_id, collection_id in CampaignSchedule.objects.filter(
            enabled=True, mode='selective', collection__status='ready').values_list('connection_id', 'collection_id'):
        publish_scheduled_collection.delay(str(connection_id), str(collection_id))
    from .employee_cpqc import publish_employee_collection
    for uuid in CampaignCollection.objects.filter(telemetry__kind='employee_day', status__in=['collecting','ready']).values_list('pk',flat=True):
        publish_employee_collection.delay(str(uuid))


@shared_task(name='crm_domain.advance_collection', acks_late=True, reject_on_worker_lost=True, soft_time_limit=650, time_limit=660)
def advance_collection(uuid):
    stop_closed()
    now = timezone.now(); lease = uuid4()
    with transaction.atomic():
        batch = CampaignCollection.objects.select_for_update(skip_locked=True).filter(pk=uuid).first()
        if not batch or batch.status!='collecting' or (batch.lease_until and batch.lease_until>now) or (batch.retry_at and batch.retry_at>now):return
        batch.lease_id=lease;batch.lease_until=now+timedelta(minutes=12);batch.save()
    continue_now = False
    try:
        continue_now = step(batch) is True
    except Exception:
        CampaignCollection.objects.filter(pk=uuid,lease_id=lease,status='collecting').update(status='blocked',error_code='internal')
    finally:
        CampaignCollection.objects.filter(pk=uuid,lease_id=lease).update(lease_until=None,lease_id=None,updated_at=timezone.now())
    if continue_now:
        if batch.selective:
            # Wake publication after a complete account, instead of waiting up to
            # one Beat minute. The handler rechecks current schedule and permission.
            if batch.telemetry.get('kind') == 'employee_day':
                from .employee_cpqc import publish_employee_collection
                transaction.on_commit(lambda: publish_employee_collection.delay(str(batch.pk)))
            else:
                from .campaign_schedule import publish_scheduled_collection
                transaction.on_commit(lambda: publish_scheduled_collection.delay(str(batch.connection_id), str(batch.pk)))
        # Release the lease before dispatch. The next delivery rechecks pause,
        # revision, cooldown and lease; Beat remains the durable recovery path.
        transaction.on_commit(lambda: dispatch(uuid))


def step(batch):
    if batch.telemetry.get('kind') == 'employee_day':
        from .automation_context import automation_context
        from .employee_cpqc import scope
        ctx=automation_context(batch.actor_uuid,batch.connection.team_uuid)
        scope(ctx,{'team':str(batch.connection.team_uuid),'employee':batch.telemetry['employee'],'date':str(batch.date_from)})
    expire()
    with transaction.atomic():
        connection = CampaignConnection.objects.select_for_update().get(pk=batch.connection_id)
        current = CampaignCollection.objects.select_for_update().get(pk=batch.pk)
        if current.status!='collecting':return
        # Pause is cooperative: let the outstanding reader request drain before
        # starting the employee/day run. Never clear another worker's lease.
        if CampaignCollection.objects.filter(
                connection=connection, status='paused', lease_until__gt=timezone.now()).exclude(pk=current.pk).exists():
            current.retry_at=timezone.now()+timedelta(seconds=5)
            current.save(update_fields=['retry_at'])
            return
        require_current(current.date_from,current.date_to)
        if not current.selective:
            from .models import CampaignSchedule
            if CampaignSchedule.objects.filter(connection=connection,collection=current,enabled=True,mode='selective',deferred_collection__isnull=True,next_run_at__lte=timezone.now()).exists():
                return  # Quiesce the legacy run before a checkpoint-preserving handover.
        if current.selective and current.telemetry.get('kind') in {'daily_audit','history_audit'}:
            from .models import CampaignSchedule
            from .selective_sync import audit_quiet_until
            # ADR-0078: stop background audits before a slot so they do not raise
            # the shared Meta usage tier the slot will then have to wait on.
            if CampaignSchedule.objects.filter(connection=connection,enabled=True,mode='selective',next_run_at__lte=audit_quiet_until(timezone.now())).exists():
                return  # Yield at an account boundary; schedule tick preserves and defers this batch.
        if current.created_at < timezone.now()-timedelta(days=7):
            current.status='expired';current.error_code='timeout';current.save();return
        if connection.revision!=batch.revision or connection.source_revision!=batch.source_revision or current.items.filter(account__available=False).exists():
            current.status='blocked';current.error_code='revision';current.save();return
        retry = team_cooldown(connection)
        if retry:
            current.retry_at=retry;current.error_code='rate_limit';current.save();return
        pending = [
            i for i in current.items.select_related('job', 'account').defer(
                'job__payload', 'job__resolved').order_by('pk')
            if (not i.job or i.job.status not in {'ready', 'complete'})
            and not isolated_failure(current, i)
        ]
        fatal = next((i for i in pending if i.job and i.job.error_code in FATAL), None)
        if fatal:
            current.status='blocked';current.error_code=fatal.job.error_code;current.save();return
        # Untouched accounts first, then oldest failed attempt. Never skip a
        # source-wide cooldown; rotate only after that cooldown has elapsed.
        eligible = [i for i in pending if i.attempts < 3 or (i.job and i.job.error_code in FATAL)]
        eligible.sort(key=lambda i: (i.priority, i.job is not None, i.job.created_at if i.job else current.created_at, i.pk))
        item = eligible[0] if eligible else (pending[0] if pending else None)
        if item is None:
            current.status='ready';current.error_code='';current.retry_at=None;current.save();return
        if (current.telemetry.get('shared_scope') or current.telemetry.get('known_only')) and not item.job:
            from .employee_cpqc import reusable_snapshot
            reused = reusable_snapshot(current, item.account, item.date_from or current.date_from)
            if reused:
                item.job = reused
                item.evidence = {**item.evidence, 'reused': True, 'difference': '0',
                    'checked_at': timezone.now().isoformat()}
                item.save(update_fields=['job', 'evidence'])
                return True
        if item.job and item.job.status in {'queued','running'}:
            # An interrupted delivery is retried after the bounded ten-minute reset lifetime.
            current.retry_at=timezone.now()+timedelta(seconds=30);current.save();return
        if item.job and item.job.error_code in FATAL:
            current.status='blocked';current.error_code=item.job.error_code;current.save();return
        if item.attempts>=3:
            current.status='blocked';current.error_code=item.job.error_code or 'internal';current.save();return
        competing = CampaignReset.objects.filter(account=item.account,status__in=['queued','running','ready'])
        # Park saved payloads using the existing held state, releasing the
        # per-account unique slot without weakening its running-request lock.
        competing.filter(status='ready', campaigncollectionitem__collection__status='paused').update(status='held')
        if competing.exists():
            current.retry_at=timezone.now()+timedelta(seconds=30);current.save();return
        job = CampaignReset.objects.create(account=item.account,revision=batch.revision,source_revision=account_source(item.account)[1],actor_uuid=batch.actor_uuid,
            date_from=item.date_from or batch.date_from,date_to=item.date_to,currency=item.account.currency,timezone=item.account.timezone,insights_only=True)
        item.job=job;item.attempts+=1;item.save()
        group = [(item, job)]
        # Opt in only for scheduled CPQC. Employee reloads and full campaign
        # collection keep their original path. Never change priority or period.
        grouped = (os.getenv('FACEBOOK_CPQC_GROUP_READ', '0') == '1' and current.selective
                and current.telemetry.get('kind') in SCHEDULED_KINDS
                and not current.telemetry.get('shared_scope') and not current.telemetry.get('known_only')
                and item.attempts == 1)
        if grouped:
            for extra in eligible[1:]:
                if len(group) >= 3:
                    break
                if (extra.job or extra.attempts or extra.priority != item.priority
                        or (extra.date_from or current.date_from, extra.date_to) != (job.date_from, job.date_to)):
                    continue
                if CampaignReset.objects.filter(account=extra.account, status__in=['queued','running','ready']).exists():
                    continue
                if account_source(extra.account)[1] != job.source_revision:
                    continue  # ADR-0124: one group reads with one token
                extra_job = CampaignReset.objects.create(account=extra.account, revision=batch.revision,
                    source_revision=job.source_revision, actor_uuid=batch.actor_uuid,
                    date_from=job.date_from, date_to=job.date_to, currency=extra.account.currency,
                    timezone=extra.account.timezone, insights_only=True)
                extra.job=extra_job;extra.attempts+=1;extra.save()
                group.append((extra, extra_job))
        current.error_code='';current.retry_at=None;current.save()
    collect_started = time.monotonic()
    collect_wall_started = timezone.now()
    from .cost_group import collect_cost_group, run_read_enabled
    # ADR-0078: inside a verified run a lone account also avoids the
    # per-account permission and metadata requests of the legacy path.
    if len(group) > 1 or (grouped and run_read_enabled()):
        collect_cost_group([entry[1] for entry in group], collection_id=batch.pk)
    else:
        collect_campaigns(str(job.pk))
    for _, collected in group:
        collected.refresh_from_db()
    if batch.selective:
        from .selective_sync import record_evidence
        record_evidence(item.pk, {'collection_seconds':round(time.monotonic()-collect_started,3),
            'collection_intervals':[[collect_wall_started.isoformat(),timezone.now().isoformat()]]}, additive=True)
    with transaction.atomic():
        current=CampaignCollection.objects.select_for_update().get(pk=batch.pk)
        if current.status!='collecting':return
        require_current(current.date_from,current.date_to)
        current.error_code='';current.retry_at=None
        can_continue = True
        for member, collected in group:
            member.job = collected
            if collected.status == 'ready' or isolated_failure(current, member):
                continue
            can_continue = False
            current.error_code=collected.error_code
            if collected.error_code=='rate_limit':
                current.retry_at=collected.retry_at or timezone.now()+timedelta(minutes=2)
                CampaignCollectionItem.objects.filter(pk=member.pk).update(attempts=max(0,member.attempts-1))
            elif collected.error_code in FATAL:
                current.status='blocked'
            elif current.retry_at is None:
                current.retry_at=timezone.now()+timedelta(seconds=60)
        current.save()
        return can_continue
