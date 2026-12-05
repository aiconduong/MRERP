"""Team-scoped read-only Facebook source. No business AdCost writes."""
import json
import re
import time
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from celery import shared_task
from django.conf import settings
from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.utils.decorators import method_decorator
from django.views.decorators.debug import sensitive_post_parameters, sensitive_variables
from rest_framework.exceptions import PermissionDenied, ValidationError, NotFound
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework import serializers
from drf_spectacular.utils import extend_schema, inline_serializer, OpenApiParameter

from .facebook_client import MetaClient, MetaError, MESSAGES
from .models import CampaignConnection, CampaignAccount, CampaignReset, CampaignRecognition, CampaignCoverage, CampaignDay, WriteLock
from .report_cache import cached_report
from .facebook_tokens import account_source, fresh_source

ACTIVE = ['queued', 'running', 'ready']


def days(start, end):
    return [start + timedelta(days=n) for n in range((end - start).days + 1)]


def identifier(value):
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        raise ValidationError('UUID không hợp lệ.') from None


def allowed_team(ctx, value):
    team = identifier(value)
    if team not in {t['uuid'] for t in ctx['teams']}:
        raise PermissionDenied('Team ngoài phạm vi được cấp.')
    return team


def references(ctx):
    return ctx.get('performance_employees', ctx['employees'])


def recognizable(name, refs):
    normalized = ' '.join(name.upper().split())
    found = []
    for employee in refs:
        code = ' '.join(employee['code'].upper().split())
        if code and normalized.startswith(code) and (len(normalized) == len(code) or normalized[len(code)] in ' -_|:/.,()[]'):
            found.append(employee)
    return found[0] if len(found) == 1 else None


def expire():
    CampaignReset.objects.filter(status__in=['queued','running'], created_at__lte=timezone.now() - timedelta(minutes=10)).update(status='failed', error_code='timeout', finished_at=timezone.now(), payload={})
    CampaignReset.objects.filter(status='ready', created_at__lte=timezone.now() - timedelta(days=1)).exclude(campaigncollectionitem__collection__status__in=['collecting','ready','blocked','paused']).update(status='failed', error_code='timeout', finished_at=timezone.now(), payload={})


def cooldown(source_revision):
    return CampaignReset.objects.filter(source_revision=source_revision, retry_at__gt=timezone.now()).order_by('-retry_at').values_list('retry_at', flat=True).first()


def record_cooldown(job, error):
    if error.code != 'rate_limit': return None
    # Rotating accounts must not reset a shared source's exponential backoff.
    window = timezone.now()-timedelta(hours=1)
    last_success = CampaignReset.objects.filter(source_revision=job.source_revision, status__in=['ready','complete'], fetched_at__gte=window).order_by('-fetched_at').values_list('fetched_at',flat=True).first()
    previous = CampaignReset.objects.filter(source_revision=job.source_revision, error_code='rate_limit', created_at__gte=last_success or window).count()
    with transaction.atomic():
        current=CampaignReset.objects.select_for_update().get(pk=job.pk)
        attempts=current.payload.get('_rate_limit_attempts',0) if current.status=='ready' else previous
        delay = max(error.retry_after, min(1800, 120 * 2 ** min(attempts, 4)))
        retry_at = timezone.now() + timedelta(seconds=delay)
        current.retry_at=retry_at
        if current.status=='ready':current.payload={**current.payload,'_rate_limit_attempts':attempts+1}
        current.save(update_fields=['retry_at','payload'])
    return retry_at


def account_info(account):
    today = timezone.now().astimezone(ZoneInfo(account.timezone)).date()
    return {'uuid': str(account.uuid), 'account_id': account.account_id, 'name': account.name, 'currency': account.currency,
            'timezone': account.timezone, 'today': str(today), 'default_from': str(today - timedelta(days=7)), 'default_to': str(today - timedelta(days=1))}


def run_info(run):
    return {'uuid': str(run.uuid), 'account_uuid': str(run.account_id), 'from': str(run.date_from), 'to': str(run.date_to),
            'status': run.status, 'created_at': run.created_at, 'fetched_at': run.fetched_at, 'finished_at': run.finished_at,
            'error_code': run.error_code, 'error': MESSAGES.get(run.error_code, 'Kết nối đã thay đổi; hãy lấy lại dữ liệu.') if run.error_code else '', 'revision': run.revision, 'retry_at':run.retry_at}


def visible(ctx, row):
    person = row.get('employee_uuid')
    if ctx['role'] == 'ceo':
        return True
    active = {e['uuid']: e for e in references(ctx)}
    if not person or person not in active or active[person]['team_uuid'] != row.get('team_uuid'):
        return False
    if row.get('team_uuid') not in {t['uuid'] for t in ctx['teams']}:
        return False
    return ctx.get('team_read_access') or ctx['role'] == 'leader' or person == ctx['employee_uuid']


def accounts_in_scope(ctx, team):
    result = CampaignAccount.objects.filter(connection__team_uuid=team, available=True).select_related('connection')
    if ctx['role'] == 'ads' and not ctx.get('team_read_access'):
        # A shared account is disclosed only after at least one own campaign was published.
        ids = CampaignDay.objects.filter(reset__account__in=result, reset__status='complete', employee_uuid=ctx['employee_uuid'], team_uuid=team).values_list('reset__account_id', flat=True)
        result = result.filter(pk__in=ids)
    return result


class CampaignView(APIView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        published_read = (request.method in {'GET', 'HEAD'} and request.auth.get('team_read_access')
                          and type(self).__name__ in {'CampaignReportView', 'CostDetailsView'})
        if request.auth['role'] not in {'ceo', 'leader', 'ads'} and not published_read:
            raise PermissionDenied('Vai trò này không có quyền truy cập campaign Facebook.')
        if request.method == 'POST' and not isinstance(request.data, dict):
            raise ValidationError('Yêu cầu phải là một JSON object.')

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response['Cache-Control'] = 'private, no-store'
        return response


@method_decorator(sensitive_post_parameters('token'), name='dispatch')
class ConnectionsView(CampaignView):
    @extend_schema(parameters=[OpenApiParameter('team', str, required=True)], responses={200: dict})
    def get(self, request):
        team = allowed_team(request.auth, request.query_params.get('team'))
        connection = CampaignConnection.objects.filter(team_uuid=team).first()
        return Response({'configured': bool(connection), 'revision': connection.revision if connection else 0,
                         'accounts': [account_info(a) for a in accounts_in_scope(request.auth, team)]})

    @extend_schema(request=inline_serializer(name='ManagedFacebookConnectionInput', fields={'team': serializers.UUIDField(), 'revision': serializers.IntegerField(min_value=0), 'account_ids': serializers.ListField(child=serializers.CharField(), allow_empty=False, max_length=1000)}), responses={200: dict, 400: dict, 403: dict, 409: dict})
    @sensitive_variables()
    def post(self, request):
        if request.auth['role'] == 'ads':
            raise PermissionDenied()
        team = allowed_team(request.auth, request.data.get('team'))
        if request.auth['role'] != 'ceo':
            raise PermissionDenied('Chỉ CEO được cấp tài khoản nguồn cho Team.')
        if set(request.data) - {'team','revision','account_ids'}:
            raise ValidationError('Không nhận token hoặc trường ngoài cấu hình nguồn.')
        selected = request.data.get('account_ids', [])
        if not isinstance(selected,list) or not 1 <= len(selected) <= 1000 or any(not isinstance(v,str) or not re.fullmatch(r'act_\d{1,40}',v) for v in selected):
            raise ValidationError('Chọn rõ ít nhất một Account ID; không tự cấp toàn bộ nguồn.')
        try:
            client = MetaClient(deadline=time.monotonic() + 90)
            client.verify_read_only()
            accounts = {}
            for raw in client.pages('me/adaccounts', {'fields': 'id,name,currency,timezone_name'}):
                data = validate_account(raw)
                if data['account_id'] in accounts and accounts[data['account_id']] != data:
                    raise MetaError('invalid_data')
                accounts[data['account_id']] = data
                if len(accounts) > 1000:
                    raise MetaError('invalid_data')
            if not accounts or set(selected) - set(accounts):
                raise MetaError('permission')
            with transaction.atomic():
                WriteLock.objects.get_or_create(pk=1)
                WriteLock.objects.select_for_update().get(pk=1)
                connection = CampaignConnection.objects.select_for_update().filter(team_uuid=team).first()
                current = connection.revision if connection else 0
                if request.data.get('revision', 0) != current:
                    return Response({'detail': 'Kết nối đã thay đổi. Tải lại trước khi lưu.'}, status=409)
                connection = connection or CampaignConnection(team_uuid=team)
                connection.revision = current + 1
                connection.source_id = "legacy"
                connection.source_revision = client.revision
                connection.save()
                CampaignAccount.objects.filter(connection=connection).update(available=False)
                for key, data in accounts.items():
                    if not selected or key in selected:
                        existing = CampaignAccount.objects.filter(connection=connection, account_id=key).first()
                        if existing and (existing.currency != data['currency'] or existing.timezone != data['timezone']) and CampaignCoverage.objects.filter(account=existing).exists():
                            raise MetaError('invalid_data')
                        CampaignAccount.objects.update_or_create(connection=connection, account_id=key, defaults={k: v for k, v in data.items() if k != 'account_id'} | {'available': True})
                CampaignReset.objects.filter(account__connection=connection, status__in=ACTIVE).update(status='failed', error_code='revision', finished_at=timezone.now(), payload={})
                # ADR-0108: the shared source gets the same read schedule as a Team's own token.
                from .team_cost_setup import ensure
                ensure(connection, request.auth['employee_uuid'])
            return Response({'configured': True, 'revision': connection.revision, 'accounts': [account_info(a) for a in accounts_in_scope(request.auth, team)]})
        except MetaError as exc:
            return Response({'detail': str(exc)}, status=400)
        except OSError:
            return Response({'detail': 'Không kết nối được dịch vụ đọc.'}, status=503)


def validate_account(raw):
    if not isinstance(raw, dict) or not re.fullmatch(r'act_\d{1,40}', str(raw.get('id', ''))) or not re.fullmatch(r'[A-Z]{3}', str(raw.get('currency', ''))) or not isinstance(raw.get('name'), str) or len(raw['name']) > 255:
        raise MetaError('invalid_data')
    try:
        ZoneInfo(raw['timezone_name'])
    except (KeyError, TypeError, ValueError, ZoneInfoNotFoundError):
        raise MetaError('invalid_data') from None
    return {'account_id': raw['id'], 'name': raw['name'], 'currency': raw['currency'], 'timezone': raw['timezone_name']}


def period(data, today=None):
    try:
        start, end = date.fromisoformat(data.get('from', '')), date.fromisoformat(data.get('to', ''))
    except (ValueError, TypeError):
        raise ValidationError('Chọn ngày bắt đầu và kết thúc.') from None
    if not 0 <= (end - start).days <= 30 or (today and end > today):
        raise ValidationError('Chọn tối đa 31 ngày, không lấy ngày tương lai.')
    return start, end


class ResetsView(CampaignView):
    @extend_schema(parameters=[OpenApiParameter('team', str, required=True)], responses={200: dict})
    def get(self, request):
        team = allowed_team(request.auth, request.query_params.get('team'))
        expire()
        jobs = CampaignReset.objects.filter(account__in=accounts_in_scope(request.auth, team))
        from .history_access import visible
        jobs = visible(visible(jobs, request.auth, 'date_from'), request.auth, 'date_to')
        if request.auth['role'] == 'ads':
            jobs = jobs.filter(actor_uuid=request.auth['employee_uuid'])
        return Response({'results': [run_info(j) for j in jobs.order_by('-created_at')[:50]]})

    @extend_schema(request=inline_serializer(name='CampaignResetInput', fields={'account_uuid': serializers.UUIDField(), 'from': serializers.DateField(), 'to': serializers.DateField()}), responses={202: dict, 403: dict, 409: dict, 429: dict})
    def post(self, request):
        account = CampaignAccount.objects.select_related('connection').filter(pk=identifier(request.data.get('account_uuid')), available=True).first()
        if not account:
            raise NotFound()
        team = allowed_team(request.auth, str(account.connection.team_uuid))
        if not accounts_in_scope(request.auth, team).filter(pk=account.pk).exists():
            raise PermissionDenied()
        start, end = period(request.data, timezone.now().astimezone(ZoneInfo(account.timezone)).date())
        from .current_month import require_current
        require_current(start,end)
        with transaction.atomic():
            connection = CampaignConnection.objects.select_for_update().get(pk=account.connection_id)
            account.refresh_from_db()
            if not account.available:
                raise PermissionDenied()
            expire()
            source_id, source_revision = fresh_source(account.pk)  # ADR-0124: the token that reads this account
            retry_at = cooldown(source_revision)
            if retry_at:
                return Response({'detail':'Nguồn đang nghỉ theo giới hạn truy vấn. Sẽ tiếp tục phần còn thiếu.', 'code':'rate_limit', 'retry_at':retry_at},status=429)
            job = CampaignReset.objects.filter(account=account, status__in=ACTIVE).first()
            if job:
                if job.date_from == start and job.date_to == end and job.revision == connection.revision:
                    # Staff cannot read another actor's reset UUID/history.
                    if request.auth['role'] == 'ads' and str(job.actor_uuid) != request.auth['employee_uuid']:
                        return Response({'detail': 'Nguồn đang được làm mới. Thử lại sau.'}, status=409)
                    return Response(run_info(job), status=202)
                return Response({'detail': 'Tài khoản đang lấy kỳ khác. Chờ hoàn tất rồi thử lại.'}, status=409)
            if CampaignReset.objects.filter(account=account, actor_uuid=request.auth['employee_uuid'], created_at__gt=timezone.now() - timedelta(seconds=60)).exists():
                return Response({'detail': 'Vui lòng chờ 60 giây giữa hai lần reset.'}, status=429)
            job = CampaignReset.objects.create(account=account, revision=connection.revision, actor_uuid=request.auth['employee_uuid'], date_from=start, date_to=end, currency=account.currency, timezone=account.timezone, source_revision=source_revision)
        try:
            collect_campaigns.apply_async(args=[str(job.uuid)], retry=False)
        except Exception:
            CampaignReset.objects.filter(pk=job.pk).update(status='failed', error_code='queue', finished_at=timezone.now())
            job.refresh_from_db()
        return Response(run_info(job), status=202)


class ResetProgressView(CampaignView):
    @extend_schema(parameters=[OpenApiParameter('team',str,required=True),OpenApiParameter('from',str,required=True),OpenApiParameter('to',str,required=True),OpenApiParameter('since',str)],responses={200:dict})
    def get(self,request):
        team=allowed_team(request.auth,request.query_params.get('team'))
        start,end=period(request.query_params)
        expire()
        accounts=list(accounts_in_scope(request.auth,team).order_by('name','uuid'))
        jobs=CampaignReset.objects.filter(account__in=accounts,date_from=start).defer('payload','resolved').order_by('-created_at')
        if request.query_params.get('since'):
            try:since=parse_datetime(request.query_params['since'])
            except ValueError:since=None
            if since is None or timezone.is_naive(since):raise ValidationError('Mốc làm mới không hợp lệ.')
            jobs=jobs.filter(created_at__gte=since)
        if request.auth['role']=='ads':jobs=jobs.filter(actor_uuid=request.auth['employee_uuid'])
        latest={}
        ends={a.pk:min(end,timezone.now().astimezone(ZoneInfo(a.timezone)).date()) for a in accounts}
        revisions={a.pk:(a.connection.revision,account_source(a)[1]) for a in accounts}
        for job in jobs:
            if (job.revision,job.source_revision)!=revisions[job.account_id]:continue
            if job.account_id not in latest and job.date_to==ends[job.account_id]:latest[job.account_id]=job
        retry_at=max((v for revision in {r for _, r in revisions.values()} if (v:=cooldown(revision))),default=None)
        # Published coverage survives credential rotation and is independent of active jobs.
        covered = {}
        for aid, day in CampaignCoverage.objects.filter(account__in=accounts, date__range=(start,end), reset__status='complete').values_list('account_id','date'):
            covered.setdefault(aid, set()).add(day)
        published_accounts = []
        for account in accounts:
            observed = sorted(covered.get(account.pk, set()))
            expected_days = max(0, (ends[account.pk] - start).days + 1)
            published_accounts.append(dict(account_info(account),
                job=run_info(latest[account.pk]) if account.pk in latest else None,
                covered_days=len(observed), expected_days=expected_days,
                covered_from=str(observed[0]) if observed else None,
                covered_to=str(observed[-1]) if observed else None,
                coverage_complete=bool(expected_days) and len(observed)==expected_days))
        return Response({'accounts':published_accounts, 'retry_at':retry_at})


def scoped_run(request, uuid):
    expire()
    job = CampaignReset.objects.select_related('account__connection').filter(pk=uuid).first()
    if not job:
        raise NotFound()
    team = allowed_team(request.auth, str(job.account.connection.team_uuid))
    if request.auth['role'] == 'ads' and (str(job.actor_uuid) != request.auth['employee_uuid'] or not accounts_in_scope(request.auth, team).filter(pk=job.account_id).exists()):
        raise PermissionDenied()
    return job


class ResetView(CampaignView):
    @extend_schema(responses={200: dict, 403: dict, 404: dict})
    def get(self, request, uuid):
        return Response(run_info(scoped_run(request, uuid)))


@shared_task(name='crm_domain.collect_campaigns', acks_late=True, reject_on_worker_lost=True, soft_time_limit=590, time_limit=600)
@sensitive_variables('token', 'client')
def collect_campaigns(uuid):
    return _collect_campaigns(uuid)


def _collect_campaigns(uuid, prepared_client=None):
    from .current_month import stop_closed
    stop_closed()
    expire()
    if not CampaignReset.objects.filter(pk=uuid, status='queued').update(status='running'):
        return
    job = CampaignReset.objects.select_related('account__connection', 'account__token').get(pk=uuid)
    try:
        from .current_month import require_current
        require_current(job.date_from,job.date_to)
        remaining = 600 - (timezone.now() - job.created_at).total_seconds()
        client = prepared_client or MetaClient(deadline=time.monotonic() + max(0, remaining), source=account_source(job.account)[0], expected_revision=job.source_revision or "invalid")
        if prepared_client is not None:
            client.validate_job(job)
        client.fetch_period=(job.date_from,job.date_to)
        if job.insights_only and getattr(settings,'FACEBOOK_COMBINED_READ',False):
            client.prepare_account_insights(job.account.account_id, job.date_from, job.date_to, cost_only=True)
        info = validate_account(client.get(job.account.account_id, {'fields': 'id,name,currency,timezone_name'}))
        if info['account_id'] != job.account.account_id or info['currency'] != job.currency or info['timezone'] != job.timezone:
            raise MetaError('invalid_data')
        catalog = {}
        for row in ([] if job.insights_only else client.pages(f'{job.account.account_id}/campaigns', {'fields': 'id,name,status'})):
            if not isinstance(row, dict) or not re.fullmatch(r'\d{1,80}', str(row.get('id', ''))) or not isinstance(row.get('name'), str) or not isinstance(row.get('status'), str):
                raise MetaError('invalid_data')
            data = {'id': row['id'], 'name': row['name'], 'status': row['status']}
            if row['id'] in catalog and catalog[row['id']] != data:
                raise MetaError('invalid_data')
            catalog[row['id']] = data
            if len(catalog) > 10000:
                raise MetaError('invalid_data')
        spend = {}; leads = {}
        collect_conversions = not job.insights_only
        lead_query = {'action_type': 'offsite_conversion.fb_pixel_complete_registration', 'action_report_time': 'impression', 'use_unified_attribution_setting': True} if collect_conversions else {}
        fields = 'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency'
        params = {'fields': fields + (',actions' if collect_conversions else ''), 'level': 'campaign', 'time_increment': 1,
                  'time_range': json.dumps({'since': str(job.date_from), 'until': str(job.date_to)})}
        for row in client.pages(f'{job.account.account_id}/insights', params):
            try:
                day, amount = date.fromisoformat(row['date_start']), Decimal(row['spend'])
                lead = Decimal(row['website_leads']) if collect_conversions else None
                campaign = row['campaign_id']
                valid = (row['date_start'] == row['date_stop'] and job.date_from <= day <= job.date_to and
                         str(row['account_id']) == job.account.account_id.removeprefix('act_') and row['account_currency'] == job.currency and
                         re.fullmatch(r'\d{1,80}', campaign) and isinstance(row['campaign_name'], str) and amount.is_finite() and 0 <= amount < Decimal('1e18') and amount.as_tuple().exponent >= -6 and
                         (lead is None or lead.is_finite() and 0 <= lead < Decimal('1e18') and lead.as_tuple().exponent >= -6))
            except (KeyError, TypeError, ValueError, InvalidOperation):
                valid = False
            if not valid:
                raise MetaError('invalid_data')
            key = f'{campaign}:{day}'
            if key in spend and (Decimal(spend[key]) != amount or collect_conversions and Decimal(leads[key]) != lead):
                raise MetaError('invalid_data')
            spend[key] = str(amount)
            if collect_conversions:
                leads[key] = str(lead)
            # Insights can contain archived campaigns absent from current inventory.
            if job.insights_only and campaign in catalog and catalog[campaign]['name'] != row['campaign_name']:
                raise MetaError('invalid_data')
            if campaign not in catalog:
                catalog[campaign] = {'id': campaign, 'name': row['campaign_name'], 'status': 'INSIGHTS' if job.insights_only else 'HISTORICAL'}
            if len(spend) > 100000 or len(catalog) > 10000:
                raise MetaError('invalid_data')
        if (timezone.now() - job.created_at).total_seconds() >= 600:
            raise MetaError('timeout')
        client.verify_read_only()
        require_current(job.date_from,job.date_to)
        with transaction.atomic():
            connection = CampaignConnection.objects.select_for_update().get(pk=job.account.connection_id)
            if connection.revision != job.revision or fresh_source(job.account_id)[1] != job.source_revision:
                raise MetaError('revision')
            CampaignReset.objects.filter(pk=job.pk, status='running').update(status='ready', payload={'catalog': list(catalog.values()), 'spend': spend, 'website_leads': leads}, lead_query=lead_query, fetched_at=timezone.now())
    except Exception as exc:
        from .current_month import allowed
        code = 'period_closed' if not allowed(job.date_from,job.date_to) else (exc.code if isinstance(exc, MetaError) else 'internal')
        if isinstance(exc,MetaError): record_cooldown(job,exc)
        CampaignReset.objects.filter(pk=job.pk, status__in=ACTIVE).update(status='failed', error_code=code, finished_at=timezone.now(), payload={})
    finally:
        from .models import CampaignCollectionItem
        item = CampaignCollectionItem.objects.filter(job_id=job.pk, collection__selective=True).first()
        if item:
            from .selective_sync import record_evidence
            client_obj = locals().get('client')
            counts = {k: getattr(client_obj, attr, 0) for k, attr in [('reader_requests', 'request_count'), ('pages', 'page_count')]}
            record_evidence(item.pk, {**{k:v for k,v in counts.items() if isinstance(v,int)}, **{f'reader_{k}_seconds':round(v,3) for k,v in getattr(client_obj,'operation_seconds',{}).items()}, **{f'source_{k}':round(v,3) for k,v in getattr(client_obj,'source_metrics',{}).items()}}, additive=True)


class PublishView(CampaignView):
    @extend_schema(request=None, responses={200: dict, 403: dict, 409: dict})
    def post(self, request, uuid):
        checked = scoped_run(request, uuid)
        from .current_month import require_current
        if checked.status != 'complete': require_current(checked.date_from,checked.date_to)
        from .models import CampaignCollectionItem
        if CampaignCollectionItem.objects.filter(job=checked, collection__selective=True).exists():
            return Response({'detail':'Lượt chọn lọc được tự đối chiếu trước khi công bố.'}, status=409)
        if checked.status != "complete":
            retry_at=cooldown(checked.source_revision)
            if retry_at:return Response({'detail':'Đang chờ hạn mức nguồn phục hồi.', 'code':'rate_limit','retry_at':retry_at},status=429)
            try:
                MetaClient(deadline=time.monotonic()+30, source=account_source(checked.account)[0], expected_revision=checked.source_revision or "invalid").verify_read_only()
            except MetaError as error:
                retry_at=record_cooldown(checked,error)
                return Response({"detail":str(error),"code":error.code,'retry_at':retry_at},status=409)
        return publish_ready(checked, request.auth)


def publish_ready(checked, ctx, *, batch_source_revision=None, source_refs=None, employee_scope=None):
    with transaction.atomic():
        # Same lock order as connection replacement; global lock serializes shared accounts' recognition.
        WriteLock.objects.get_or_create(pk=1)
        WriteLock.objects.select_for_update().get(pk=1)
        connection = CampaignConnection.objects.select_for_update().get(pk=checked.account.connection_id)
        job = CampaignReset.objects.select_for_update().select_related('account').get(pk=checked.pk)
        if job.status == 'complete':
            return Response(run_info(job))
        from .current_month import require_current
        require_current(job.date_from,job.date_to)
        if job.status != 'ready' or connection.revision != job.revision or not job.account.available:
            return Response({'detail': 'Tác vụ chưa sẵn sàng hoặc kết nối đã thay đổi.'}, status=409)
        # Rotation can succeed in the reader even if the CRM response was lost.
        # ADR-0124: the job must still match the token that reads its account now (Token 1 or a later one).
        source_id, source_revision = fresh_source(job.account_id)
        if source_revision != job.source_revision:
            return Response({'detail': MESSAGES['revision'], 'code': 'revision'}, status=409)
        if batch_source_revision is None:
            try:
                MetaClient(deadline=time.monotonic()+30, source=source_id, expected_revision=job.source_revision or 'invalid').verify_read_only()
            except MetaError as error:
                return Response({'detail':str(error),'code':error.code},status=409)
        observed = job.fetched_at.astimezone(ZoneInfo(job.timezone)).date()
        from .campaign_identity import source_references, repairable_history
        if source_refs is None:
            source_refs = source_references(references(ctx))
        result = []
        for campaign in job.payload['catalog']:
            owner = recognizable(campaign['name'], source_refs)
            recognition, _ = CampaignRecognition.objects.get_or_create(account_id=job.account.account_id, campaign_id=campaign['id'])
            history = recognition.history
            if owner and owner['code'] not in {e['code'] for e in references(ctx)}:
                history = repairable_history(history, owner, lambda name: recognizable(name, source_refs))
            assignment = {'employee_uuid': owner['uuid'] if owner else None, 'team_uuid': owner['team_uuid'] if owner else None,
                          'employee_name': owner['name'] if owner else '', 'employee_code': owner['code'] if owner else ''}
            event = assignment | {'name': campaign['name'], 'observed_at': job.fetched_at.isoformat()}
            if not history:
                history = [event | {'from': '0001-01-01', 'basis': 'first_observation'}]
            elif history[-1]['employee_uuid'] != assignment['employee_uuid'] or history[-1]['team_uuid'] != assignment['team_uuid']:
                # Never reinterpret a foreign Team because its refs are intentionally hidden from this actor.
                foreign = history[-1]['team_uuid'] and history[-1]['team_uuid'] not in {t['uuid'] for t in ctx['teams']}
                if not foreign and job.fetched_at.isoformat() >= history[-1]['observed_at']:
                    history = [h for h in history if h['from'] < observed.isoformat()]
                    history += [event | {'employee_uuid': None, 'team_uuid': None, 'employee_name': '', 'employee_code': '', 'from': observed.isoformat(), 'basis': 'review_required'},
                                event | {'from': (observed + timedelta(days=1)).isoformat(), 'basis': 'observed_change'}]
            recognition.history = history
            recognition.observations.append({'name': campaign['name'], 'observed_at': job.fetched_at.isoformat(), 'reset_uuid': str(job.uuid)})
            recognition.save(update_fields=['history', 'observations'])
            for day in days(job.date_from, job.date_to):
                if job.insights_only and f"{campaign['id']}:{day}" not in job.payload['spend']:
                    continue
                attribution = next((h for h in reversed(history) if h['from'] <= str(day)), None)
                result.append({'campaign_id': campaign['id'], 'name': campaign['name'], 'source_status': campaign['status'], 'date': str(day),
                               'spend': job.payload['spend'].get(f"{campaign['id']}:{day}", '0'),
                               'website_leads': job.payload.get('website_leads', {}).get(f"{campaign['id']}:{day}", '0' if job.lead_query else None),
                               **({k: attribution[k] for k in ['employee_uuid', 'team_uuid', 'employee_name', 'employee_code', 'basis']} if attribution else {'employee_uuid': None, 'team_uuid': None, 'basis': 'review_required'})})
        require_current(job.date_from,job.date_to)
        CampaignDay.objects.bulk_create([CampaignDay(reset=job, **row) for row in result], batch_size=1000)
        job.payload = {}
        job.status = 'complete'
        job.finished_at = timezone.now()
        job.save(update_fields=['payload', 'status', 'finished_at'])
        for day in days(job.date_from, job.date_to):
            existing=CampaignCoverage.objects.filter(account=job.account,date=day).select_related('reset').first()
            # A deferred historical run may finish after a newer selective fetch.
            # Keep its immutable rows, but never move published coverage backwards.
            if existing and existing.reset.fetched_at and existing.reset.fetched_at>job.fetched_at:
                continue
            if employee_scope:
                from .models import EmployeeCampaignCoverage
                previous = EmployeeCampaignCoverage.objects.filter(account=job.account, date=day, employee_uuid=employee_scope).select_related('reset').first()
                if previous and previous.reset.fetched_at > job.fetched_at:
                    continue
                # A campaign cannot contribute to two employees in mixed snapshots.
                # Reassignment needs a full-account publication with history review.
                new_ids = {r['campaign_id'] for r in result if str(r.get('employee_uuid')) == employee_scope and r['date'] == str(day)}
                from .employee_cpqc import overlays, scoped_rows
                base_covers=[existing] if existing else []
                old_rows=scoped_rows(base_covers,overlays([job.account],day,day,base_covers),day,day)
                if any(r.campaign_id in new_ids and str(r.employee_uuid)!=employee_scope for r in old_rows):
                    raise ValidationError('Campaign đổi người phụ trách; cần đối chiếu toàn nguồn.')
                EmployeeCampaignCoverage.objects.update_or_create(account=job.account, date=day, employee_uuid=employee_scope, defaults={'reset': job})
            else:
                CampaignCoverage.objects.update_or_create(account=job.account, date=day, defaults={'reset': job})
        # ADR-0082: once this publication is committed, older snapshot rows of the same
        # account-days are no longer read by anything; keep only what reports use.
        from .snapshot_purge import purge_after_publication
        published_days = list(days(job.date_from, job.date_to))
        transaction.on_commit(lambda: purge_after_publication(job.account_id, published_days))
        from .report_publication import record_publication
        from .models import CampaignCollectionItem
        selective = CampaignCollectionItem.objects.filter(job=job, collection__selective=True).exists()
        if selective:
            bucket = int(timezone.now().timestamp()) // 30
            record_publication('selective', f'{job.account.connection_id}:{bucket}', job.date_from, job.date_to)
        else:
            record_publication('campaign', job.pk, job.date_from, job.date_to)
        require_current(job.date_from,job.date_to)
    return Response(run_info(job))


class CampaignReportView(CampaignView):
    @extend_schema(parameters=[OpenApiParameter(key, str, required=key in {'team', 'from', 'to'}) for key in ['team', 'from', 'to', 'account', 'employee', 'search', 'unassigned', 'page']], responses={200: dict, 403: dict})
    @cached_report(ttl=60, employee_overlays=False)
    def get(self, request):
        ctx, query = request.auth, request.query_params
        team = allowed_team(ctx, query.get('team'))
        start, end = period(query)
        accounts = accounts_in_scope(ctx, team)
        if query.get('account'):
            account_uuid = identifier(query['account'])
            if not accounts.filter(pk=account_uuid).exists():
                raise PermissionDenied('Tài khoản ngoài phạm vi được xem.')
            accounts = accounts.filter(pk=account_uuid)
        employee = query.get('employee', '')
        if employee and employee not in {e['uuid'] for e in ctx['employees']}:
            raise PermissionDenied()
        if query.get('unassigned') == '1' and ctx['role'] != 'ceo':
            raise PermissionDenied()
        from .ads_units import unit_people
        # ADR-0094: FB is the Team's whole Facebook source; GG (no Google cost source yet) is empty.
        unit_members = unit_people(ctx, team, query.get('unit'))
        try:
            page = int(query.get('page', 1))
            if page < 1:
                raise ValueError()
        except ValueError:
            raise ValidationError('Trang không hợp lệ.') from None
        grouped, totals, sources = {}, {}, []
        complete = bool(accounts)
        for account in accounts:
            totals.setdefault(account.currency, Decimal(0))
            covers = list(CampaignCoverage.objects.filter(account=account, date__range=(start, end)).select_related('reset').defer('reset__payload', 'reset__resolved'))
            covered = {str(c.date): c.reset_id for c in covers}
            enough = len(covered) == len(days(start, end))
            complete &= enough
            sources.append(account_info(account) | {'complete': enough, 'covered_days': len(covered), 'fetched_at': max((c.reset.fetched_at for c in covers), default=None)})
            rows = CampaignDay.objects.filter(reset__account=account, date__range=(start, end), reset__campaigncoverage__date=F('date'), reset__campaigncoverage__account=account)
            rows = rows.filter(Q(team_uuid=team) | Q(employee_uuid__isnull=True)) if ctx['role'] == 'ceo' else rows.filter(team_uuid=team, employee_uuid__in=[e['uuid'] for e in references(ctx) if e['team_uuid'] == team])
            if ctx['role'] == 'ads' and not ctx.get('team_read_access'):
                rows = rows.filter(employee_uuid=ctx['employee_uuid'])
            if employee:
                rows = rows.filter(employee_uuid=employee)
            if unit_members is not None:
                rows = rows.none()
            if query.get('unassigned') == '1':
                rows = rows.filter(employee_uuid__isnull=True)
            if query.get('search'):
                rows = rows.filter(name__icontains=query['search'])
            # The published resets are already loaded once per account above.
            # Avoid constructing the same reset model for every daily campaign.
            from types import SimpleNamespace
            reset_by_id = {cover.reset_id: cover.reset for cover in covers}
            columns = ('campaign_id', 'name', 'source_status', 'employee_uuid',
                       'employee_name', 'employee_code', 'basis', 'date', 'spend', 'reset_id')
            for values in rows.order_by('date', 'pk').values(*columns).iterator(chunk_size=1000):
                row = SimpleNamespace(**values, reset=reset_by_id[values['reset_id']])
                # Scope has already been applied in SQL, before grouping, counts, totals or paging.
                key = (account.account_id, row.campaign_id, str(row.employee_uuid))
                group = grouped.setdefault(key, {k: getattr(row, k) for k in ['campaign_id', 'name', 'source_status', 'employee_uuid', 'employee_name', 'employee_code', 'basis']} |
                                           {'account': account_info(account), 'daily': [], 'spend': Decimal(0), 'complete': enough, 'fetched_at': row.reset.fetched_at})
                group['daily'].append({'date': str(row.date), 'spend': str(row.spend), 'basis': row.basis})
                group['spend'] += row.spend
                totals[account.currency] += row.spend
        result = sorted(grouped.values(), key=lambda r: (r.get('employee_code') or '~', r['name'], r['campaign_id']))
        for row in result:
            row['daily'].sort(key=lambda r: r['date'])
            row['spend'] = str(row['spend']) if row['complete'] else None
        return Response({'count': len(result), 'page': page, 'page_size': 50, 'complete': complete,
                         'totals': {k: str(v) for k, v in totals.items()} if complete else None,
                         'sources': sources, 'results': result[(page-1)*50:page*50],
                         'basis': 'Lịch sử lần đầu được nhận diện theo tên campaign tại thời điểm lấy. Chi phí nguồn chưa phải CPQC nghiệp vụ.'})
