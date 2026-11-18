"""Explicit Webcake API history; never impersonates a webhook or rewrites a ledger."""
import hashlib
import json
import re
import uuid
from collections import Counter
from copy import deepcopy
from datetime import datetime, time, timezone as utc
from decimal import Decimal
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, build_opener
from zoneinfo import ZoneInfo
from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError, PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema, OpenApiTypes, OpenApiParameter
from .models import (WebcakeHistoryRun, WebcakeConnectedPage, WebcakeSourceOrder,
                     WebcakeWebhookInbox, WebcakeReportOrder, WebcakeReportBinding, SheetDay, Audit)
from .webcake_sync import ENDPOINT, SyncError, normalize as source_normalize, source_date
from .identity import NoRedirect
from .webcake_teams import require_team
from .webcake_blacklist import lock

ZONE=ZoneInfo('Asia/Ho_Chi_Minh')
LABELS={
 'ready':'Có thể bổ sung','imported':'Đã bổ sung','existing':'Đã có trong CRM',
 'existing_pending':'Đã có, đang chờ xử lý','existing_conflict':'Đã có, nội dung khác',
 'existing_excluded':'Đã loại, không cộng doanh số',
 'sheet_overlap':'Trùng ô doanh số Sheet','known_test':'Đơn thử đã xác định',
 'test_page_review':'Page TEST/QA: cần xác minh','page_unmapped':'Page chưa gắn Team',
 'unassigned_employee':'Chưa phân bổ nhân sự','employee_unavailable':'Nhân sự không hợp lệ',
 'before_reporting_start':'Trước mốc báo cáo của page','reporting_disabled':'Chưa bật doanh số',
 'outside_period':'Ngoài kỳ','unknown_source_status':'Trạng thái nguồn chưa xác minh',
 'source_status_review':'Đơn hủy/hoàn: chưa cộng doanh số',
 'draft_form':'Đơn nháp','suspected_duplicate':'Nghi trùng khách/ngày',
 'missing_product_mapping':'Thiếu sản phẩm','missing_customer_name':'Thiếu tên khách',
 'invalid_customer_phone':'Thiếu/sai điện thoại','price_unverified':'Chưa xác minh giá/tiền tệ',
 'phone_blacklisted':'Thuộc blacklist','blacklist_unavailable':'Chưa đọc được blacklist',
 'duplicate_auto_excluded':'Tự loại: trùng đơn','no_product_auto_excluded':'Tự loại: không chọn sản phẩm',
 'invalid_phone_auto_excluded':'Tự loại: SĐT sai',
 'configuration_changed':'Cấu hình đã thay đổi',
 'page_ads_code_conflict':'Mã Ads khác nhân sự đã gắn page',
 'invalid_ads_code':'Mã Ads không hợp lệ', 'conflicting_ads_code':'Các trường mã Ads mâu thuẫn',
 'unknown_or_ambiguous_ads_code':'Mã Ads chưa xác định duy nhất',
 'ads_owner_unavailable':'Chưa có cấu hình nhân sự hợp lệ',
}

def history_config(team):
    try:
        root=json.loads(Path(getattr(settings,'WEBCAKE_HISTORY_CONFIG','/run/webcake-history/config.json')).read_text(encoding='utf-8'))
        c=next(x for x in root['connections'] if x.get('team_uuid')==str(team) and x.get('enabled') is True)
        if not isinstance(c.get('token'),str) or len(c['token'])<40 or not re.fullmatch(r'[A-Za-z0-9-]{1,100}',c.get('organization_id','')):
            raise ValueError()
        return c
    except (OSError,ValueError,KeyError,TypeError,StopIteration):
        raise SyncError('history_connection_missing') from None

def revision(c):
    return hashlib.sha256(json.dumps(c,sort_keys=True).encode()).hexdigest()

def context(run):
    from .automation_context import automation_context
    ctx=automation_context(str(run.actor_uuid),str(run.team_uuid))
    require_team(ctx,run.team_uuid,True)
    return ctx

def fetch(run,c):
    start=datetime.combine(run.date_from,time.min,tzinfo=ZONE).astimezone(utc.utc)
    query=urlencode(dict(page=run.next_page,limit=25,time='date_range',status='all',start_time=start.isoformat(),end_time=run.until.isoformat()))
    req=Request(ENDPOINT+'?'+query,headers={'Authorization':'Bearer '+c['token'],'x-org-id':c['organization_id'],'Accept':'application/json'})
    try:
        with build_opener(NoRedirect).open(req,timeout=45) as response:
            raw=response.read(8_000_001)
        if len(raw)>8_000_000:raise SyncError('response_too_large')
        data=json.loads(raw)
        block=data.get('form_data',{})
        rows,total=block.get('data'),block.get('total_entries')
        if data.get('success') is False or not isinstance(rows,list) or type(total) is not int or not 0<=total<=10000:
            raise SyncError('invalid_response')
        return rows,total
    except HTTPError as e:
        raise SyncError('auth_required' if e.code in (401,403) else 'upstream_unavailable') from None

def sanitized(raw,c):
    sid,values=source_normalize(raw,c)
    details=values['details']
    page=str(uuid.UUID(str(details.get('page_id'))))
    if not re.fullmatch(r'\d{1,120}',str(raw.get('display_id',''))):raise SyncError('invalid_source_order')
    return dict(source_id=str(sid),page_id=page,display_id=str(int(raw['display_id'])),
                page_name=values['page_name'],created=values['source_created_at'].isoformat(),
                amount=str(values['amount']) if values['amount'] is not None else None,
                known_test=values['known_test'],details=details)

def payload(row):
    d=deepcopy(row['details']);d['inserted_at']=row['created'];d['display_id']=row['display_id']
    d['page_id']=row['page_id'];d['page_name']=row['page_name']
    return d

def baseline_overlap(team,employee,code,day):
    sheet=SheetDay.objects.filter(team_uuid=team,date=day).first()
    return bool(sheet and any((str(p.get('employee_uuid'))==str(employee) or p.get('employee_code')==code or p.get('code')==code)
        and (p.get('value') is not None or p.get('count') is not None) for p in sheet.people))

def classify(run,row,ctx,c):
    """Read-only checks repeated under identity lock at commit."""
    result={k:row[k] for k in ('source_id','page_id','display_id','page_name')}
    result.update(date=source_date(row['created']).astimezone(ZONE).date().isoformat(),employee='',reason='ready')
    def reason(code):
        result['reason']=code
        if code=='page_unmapped':
            return {'reason':code},None,None  # Workspace may include another Team.
        return result,None,None
    day=source_date(row['created']).astimezone(ZONE).date()
    if day<run.date_from or source_date(row['created'])>run.until:return reason('outside_period')
    if row['known_test'] or row['source_id'] in c.get('test_source_ids',[]) or row['page_id'] in c.get('test_page_ids',[]):return reason('known_test')
    from .webcake_history_attribution import resolve
    page,policy,error=resolve(run,row,ctx)
    if error:return reason(error)
    employee=page.connection.employee_uuid
    person=next((p for p in ctx.get('employees',[]) if p['uuid']==str(employee) and p['team_uuid']==str(run.team_uuid) and p.get('webcake_eligible') is True),None)
    if person:result['employee']=person.get('name',person.get('source_code',''))
    sources=WebcakeSourceOrder.objects.filter(organization_id=run.organization_id)
    from django.db.models import Q
    found=list(sources.filter(Q(source_id=row['source_id'])|Q(details__page_id=row['page_id'],display_id=row['display_id'])))
    receipt=WebcakeWebhookInbox.objects.filter(organization_id=run.organization_id,page_id=row['page_id'],display_id=row['display_id']).first()
    if found:
        if len(found)!=1:return reason('existing_conflict')
        old=found[0]
        if old.known_test:return reason('known_test')
        if str(old.details.get('page_id'))!=row['page_id'] or str(old.display_id)!=row['display_id'] or old.source_created_at!=source_date(row['created']):return reason('existing_conflict')
        if old.amount != (Decimal(row['amount']) if row['amount'] is not None else None):return reason('existing_conflict')
        return reason('existing' if WebcakeReportOrder.objects.filter(source=old,state='accepted').exists() else 'existing_pending')
    if receipt:return reason('existing' if receipt.state=='accepted' else 'existing_pending')
    # A name is not proof of a test, hence review rather than automatic exclusion/import.
    if re.search(r'(?i)(?:^|\W)(?:TEST|QA)(?:\W|$)',row['page_name']+' '+page.name):return reason('test_page_review')
    from .webcake_order_attribution import enabled
    if not enabled() and not employee:return reason('unassigned_employee')
    if not enabled() and not person:return reason('employee_unavailable')
    if not page.connection.enabled or not policy.get('enabled') or not policy.get('publish_enabled'):return reason('reporting_disabled')
    cfg=policy['report_binding']
    if not cfg.get('reporting_enabled',True):return reason('reporting_disabled')
    # Explicit history is bounded by the run, not the later webhook cutover.
    if baseline_overlap(run.team_uuid,employee,cfg['employee_code'],day):return reason('sheet_overlap')
    d=payload(row)
    from .webcake_history_status import history_status_issue
    issue=history_status_issue(d)
    if issue:return reason(issue)
    from .webcake_customer import customer_issue
    issue=customer_issue(d)
    if issue:return reason(issue)
    from .webcake_form_mapping import normalize
    n=normalize(d,policy.get('form_mapping',{}))
    if n.get('reason') or n.get('amount') is None or n.get('currency') not in {'VND','PHP'}:return reason('price_unverified')
    result.update(amount=n['amount'],currency=n['currency'])
    return result,policy,n

def summary(run):
    # Import results are an audit snapshot. Show durable receipt progress without
    # rewriting that snapshot or leaving accepted/excluded rows labelled pending.
    results=[dict(row) for row in run.results]
    pending=[row for row in results if row.get('reason')=='existing_pending']
    receipts={}
    if pending:
        receipts={(str(row['page_id']),str(row['display_id'])):row for row in WebcakeWebhookInbox.objects.filter(
            organization_id=run.organization_id,page_id__in={row['page_id'] for row in pending},
            display_id__in={row['display_id'] for row in pending}).values('page_id','display_id','state','attribution')}
    for row in pending:
        receipt=receipts.get((str(row['page_id']),str(row['display_id'])))
        if receipt and receipt['state']=='accepted':
            row['reason']='imported' if receipt['attribution'].get('history_run')==str(run.pk) else 'existing'
        elif receipt and receipt['state']=='excluded':row['reason']='existing_excluded'
    counts=Counter(x['reason'] for x in results)
    return {'uuid':str(run.pk),'state':run.state,'error_code':run.error_code,'date_from':run.date_from,
        'until':run.until,'expected':run.expected,'scanned':len(run.rows),'processed':run.import_cursor,
        'counts':[{'code':k,'label':LABELS.get(k,k),'count':v} for k,v in sorted(counts.items())],
        'can_import':run.state=='ready' and counts['ready']>0,
        'results':results[:200], 'result_count':len(results),
        'scope':'Các page của Team trong workspace đã kết nối; không xác nhận bao phủ toàn Team.'}

@transaction.atomic
def import_one(run,row,ctx,c):
    from .webcake_webhook import digest,binding_hash
    from .webcake_review import identity,gate,project
    lock('identity:'+digest([run.organization_id,row['page_id'],row['display_id']]))
    # Same global import lock as Sheet commit, so the baseline cannot arrive mid-commit.
    from .models import WriteLock
    WriteLock.objects.get_or_create(pk=1);WriteLock.objects.select_for_update().get(pk=1)
    result,policy,normalized=classify(run,row,ctx,c)
    if result['reason']!='ready':return result
    from .webcake_history_attribution import resolve, materialize
    candidate,policy,error=resolve(run,row,ctx)
    if error:
        result['reason']=error;return result
    error=materialize(run,row,candidate,policy,ctx)
    if error:
        result['reason']=error;return result
    d=payload(row);ident=identity(policy,d)
    customer_day=hashlib.sha256((run.organization_id+'|'+ident['normalized_phone']+'|'+str(ident['source_day'])).encode()).hexdigest()
    lock('customer-day:'+customer_day)
    if ident.get('duplicate_group'):lock('group:'+ident['duplicate_group'])
    now=timezone.now()
    receipt=WebcakeWebhookInbox(organization_id=run.organization_id,page_id=row['page_id'],display_id=row['display_id'],
        payload=d,payload_hash=digest(d),config_hash=binding_hash(policy),normalized=normalized,last_received_at=now,
        last_trace_id='history-'+str(run.pk),**ident)
    from .webcake_order_attribution import enabled
    if enabled():receipt.attribution={'version':1,'history_run':str(run.pk)}
    receipt.save()
    if not receipt.attribution and not gate(receipt):
        receipt.next_attempt_at=None;receipt.save();result['reason']=receipt.reason;return result
    # Provider API contract, distinct evidence from verified_form_submission webhook.
    details={**d,'normalized':normalized,'history_run_uuid':str(run.pk),'transport':'webcake_api_history'}
    source=WebcakeSourceOrder.objects.create(organization_id=run.organization_id,source_id=row['source_id'],
        display_id=row['display_id'],page_name=row['page_name'],source_created_at=source_date(row['created']),
        source_updated_at=source_date(row['details'].get('updated_at') or row['created']),
        amount=Decimal(row['amount']) if row['amount'] is not None else None,currency=normalized['currency'],
        details=details,known_test=False,last_seen_at=now)
    if receipt.attribution:
        receipt.next_attempt_at=now;receipt.save()
        result['reason']='existing_pending';return result
    from .webcake_reporting import publish_orders
    publish_orders(policy,ctx,source_ids=[source.source_id],history_run=run)
    report=WebcakeReportOrder.objects.filter(source=source,state='accepted').first()
    if not report:raise SyncError('publication_not_accepted')
    project(report,ctx,receipt.product,policy.get('location',''))
    receipt.state='accepted';receipt.reason='history_imported';receipt.processed_at=now;receipt.save()
    Audit.objects.create(actor_uuid=run.actor_uuid,action='webcake_history.imported',kind='webcake_history',object_uuid=run.pk,
        after={'source_id':row['source_id'],'page_id':row['page_id'],'date':result['date']})
    result['reason']='imported'
    return result

def step(run):
    c=history_config(run.team_uuid)
    if revision(c)!=run.credential_revision or c['organization_id']!=run.organization_id:raise SyncError('configuration_changed')
    ctx=context(run)
    if run.state in {'queued','scanning'}:
        if run.next_page>400:raise SyncError('page_limit')
        raw,total=fetch(run,c)
        if run.expected is not None and run.expected!=total:raise SyncError('source_changed_during_scan')
        rows=[sanitized(r,c) for r in raw]
        combined=run.rows+rows
        ids=[r['source_id'] for r in combined]
        keys=[(r['page_id'],r['display_id']) for r in combined]
        if len(set(ids))!=len(ids) or len(set(keys))!=len(keys):raise SyncError('duplicate_page')
        if len(combined)>total or (not rows and len(combined)<total):raise SyncError('incomplete_scan')
        context(run)
        if revision(history_config(run.team_uuid))!=run.credential_revision:raise SyncError('configuration_changed')
        run.rows=combined;run.expected=total;run.next_page+=1
        run.state='ready' if len(combined)==total else 'scanning'
        if run.state=='ready':run.results=[classify(run,r,ctx,c)[0] for r in combined]
        run.save()
    elif run.state=='importing':
        # One order per transaction/checkpoint. A crash repeats only an idempotent identity.
        if run.import_cursor<len(run.rows):
            with transaction.atomic():
                fresh=WebcakeHistoryRun.objects.select_for_update().get(pk=run.pk)
                if fresh.state!='importing':return
                row=fresh.rows[fresh.import_cursor]
                result=import_one(fresh,row,ctx,c)
                fresh.results[fresh.import_cursor]=result;fresh.import_cursor+=1
                if fresh.import_cursor==len(fresh.rows):fresh.state='done'
                fresh.save()
        else:run.state='done';run.save()

def process_history():
    locked=True
    if connection.vendor=='postgresql':
        with connection.cursor() as cur:cur.execute('SELECT pg_try_advisory_lock(8465011)');locked=cur.fetchone()[0]
    if not locked:return False
    try:
        run=WebcakeHistoryRun.objects.filter(state__in=['queued','scanning','importing']).order_by('created_at').first()
        if not run:return False
        try:step(run)
        except Exception as exc:
            code=str(exc) if isinstance(exc,SyncError) else 'permission_denied' if isinstance(exc,PermissionDenied) else 'history_unavailable'
            WebcakeHistoryRun.objects.filter(pk=run.pk).update(state='failed',error_code=code,updated_at=timezone.now())
        return True
    finally:
        if connection.vendor=='postgresql':
            with connection.cursor() as cur:cur.execute('SELECT pg_advisory_unlock(8465011)')

class HistoryInput(serializers.Serializer):
    team_uuid=serializers.UUIDField()
    action=serializers.ChoiceField(choices=['scan','import','resume'])
    run_uuid=serializers.UUIDField(required=False)
    date_from=serializers.DateField(required=False)
    date_to=serializers.DateField(required=False)

    def validate(self, data):
        start,end=data.get('date_from'),data.get('date_to')
        if bool(start)!=bool(end) or ((start or end) and data['action']!='scan'):
            raise serializers.ValidationError('Chọn đủ ngày bắt đầu/kết thúc khi kiểm tra lịch sử.')
        today=timezone.now().astimezone(ZONE).date()
        if start and (start>end or end>today or (end-start).days>30):
            raise serializers.ValidationError('Kỳ lịch sử tối đa 31 ngày, không vượt ngày hiện tại.')
        return data

class WebcakeHistoryView(APIView):
    @extend_schema(parameters=[OpenApiParameter('team',OpenApiTypes.UUID,required=True)],responses=OpenApiTypes.OBJECT)
    def get(self,request):
        from .webcake_manage import require_connections
        require_connections(request.auth)
        team=request.query_params.get('team');require_team(request.auth,team)
        try:history_config(team);configured=True
        except SyncError:configured=False
        run=WebcakeHistoryRun.objects.filter(team_uuid=team).order_by('-created_at').first()
        return Response({'configured':configured,'run':summary(run) if run else None},headers={'Cache-Control':'no-store'})

    @extend_schema(request=HistoryInput,responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self,request):
        from .webcake_manage import require_connections
        require_connections(request.auth)
        s=HistoryInput(data=request.data);s.is_valid(raise_exception=True)
        team=str(s.validated_data['team_uuid']);require_team(request.auth,team,True)
        try:c=history_config(team)
        except SyncError:raise ValidationError('Chưa kết nối quyền đọc lịch sử Webcake cho Team.') from None
        lock('webcake-history:'+team)
        action=s.validated_data['action']
        if action=='scan':
            now=timezone.now();first=s.validated_data.get('date_from') or now.astimezone(ZONE).date().replace(day=1)
            end=s.validated_data.get('date_to')
            until=min(now,datetime.combine(end,time.max,tzinfo=ZONE)) if end else now
            run=WebcakeHistoryRun.objects.filter(team_uuid=team,state__in=['queued','scanning','importing']).first()
            if run and end and (run.date_from!=first or run.until!=until):
                raise ValidationError('Đang có lượt lấy kỳ khác. Chờ hoàn tất trước khi tạo lượt mới.')
            if not run:
                run=WebcakeHistoryRun.objects.create(team_uuid=team,actor_uuid=request.auth['employee_uuid'],
                    organization_id=c['organization_id'],date_from=first,until=until,credential_revision=revision(c))
        else:
            run=WebcakeHistoryRun.objects.select_for_update().filter(pk=s.validated_data.get('run_uuid'),team_uuid=team).first()
            if not run:raise ValidationError('Không tìm thấy lượt đối chiếu.')
            if action=='import':
                if run.state=='ready' and revision(c)==run.credential_revision:
                    run.state='importing';run.actor_uuid=request.auth['employee_uuid'];run.save()
                elif run.state not in {'importing','done'}:raise ValidationError('Cần kiểm tra đủ dữ liệu trước khi nhập.')
            elif run.state=='failed':
                if run.error_code in {'source_changed_during_scan','duplicate_page','invalid_response','configuration_changed'} or revision(c)!=run.credential_revision:
                    raise ValidationError('Nguồn đã thay đổi. Chạy kiểm tra mới.')
                if WebcakeHistoryRun.objects.filter(team_uuid=team,state__in=['queued','scanning','importing']).exclude(pk=run.pk).exists():raise ValidationError('Đang có lượt khác chạy.')
                run.state='importing' if run.expected is not None and len(run.rows)==run.expected else 'scanning'
                run.error_code='';run.actor_uuid=request.auth['employee_uuid'];run.save()
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'],action='webcake_history.'+action,kind='webcake_history',object_uuid=run.pk,after={'team_uuid':team})
        return Response(summary(run),headers={'Cache-Control':'no-store'})
