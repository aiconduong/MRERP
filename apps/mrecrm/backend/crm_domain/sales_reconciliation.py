"""Read Webcake twice; certify configured pages only. Never write an order/total.

An order list does not prove access to an empty page: every configured page must
also have a source witness within the scanned range. Unknown pages, missing
orders and pending decisions fail closed. Live days have no common final cutoff.
"""
import hashlib
import json
from collections import defaultdict
from datetime import datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.db import connection, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema, OpenApiTypes

from .models import (WebcakeSalesReconciliation, WebcakeConnectedPage, WebcakeReportBinding,
    WebcakeWebhookInbox, WebcakeReportOrder, WebcakeUnresolvedDelivery, Audit)
from . import webcake_history as history
from .webcake_sync import SyncError, source_date
from .webcake_teams import require_team
from .sales_amount import money, webcake_shipping

ZONE = ZoneInfo('Asia/Ho_Chi_Minh')


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def page_scope(team):
    # Include historical/disabled bindings too: switching a page off must not
    # erase a missing source or prove that it had no sales earlier in the month.
    pages = {str(p.pk): p for p in WebcakeConnectedPage.objects.select_related('connection')
             .filter(connection__team_uuid=team)}
    result = []
    for b in WebcakeReportBinding.objects.filter(team_uuid=team, reporting_enabled=True).order_by('page_id'):
        p = pages.pop(str(b.page_id), None)
        result.append({'page': str(b.page_id), 'org': b.organization_id, 'employee': str(b.employee_uuid),
            'binding': str(b.pk), 'config': digest([p.config,p.connection.policy,p.connection.enabled]) if p else ''})
    for pid,p in pages.items():
        result.append({'page': pid, 'org': p.connection.organization_id,
            'employee': str(p.connection.employee_uuid) if p.connection.employee_uuid else '',
            'binding': None, 'config': digest([p.config,p.connection.policy,p.connection.enabled])})
    return sorted(result, key=lambda r: r['page'])


def ledger_versions(team, days):
    """Three bulk reads, including held/undated deliveries; no query per day."""
    receipts = list(WebcakeWebhookInbox.objects.filter(team_uuid=team).filter(
        Q(source_day__in=days) | Q(source_day__isnull=True)).order_by('pk').values_list(
        'pk','page_id','display_id','state','reason','employee_uuid','source_day','payload_hash','review_version'))
    reports = list(WebcakeReportOrder.objects.filter(binding__team_uuid=team,date__in=days).order_by('pk').values_list(
        'pk','binding_id','source_id','date','state','reason','amount','currency','revision',
        'source__details__normalized','source__details__shipping_fee'))
    unresolved = list(WebcakeUnresolvedDelivery.objects.filter(connection__team_uuid=team).order_by('pk').values_list(
        'pk','fingerprint','reason'))
    return {str(day):digest([[r for r in receipts if r[6] is None or r[6]==day],
                            [r for r in reports if r[3]==day],unresolved]) for day in days}


def ledger_version(team, day):
    return ledger_versions(team,[day])[str(day)]


def manifest(row):
    # Hash private staging, never expose it via status APIs/logs.
    return digest(row)


def reconcile(run, ctx):
    """All source rows accounted for; unknown/missing/held rows block proof."""
    from .webcake_history_attribution import resolve
    from .webcake_form_mapping import normalize
    days = []
    day = run.date_from
    while day <= run.until.astimezone(ZONE).date():
        days.append(day); day += timedelta(days=1)
    scope = {x['page']: x for x in run.scope}
    errors = []
    if not scope: errors.append('no_configured_pages')
    if len(scope) != len(run.scope): errors.append('page_owner_ambiguous')
    if any(x['org'] != run.organization_id for x in scope.values()): errors.append('source_workspace_missing')
    witnessed = {r['page_id'] for r in run.rows}
    if set(scope) - witnessed: errors.append('page_access_unverified')
    if any(not x['employee'] for x in scope.values()): errors.append('page_owner_unresolved')
    if WebcakeUnresolvedDelivery.objects.filter(connection__team_uuid=run.team_uuid).exists():
        errors.append('unresolved_delivery')
    if WebcakeWebhookInbox.objects.filter(team_uuid=run.team_uuid,source_day__isnull=True).exists():
        errors.append('order_day_unresolved')
    # Unknown pages in the workspace might belong to this Team; never guess.
    other_pages = set(map(str, WebcakeConnectedPage.objects.exclude(connection__team_uuid=run.team_uuid)
                         .values_list('page_id',flat=True)))
    if witnessed - set(scope) - other_pages: errors.append('source_pages_unmapped')
    keys = set()
    stats = {str(d): defaultdict(lambda: {'expected':0,'accepted':0,'excluded':0,'positive_sales':False,'issues':[]}) for d in days}
    for r in run.rows:
        if r['page_id'] not in scope: continue
        d = source_date(r['created']).astimezone(ZONE).date()
        if d not in days: raise SyncError('source_outside_period')
        entry = scope[r['page_id']]; uid = entry['employee']
        cell = stats[str(d)][uid]; cell['expected'] += 1
        key = (r['page_id'],r['display_id']); keys.add(key)
        if r['details'].get('is_draft') is True:
            if WebcakeReportOrder.objects.filter(source__organization_id=run.organization_id,
                source__details__page_id=r['page_id'],source__display_id=r['display_id'],state='accepted').exists():
                cell['issues'].append('draft_already_published')
            cell['excluded'] += 1; continue
        if not (r['details'].get('is_draft') is False and type(r['details'].get('status')) is int and r['details']['status']==0):
            cell['issues'].append('unknown_source_status'); continue
        page, policy, error = resolve(run,r,ctx)
        if error or str(page.connection.employee_uuid) != uid:
            cell['issues'].append(error or 'owner_conflict'); continue
        n = normalize(history.payload(r),policy.get('form_mapping',{}))
        if n.get('reason') or money(n.get('amount')) is None or money(n.get('shipping')) is None:
            cell['issues'].append('source_price_incomplete'); continue
        receipt = WebcakeWebhookInbox.objects.filter(organization_id=run.organization_id,
            page_id=r['page_id'],display_id=r['display_id']).first()
        if not receipt:
            cell['issues'].append('order_not_received'); continue
        if receipt.employee_uuid is None or str(receipt.employee_uuid)!=uid or receipt.source_day!=d:
            cell['issues'].append('owner_or_day_mismatch'); continue
        if receipt.state == 'excluded' and receipt.reason in {'duplicate_rejected','draft_form','phone_blacklisted',
                'duplicate_auto_excluded','no_product_auto_excluded','invalid_phone_auto_excluded','ads_code_missing_excluded','pos_canceled'}:
            if WebcakeReportOrder.objects.filter(source__organization_id=run.organization_id,
                source__details__page_id=r['page_id'],source__display_id=r['display_id'],state='accepted').exists():
                cell['issues'].append('excluded_already_published')
            cell['excluded'] += 1; continue
        if receipt.state != 'accepted':
            cell['issues'].append('order_pending'); continue
        report = WebcakeReportOrder.objects.select_related('binding','source').filter(
            source__organization_id=run.organization_id,source__details__page_id=r['page_id'],
            source__display_id=r['display_id'],state='accepted').first()
        if not report or str(report.binding.employee_uuid)!=uid or report.date!=d:
            cell['issues'].append('order_not_published'); continue
        if (report.amount!=money(n['amount']) or report.currency!=n.get('currency')
            or webcake_shipping(report.source.details)!=money(n.get('shipping'))):
            cell['issues'].append('order_amount_mismatch'); continue
        if report.reason=='content_conflict':
            cell['issues'].append('order_content_conflict'); continue
        cell['accepted'] += 1
        cell['positive_sales'] |= money(n['amount'])+money(n['shipping']) > 0
    # Conversely, every CRM receipt in the window must exist in the source list.
    extra_days = set()
    for rec in WebcakeWebhookInbox.objects.filter(team_uuid=run.team_uuid,source_day__in=days):
        if (str(rec.page_id),rec.display_id) not in keys:
            extra_days.add(str(rec.source_day))
    for report in WebcakeReportOrder.objects.select_related('source','binding').filter(binding__team_uuid=run.team_uuid,date__in=days):
        if (str(report.binding.page_id),report.source.display_id) not in keys:
            extra_days.add(str(report.date))
    evidence = {}
    ledger = ledger_versions(run.team_uuid, days)
    for d in days:
        reasons = list(errors)
        if run.until < datetime.combine(d,time.max,tzinfo=ZONE): reasons.append('day_in_progress')
        if str(d) in extra_days: reasons.append('crm_order_missing_at_source')
        people = {}
        for uid in {x['employee'] for x in scope.values()}:
            cell = dict(stats[str(d)][uid]); cell['issues'] = sorted(set(cell['issues'] + reasons))
            cell['complete'] = not cell['issues']
            cell['confirmed_zero'] = cell['complete'] and not cell['positive_sales']
            people[uid] = cell
        evidence[str(d)] = {'people': people, 'complete': bool(people) and all(x['complete'] for x in people.values()),
            'ledger_version': ledger[str(d)], 'issues': sorted(set(reasons))}
    return evidence


def step(run):
    c=history.history_config(run.team_uuid)
    if history.revision(c)!=run.credential_revision or c['organization_id']!=run.organization_id:
        raise SyncError('configuration_changed')
    ctx=history.context(run)
    if page_scope(run.team_uuid)!=run.scope: raise SyncError('page_scope_changed')
    if run.next_page>400: raise SyncError('page_limit')
    raw,total=history.fetch(run,c)
    if run.expected is not None and total!=run.expected: raise SyncError('source_changed_during_scan')
    rows=[history.sanitized(r,c) for r in raw]
    if any(source_date(r['created'])<datetime.combine(run.date_from,time.min,tzinfo=ZONE)
           or source_date(r['created'])>run.until for r in rows): raise SyncError('source_outside_period')
    verifying=run.state=='verifying'
    combined=(run.verification if verifying else run.rows)+rows
    if len({(r['page_id'],r['display_id']) for r in combined})!=len(combined) or len({r['source_id'] for r in combined})!=len(combined):
        raise SyncError('duplicate_page')
    if len(combined)>total or (not rows and len(combined)<total): raise SyncError('incomplete_scan')
    history.context(run)
    if history.revision(history.history_config(run.team_uuid))!=run.credential_revision: raise SyncError('configuration_changed')
    run.expected=total; run.next_page+=1
    if verifying: run.verification=combined
    else: run.rows=combined; run.state='scanning'
    if len(combined)==total:
        if not verifying:
            run.state='verifying'; run.next_page=1
        else:
            if sorted(map(manifest,run.rows))!=sorted(map(manifest,run.verification)):
                raise SyncError('source_changed_during_scan')
            if page_scope(run.team_uuid)!=run.scope: raise SyncError('page_scope_changed')
            # Snapshot prevents a concurrent webhook from certifying mismatched totals.
            from .report_snapshot import report_snapshot
            with report_snapshot(): run.evidence=reconcile(run,ctx)
            run.state='complete';run.verification=[]
            # Finished manifests retain identifiers and proof hashes, not names,
            # addresses, phone numbers or the customer form body.
            run.rows=[{k:r[k] for k in ('source_id','page_id','display_id','created')}
                      | {'proof_hash':manifest(r)} for r in run.rows]
    run.save()


def process_reconciliation():
    locked=True
    if connection.vendor=='postgresql':
        with connection.cursor() as cur:
            cur.execute('SELECT pg_try_advisory_lock(8465012)');locked=cur.fetchone()[0]
    if not locked:return False
    try:
        run=WebcakeSalesReconciliation.objects.filter(state__in=['queued','scanning','verifying']).order_by('created_at').first()
        if not run:return False
        try:step(run)
        except Exception as exc:
            code=str(exc) if isinstance(exc,SyncError) else 'permission_denied' if isinstance(exc,PermissionDenied) else 'source_unavailable'
            WebcakeSalesReconciliation.objects.filter(pk=run.pk).update(state='failed',error_code=code,updated_at=timezone.now())
        return True
    finally:
        if connection.vendor=='postgresql':
            with connection.cursor() as cur:cur.execute('SELECT pg_advisory_unlock(8465012)')


def evidence_for(team, period):
    current_scope=report_page_scope(team); answer={}
    runs=WebcakeSalesReconciliation.objects.filter(team_uuid=team,state='complete',date_from__lte=period[-1],
        until__gte=datetime.combine(period[0],time.min,tzinfo=ZONE)).order_by('-created_at')
    ledger = None
    for run in runs:
        if run.scope!=current_scope:continue
        if ledger is None: ledger=ledger_versions(team,period)
        for day in period:
            key=str(day)
            if key in answer:continue
            e=run.evidence.get(key)
            if not e:continue
            if e.get('ledger_version')!=ledger[key]:
                answer[key]={'people':{},'complete':False,'issues':['orders_changed_after_check']}
            else:answer[key]={**e,'run_uuid':str(run.pk),'checked_at':run.updated_at.isoformat()}
    return answer


def report_page_scope(team):
    """page_scope for report reads: computed once per report request (request memo), never for sync runs."""
    from .request_memo import remember
    return remember(('sales-page-scope', str(team)), lambda: page_scope(team))


def version(team, period):
    from .request_memo import remember
    # The report cache key, webcake_version and freshness of one request read the same snapshot.
    return remember(('sales-recon-version', str(team), str(period[0]), str(period[-1])), lambda: _version(team, period))


def _version(team, period):
    # Covers held/changed receipts too, not only accepted revenue publications.
    runs=WebcakeSalesReconciliation.objects.filter(team_uuid=team,date_from__lte=period[-1],
        until__gte=datetime.combine(period[0],time.min,tzinfo=ZONE))
    from django.db.models import Max,Count,Sum
    receipts=WebcakeWebhookInbox.objects.filter(team_uuid=team).aggregate(count=Count('pk'),updated=Max('last_received_at'),review=Sum('review_version'))
    unresolved=WebcakeUnresolvedDelivery.objects.filter(connection__team_uuid=team).aggregate(count=Count('pk'),updated=Max('last_received_at'))
    return digest([report_page_scope(team),receipts,unresolved,list(runs.order_by('pk').values_list('pk','state','updated_at'))])


def apply_evidence(daily,team,period):
    evidence=evidence_for(team,period)
    for row in daily:
        e=evidence.get(row['date'],{}); p=e.get('people',{}).get(str(row.get('employee_uuid')), {})
        row['sales_reconciled']=p.get('complete',False)
        row['sales_confirmed_zero']=p.get('confirmed_zero',False)
        row['reconciliation_reason']=(p.get('issues') or e.get('issues') or ([] if p.get('complete') else ['sales_not_reconciled']))[:1]
        row['reconciliation_run']=e.get('run_uuid')
        row['reconciliation_checked_at']=e.get('checked_at')
    return evidence


class ReconcileInput(serializers.Serializer):
    team_uuid=serializers.UUIDField()
    date_from=serializers.DateField()
    date_to=serializers.DateField()
    def validate(self,data):
        a,b=data['date_from'],data['date_to']
        if a>b or b>timezone.now().astimezone(ZONE).date() or (b-a).days>30:
            raise serializers.ValidationError('Chọn tối đa 31 ngày, không vượt hôm nay.')
        return data


def public(run):
    if not run:return None
    return {'uuid':str(run.pk),'state':run.state,'error_code':run.error_code,
        'date_from':run.date_from,'until':run.until,'expected':run.expected,'checked':len(run.rows),
        'pages':len(run.scope),'evidence':{d:{'complete':e['complete'],
            'issues':sorted(set(e['issues']+[i for p in e['people'].values() for i in p['issues']])),
            'expected':sum(p['expected'] for p in e['people'].values()),
            'accepted':sum(p['accepted'] for p in e['people'].values()),
            'excluded':sum(p['excluded'] for p in e['people'].values())} for d,e in run.evidence.items()}}


class SalesReconciliationView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self,request):
        team=request.query_params.get('team');require_team(request.auth,team,True)
        return Response(public(WebcakeSalesReconciliation.objects.filter(team_uuid=team).order_by('-created_at').first()),headers={'Cache-Control':'no-store'})

    @extend_schema(request=ReconcileInput,responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self,request):
        s=ReconcileInput(data=request.data);s.is_valid(raise_exception=True);data=s.validated_data
        team=str(data['team_uuid']);require_team(request.auth,team,True)
        try:c=history.history_config(team)
        except SyncError:raise ValidationError('Chưa có quyền đọc nguồn Webcake để đối chiếu.') from None
        from .webcake_blacklist import lock
        lock('webcake-reconciliation:'+team)
        active=WebcakeSalesReconciliation.objects.filter(team_uuid=team,state__in=['queued','scanning','verifying']).first()
        if active:return Response(public(active),status=202)
        run=WebcakeSalesReconciliation.objects.create(team_uuid=team,actor_uuid=request.auth['employee_uuid'],
            organization_id=c['organization_id'],credential_revision=history.revision(c),date_from=data['date_from'],
            until=min(timezone.now(),datetime.combine(data['date_to'],time.max,tzinfo=ZONE)),scope=page_scope(team))
        Audit.objects.create(actor_uuid=run.actor_uuid,action='webcake.reconcile_requested',kind='webcake',object_uuid=run.pk,
            after={'team_uuid':team,'date_from':str(run.date_from),'until':run.until.isoformat()})
        return Response(public(run),status=202,headers={'Cache-Control':'no-store'})
