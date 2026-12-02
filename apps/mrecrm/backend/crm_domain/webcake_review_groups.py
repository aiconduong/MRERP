"""Scoped, versioned batch review of explicit receipts, never page-wide rules."""
import hashlib
from uuid import UUID
from django.db import transaction
from django.db.models import F
from django.utils import timezone
from drf_spectacular.utils import extend_schema, OpenApiTypes
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import ValidationError, PermissionDenied
from .models import WebcakeReviewBatch, Audit
from .webcake_review import scoped
from .webcake_webhook import digest
from .webcake_blacklist import lock
from .webcake_duplicates import matching_orders, book_product
from .webcake_customer import customer_data
from .webcake_address import customer_address
from .webcake_order_attribution import evidence_hash, references
from .services import Conflict

LABELS={'ads_mismatch':'Lệch nhân sự Ads','suspected_duplicate':'Nghi trùng đơn'}


def writable(ctx):
    qs=scoped(ctx)
    if ctx.get('role')=='leader' or ctx.get('team_read_access'):
        qs=qs.filter(team_uuid__in=[t['uuid'] for t in ctx.get('write_teams',ctx.get('teams',[]))])
    return qs


def flags(row):
    result=[v for v in row.attribution.get('flags',[]) if v in LABELS]
    if row.reason=='suspected_duplicate' and 'suspected_duplicate' not in result: result.append('suspected_duplicate')
    return sorted(result)


def group_key(row):
    a=row.attribution
    # Distinct pages/days/teams and different personnel conflicts never share a decision.
    return digest([row.organization_id,str(row.team_uuid),str(row.page_id),str(row.source_day),flags(row),
        (a.get('ads') or {}).get('campaign_id'),(a.get('ads') or {}).get('uuid'),(a.get('radio') or {}).get('uuid'),
        [row.normalized_phone,book_product(row)] if 'suspected_duplicate' in flags(row) else None])


def token(row):
    matches=matching_orders(row) if 'suspected_duplicate' in flags(row) else []
    return digest([row.payload_hash,row.config_hash,row.attribution,row.normalized,row.review_version,
        sorted((str(m.pk),m.review_version,m.state,m.payload_hash) for m in matches)])


def entry(row,ctx):
    from .review_detail import landing_link
    customer=customer_data(row.payload)
    allowed={str(t['uuid']) for t in ctx.get('teams',[])}
    matches=[]
    for other in matching_orders(row) if 'suspected_duplicate' in flags(row) else []:
        from .history_access import window, ZONE
        bounds = window(ctx)
        day = str(other.source_day or other.received_at.astimezone(ZONE).date())
        if str(other.team_uuid) not in allowed or (bounds['min'] and not bounds['min'] <= day <= bounds['max']):
            matches.append({'restricted':True});continue
        data=customer_data(other.payload)
        matches.append({'uuid':str(other.pk),'display_id':other.display_id,'name':data['full_name'],'phone':data['phone_number'],'address':customer_address(other.payload),
            'created_at':other.payload.get('inserted_at'),'product':other.product,'combo':other.normalized.get('combo'),
            'amount':other.normalized.get('amount',other.payload.get('total_price')),'shipping':other.normalized.get('shipping',other.payload.get('shipping_fee')),
            'currency':other.normalized.get('currency',other.payload.get('currency')),'state':other.state})
    return {'uuid':str(row.pk),'display_id':row.display_id,'version':row.review_version,'token':token(row),
        'name':customer['full_name'],'phone':customer['phone_number'],'address':customer_address(row.payload),'product':row.product,'combo':row.normalized.get('combo'),
        'created_at':row.payload.get('inserted_at'),'amount':row.normalized.get('amount',row.payload.get('total_price')),
        'shipping':row.normalized.get('shipping',row.payload.get('shipping_fee')),'currency':row.normalized.get('currency',row.payload.get('currency','')),
        'evidence':row.attribution,'matches':matches,
        'link':landing_link(row.payload.get('location'))}  # user 01/12/2026: the page the customer ordered on


class WebcakeReviewGroupsView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self,request):
        from .review_filters import review_filters
        from .models import WebcakeConnectedPage
        qs=review_filters(writable(request.auth),request.query_params,day_field='source_day',ctx=request.auth).filter(state='pending',reason__in=['ads_mismatch','suspected_duplicate'])
        groups={}
        pages={str(p.pk):p.name for p in WebcakeConnectedPage.objects.filter(page_id__in=qs.values('page_id'))}
        from .webcake_review import newest_pks
        ordered=newest_pks(qs);by_pk={r.pk:r for r in qs.filter(pk__in=ordered)}
        for row in (by_pk[pk] for pk in ordered):
            key=group_key(row)
            if key not in groups:
                groups[key]={'key':key,'team_uuid':str(row.team_uuid),'page_id':str(row.page_id),'page_name':pages.get(str(row.page_id),''),
                    'date':str(row.source_day),'flags':flags(row),'rows':[],'employees':[]}
                people={e['uuid']:e for e in references(request.auth,row.team_uuid)}
                candidates={(row.attribution.get(k) or {}).get('uuid') for k in ('ads','radio')}
                groups[key]['employees']=[{'uuid':uid,'name':people[uid]['name'],'code':people[uid]['code']} for uid in sorted(candidates-{None}) if uid in people]
            groups[key]['rows'].append(entry(row,request.auth))
        search=str(request.query_params.get('search','')).strip().casefold()
        label=request.query_params.get('label','')
        result=[g for g in groups.values() if (not label or label in g['flags']) and (not search or search in str(g).casefold())]
        # Rows are already newest first; a group sorts by its newest order.
        rank={g['key']:i for i,g in enumerate(groups.values())}
        result.sort(key=lambda g: (g['date'] if g['date'] != 'None' else '', -rank[g['key']]), reverse=True)
        day_totals = {}
        for g in result:
            day = g['date'] if g['date'] != 'None' else ''
            totals = day_totals.setdefault(day, {'groups': 0, 'orders': 0})
            totals['groups'] += 1; totals['orders'] += len(g['rows'])
        try: page=max(1,int(request.query_params.get('page',1)))
        except ValueError: raise ValidationError('Trang không hợp lệ.') from None
        return Response({'day_totals':day_totals,'count':len(result),'order_count':sum(len(g['rows']) for g in result),'results':result[(page-1)*20:page*20]})


class WebcakeReviewBatchView(APIView):
    @extend_schema(request=OpenApiTypes.OBJECT,responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self,request):
        body=request.data
        try:
            request_id=UUID(body['request_id']); actor=UUID(request.auth['employee_uuid'])
            selected=body['rows']
            if not isinstance(selected,list) or not 1<=len(selected)<=500: raise ValueError()
            ids=[UUID(item['uuid']) for item in selected]
            if len(set(ids))!=len(ids): raise ValueError()
        except (KeyError,ValueError,TypeError,AttributeError): raise ValidationError('Lượt duyệt không hợp lệ (tối đa 500 đơn).') from None
        qs=writable(request.auth)
        if qs.filter(pk__in=ids).count()!=len(ids): raise PermissionDenied('Có đơn ngoài phạm vi xử lý.')
        signature=digest(body)
        lock('webcake-batch:'+str(request_id))
        previous=WebcakeReviewBatch.objects.filter(pk=request_id).first()
        if previous:
            if previous.actor_uuid!=actor or previous.request_hash!=signature: raise Conflict()
            return Response(previous.result)
        action=body.get('action'); reason=body.get('reason')
        if action not in {'keep','exclude'} or not isinstance(reason,str) or not reason.strip() or len(reason)>1000:
            raise ValidationError('Chọn quyết định và nhập lý do.')
        initial=list(qs.filter(pk__in=ids))
        # Same lock order as the worker: customer/day, then product group, then receipt.
        customer_locks={hashlib.sha256((r.organization_id+'|'+r.normalized_phone+'|'+str(r.source_day)).encode()).hexdigest() for r in initial}
        for value in sorted(customer_locks): lock('customer-day:'+value)
        for value in sorted({r.duplicate_group for r in initial if r.duplicate_group}): lock('group:'+value)
        rows=list(qs.select_for_update().filter(pk__in=ids).order_by('pk'))
        inputs={str(item['uuid']):item for item in selected}
        for row in rows:
            expected=inputs[str(row.pk)]
            if row.state!='pending' or row.reason not in {'ads_mismatch','suspected_duplicate'} or expected.get('version')!=row.review_version or expected.get('token')!=token(row) or body.get('group_key')!=group_key(row): raise Conflict()
            if action=='exclude' and 'suspected_duplicate' not in flags(row): raise ValidationError('Chỉ loại trùng các đơn nghi trùng.')
            if action=='keep' and 'ads_mismatch' in flags(row):
                candidates={(row.attribution.get(k) or {}).get('uuid') for k in ('ads','radio')}
                valid={e['uuid'] for e in references(request.auth,row.team_uuid)}
                if body.get('employee_uuid') not in (candidates & valid): raise ValidationError('Chọn nhân sự theo căn cứ đối chiếu.')
        for row in rows:
            before={'state':row.state,'reason':row.reason,'version':row.review_version}
            if action=='exclude':
                row.state='excluded';row.reason='duplicate_rejected';row.review_decision='exclude';row.next_attempt_at=None
            else:
                if 'ads_mismatch' in flags(row):
                    row.attribution_decision={'employee_uuid':body['employee_uuid'],'evidence_hash':evidence_hash(row.attribution),'batch_id':str(request_id)}
                if 'suspected_duplicate' in flags(row): row.review_decision='keep'
                row.next_attempt_at=timezone.now();row.reason='review_approved'
            row.review_version+=1;row.save()
            Audit.objects.create(actor_uuid=actor,action='webcake.review',kind='webcake',object_uuid=row.pk,before=before,
                after={'batch_id':str(request_id),'decision':action,'version':row.review_version,'employee_uuid':body.get('employee_uuid') if action=='keep' else None},reason=reason.strip())
        result={'request_id':str(request_id),'count':len(rows),'state':'queued' if action=='keep' else 'excluded'}
        WebcakeReviewBatch.objects.create(uuid=request_id,actor_uuid=actor,request_hash=signature,result=result)
        return Response(result)


class WebcakeReviewHistoryView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self,request):
        from .review_filters import review_filters
        qs=review_filters(writable(request.auth),request.query_params,day_field='source_day',ctx=request.auth)
        search=request.query_params.get('search','').strip()
        if search: qs=qs.filter(display_id__icontains=search.lstrip('#'))
        audits=Audit.objects.filter(object_uuid__in=qs.values('pk'),action='webcake.review').order_by('-created_at')[:200]
        receipts={str(r.pk):r for r in qs.filter(pk__in=[a.object_uuid for a in audits])}
        # 26/11/2026: an opened row shows the order (customer, page, product, money) and, for a dropped repeat,
        # the order of the same group that was kept. Reviewers here are CEO/Leader: full phone numbers.
        from .review_detail import brief, employee_codes, kept_order, receipt_facts
        codes=employee_codes(request.auth)
        facts={}
        for key,r in receipts.items():
            facts[key]={'order':{**brief(r,codes,full_phone=True),**receipt_facts(r,codes)},'kept':kept_order(r,codes)}
        return Response({'results':[{'uuid':str(a.object_uuid),'display_id':getattr(receipts.get(str(a.object_uuid)),'display_id',None),
            'created_at':a.created_at,'actor_uuid':str(a.actor_uuid),'reason':a.reason,'after':a.after,
            **facts.get(str(a.object_uuid),{'order':None,'kept':None})} for a in audits]})
